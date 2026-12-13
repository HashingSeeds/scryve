const { execFileSync, spawnSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const DEFAULT_FRAMES = 16
const DEFAULT_CELL_WIDTH = 260
const DEFAULT_PAD_MS = 120
const DEFAULT_CLIP_PAD_MS = 350
const DEFAULT_CLIP_WIDTH = 480
const DEFAULT_GIF_WIDTH = 360
const DEFAULT_GIF_FPS = 15
const DEFAULT_CROP_PAD = 36
const DEFAULT_THRESHOLD = 12
const DEFAULT_SAMPLE_FPS = 15
const ANALYSIS_WIDTH = 160
const MIN_WINDOW_MS = 150
const TILE_BG = "0x18181b"

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value))
}

function makeEven(value, max) {
  const rounded = Math.max(2, Math.round(value))
  const even = rounded % 2 === 0 ? rounded : rounded - 1
  if (typeof max === "number") return Math.min(even, max % 2 === 0 ? max : max - 1)
  return even
}

function parseFrameRate(raw) {
  if (!raw || typeof raw !== "string") return 30
  const parts = raw.split("/")
  if (parts.length === 2) {
    const num = Number(parts[0])
    const den = Number(parts[1])
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) return num / den
  }
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 30
}

function parseDisplayRotation(stream) {
  const candidates = [stream?.tags?.rotate]
  if (Array.isArray(stream?.side_data_list)) {
    for (const side of stream.side_data_list) {
      if (side && side.rotation !== undefined) candidates.push(side.rotation)
    }
  }
  for (const raw of candidates) {
    const angle = Number(raw)
    if (Number.isFinite(angle) && angle !== 0) {
      return ((Math.round(angle) % 360) + 360) % 360
    }
  }
  return 0
}

function resolveDisplayDimensions(stream) {
  const encodedWidth = Number(stream.width)
  const encodedHeight = Number(stream.height)
  const rotation = parseDisplayRotation(stream)
  const swapped = rotation === 90 || rotation === 270
  return {
    width: swapped ? encodedHeight : encodedWidth,
    height: swapped ? encodedWidth : encodedHeight,
    rotation,
  }
}

function runMediaTool(bin, args, options) {
  try {
    return execFileSync(bin, args, options)
  } catch (error) {
    if (error && error.code === "ENOENT") {
      throw new Error(`${bin} is required for qa:filmstrip (install ffmpeg)`)
    }
    throw error
  }
}

function probeVideo(inputPath) {
  const out = runMediaTool(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=width,height,r_frame_rate,avg_frame_rate,duration:stream_tags=rotate:stream_side_data=rotation:format=duration",
      "-of",
      "json",
      inputPath,
    ],
    { encoding: "utf8" },
  )
  const parsed = JSON.parse(out)
  const stream = parsed.streams?.[0]
  if (!stream || !stream.width || !stream.height) {
    throw new Error(`No video stream found in ${inputPath}`)
  }
  const rawDuration = Number(parsed.format?.duration ?? stream.duration)
  const fps = parseFrameRate(
    stream.avg_frame_rate !== "0/0" ? stream.avg_frame_rate : stream.r_frame_rate,
  )
  const { width, height, rotation } = resolveDisplayDimensions(stream)
  return {
    width,
    height,
    rotation,
    fps,
    durationMs:
      Number.isFinite(rawDuration) && rawDuration > 0 ? Math.round(rawDuration * 1000) : null,
  }
}

function resolveFontFile() {
  const candidates = [
    "/usr/share/fonts/TTF/JetBrainsMonoNerdFont-Regular.ttf",
    "/usr/share/fonts/TTF/DejaVuSansMono.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
    "/usr/share/fonts/noto/NotoSansMono-Regular.ttf",
    "/System/Library/Fonts/Menlo.ttc",
    "/System/Library/Fonts/SFNSMono.ttf",
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  try {
    const matched = execFileSync("fc-match", ["-f", "%{file}\n", "monospace"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    if (matched && fs.existsSync(matched)) return matched
  } catch {
    return null
  }
  return null
}

function decodeGrayFrames(
  inputPath,
  { analysisWidth = ANALYSIS_WIDTH, sampleFps = DEFAULT_SAMPLE_FPS, sourceWidth, sourceHeight },
) {
  const width = Math.min(analysisWidth, sourceWidth)
  const height = Math.max(2, Math.round((sourceHeight / sourceWidth) * width))
  const evenHeight = height % 2 === 0 ? height : height + 1
  const buffer = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-i",
      inputPath,
      "-vf",
      `fps=${sampleFps},scale=${width}:${evenHeight}:flags=area,format=gray`,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "gray",
      "pipe:1",
    ],
    { maxBuffer: 256 * 1024 * 1024 },
  )
  return { buffer, width, height: evenHeight, sampleFps }
}

function analyzeGrayFrames(
  buffer,
  {
    width,
    height,
    sampleFps,
    sourceWidth,
    sourceHeight,
    threshold = DEFAULT_THRESHOLD,
    minChangedPixels,
    padMs = DEFAULT_PAD_MS,
    cropPad = DEFAULT_CROP_PAD,
    durationMs = null,
  },
) {
  const frameSize = width * height
  const frameCount = frameSize > 0 ? Math.floor(buffer.length / frameSize) : 0
  const inferredDurationMs =
    durationMs ?? (frameCount > 0 ? Math.round((frameCount / sampleFps) * 1000) : 0)
  if (frameCount < 2) {
    return {
      frameCount,
      durationMs: inferredDurationMs,
      static: true,
      activeFrames: 0,
      motionWindow: { startMs: 0, endMs: inferredDurationMs },
      motionBox: null,
      peakChangedRatio: 0,
    }
  }

  const minPixels = minChangedPixels ?? Math.max(4, Math.round(frameSize * 0.0002))
  let firstActive = -1
  let lastActive = -1
  let activeFrames = 0
  let peakChanged = 0
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let frame = 1; frame < frameCount; frame++) {
    const prevOffset = (frame - 1) * frameSize
    const currOffset = frame * frameSize
    let changed = 0
    let fMinX = width
    let fMinY = height
    let fMaxX = -1
    let fMaxY = -1

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x
        const diff = Math.abs(buffer[currOffset + idx] - buffer[prevOffset + idx])
        if (diff >= threshold) {
          changed++
          if (x < fMinX) fMinX = x
          if (x > fMaxX) fMaxX = x
          if (y < fMinY) fMinY = y
          if (y > fMaxY) fMaxY = y
        }
      }
    }

    if (changed > peakChanged) peakChanged = changed
    if (changed >= minPixels) {
      activeFrames++
      if (firstActive === -1) firstActive = frame - 1
      lastActive = frame
      if (fMinX < minX) minX = fMinX
      if (fMaxX > maxX) maxX = fMaxX
      if (fMinY < minY) minY = fMinY
      if (fMaxY > maxY) maxY = fMaxY
    }
  }

  if (firstActive === -1) {
    return {
      frameCount,
      durationMs: inferredDurationMs,
      static: true,
      activeFrames: 0,
      motionWindow: { startMs: 0, endMs: inferredDurationMs },
      motionBox: null,
      peakChangedRatio: frameSize > 0 ? peakChanged / frameSize : 0,
    }
  }

  const rawStartMs = Math.round((firstActive / sampleFps) * 1000)
  const rawEndMs = Math.round((lastActive / sampleFps) * 1000)
  let startMs = clamp(rawStartMs - padMs, 0, inferredDurationMs)
  let endMs = clamp(rawEndMs + padMs, startMs, inferredDurationMs)
  if (endMs - startMs < MIN_WINDOW_MS && inferredDurationMs > 0) {
    const mid = (startMs + endMs) / 2
    startMs = clamp(Math.round(mid - MIN_WINDOW_MS / 2), 0, inferredDurationMs)
    endMs = clamp(Math.round(startMs + MIN_WINDOW_MS), startMs, inferredDurationMs)
  }

  const scaleX = sourceWidth / width
  const scaleY = sourceHeight / height
  const boxX = clamp(Math.floor(minX * scaleX) - cropPad, 0, Math.max(0, sourceWidth - 2))
  const boxY = clamp(Math.floor(minY * scaleY) - cropPad, 0, Math.max(0, sourceHeight - 2))
  const boxRight = clamp(Math.ceil((maxX + 1) * scaleX) + cropPad, boxX + 2, sourceWidth)
  const boxBottom = clamp(Math.ceil((maxY + 1) * scaleY) + cropPad, boxY + 2, sourceHeight)
  const boxW = makeEven(boxRight - boxX, sourceWidth - boxX)
  const boxH = makeEven(boxBottom - boxY, sourceHeight - boxY)

  return {
    frameCount,
    durationMs: inferredDurationMs,
    static: false,
    activeFrames,
    motionWindow: { startMs, endMs },
    motionBox: { x: boxX, y: boxY, w: boxW, h: boxH },
    peakChangedRatio: frameSize > 0 ? Number((peakChanged / frameSize).toFixed(4)) : 0,
  }
}

function computeGrid(frameCount, requestedCols) {
  const count = Math.max(1, frameCount)
  if (requestedCols && requestedCols > 0) {
    const cols = Math.min(count, requestedCols)
    return { cols, rows: Math.ceil(count / cols) }
  }
  const cols = count <= 4 ? count : count <= 16 ? 4 : count <= 25 ? 5 : 6
  return { cols, rows: Math.ceil(count / cols) }
}

function escapeDrawtextPath(filePath) {
  return filePath.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'")
}

function renderContactSheet({
  inputPath,
  outPath,
  startMs,
  endMs,
  frames,
  cols,
  cellWidth,
  crop = null,
  fontFile = null,
}) {
  const spanMs = endMs - startMs
  if (spanMs <= 0) {
    throw new Error(`Cannot render contact sheet for empty window [${startMs}..${endMs}ms]`)
  }
  const targetFps = Math.max(0.25, Math.min(60, (Math.max(2, frames) - 1) / (spanMs / 1000)))
  const expectedCount = Math.max(1, Math.min(frames, Math.floor((spanMs / 1000) * targetFps) + 1))
  const grid = computeGrid(expectedCount, cols)

  const filters = [`fps=${targetFps.toFixed(4)}`]
  if (crop) {
    filters.push(`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}`)
  }
  const maxCellHeight = Math.round(cellWidth * 2.4)
  filters.push(
    `scale='min(${cellWidth},iw)':'min(${maxCellHeight},ih)':force_original_aspect_ratio=decrease:flags=lanczos`,
  )
  const fontPart = fontFile ? `fontfile='${escapeDrawtextPath(fontFile)}':` : ""
  filters.push(
    `drawtext=${fontPart}text='+%{eif\\:round(t*1000)\\:d}ms':x=6:y=6:fontsize=14:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=4`,
  )
  filters.push(`tile=${grid.cols}x${grid.rows}:padding=6:margin=6:color=${TILE_BG}`)

  const resolvedOut = path.resolve(outPath)
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true })
  const tempPath = `${resolvedOut}.tmp-${process.pid}-${Date.now()}.png`
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-ss",
        (startMs / 1000).toFixed(3),
        "-t",
        (spanMs / 1000).toFixed(3),
        "-i",
        inputPath,
        "-vf",
        filters.join(","),
        "-frames:v",
        "1",
        "-update",
        "1",
        tempPath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
    if (!fs.existsSync(tempPath) || fs.statSync(tempPath).size === 0) {
      throw new Error(
        `FFmpeg produced no frames for window [${startMs}..${endMs}ms] in ${inputPath}`,
      )
    }
    fs.renameSync(tempPath, resolvedOut)
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
  }
  return {
    outPath,
    cols: grid.cols,
    rows: grid.rows,
    sampledFps: Number(targetFps.toFixed(2)),
    sampledFrames: expectedCount,
  }
}

function renderClip({ inputPath, outPath, startMs, endMs, maxWidth = DEFAULT_CLIP_WIDTH }) {
  const spanMs = Math.max(100, endMs - startMs)
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-ss",
      (startMs / 1000).toFixed(3),
      "-t",
      (spanMs / 1000).toFixed(3),
      "-i",
      inputPath,
      "-vf",
      `scale='max(2,trunc(min(${maxWidth},iw)/2)*2)':-2:flags=lanczos`,
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "24",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-an",
      outPath,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  )
  return { outPath, bytes: fs.statSync(outPath).size }
}

function renderGif({
  inputPath,
  outPath,
  startMs,
  endMs,
  fps = DEFAULT_GIF_FPS,
  maxWidth = DEFAULT_GIF_WIDTH,
}) {
  const spanMs = Math.max(100, endMs - startMs)
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true })
  const palettePath = path.join(os.tmpdir(), `scryve-palette-${process.pid}-${Date.now()}.png`)
  const scaleFilter = `fps=${fps},scale='min(${maxWidth},iw)':-1:flags=lanczos`
  try {
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-ss",
        (startMs / 1000).toFixed(3),
        "-t",
        (spanMs / 1000).toFixed(3),
        "-i",
        inputPath,
        "-vf",
        `${scaleFilter},palettegen=stats_mode=diff`,
        palettePath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-v",
        "error",
        "-ss",
        (startMs / 1000).toFixed(3),
        "-t",
        (spanMs / 1000).toFixed(3),
        "-i",
        inputPath,
        "-i",
        palettePath,
        "-lavfi",
        `${scaleFilter} [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle`,
        outPath,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    )
  } finally {
    if (fs.existsSync(palettePath)) fs.unlinkSync(palettePath)
  }
  return { outPath, bytes: fs.statSync(outPath).size }
}

function defaultSiblingPath(inputPath, suffix) {
  const parsed = path.parse(inputPath)
  return path.join(parsed.dir || ".", `${parsed.name}${suffix}`)
}

function canonicalPath(filePath) {
  const resolved = path.resolve(filePath)
  try {
    return fs.realpathSync(resolved)
  } catch {
    return resolved
  }
}

function assertDistinctOutputPath(inputPath, outPath, flagName) {
  if (canonicalPath(inputPath) === canonicalPath(outPath)) {
    throw new Error(`${flagName} path must differ from input video: ${outPath}`)
  }
  try {
    const inputStat = fs.statSync(inputPath)
    const outStat = fs.statSync(outPath)
    if (inputStat.dev === outStat.dev && inputStat.ino === outStat.ino) {
      throw new Error(`${flagName} path must differ from input video: ${outPath}`)
    }
  } catch (error) {
    if (error && error.code === "ENOENT") return
    throw error
  }
}

function generateFilmstrip(inputPath, options = {}) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input video not found: ${inputPath}`)
  }
  const sheetPath = options.outPath ?? defaultSiblingPath(inputPath, ".filmstrip.png")
  assertDistinctOutputPath(inputPath, sheetPath, "--out")
  const requestedCropPath =
    typeof options.crop === "string"
      ? options.crop
      : options.crop
        ? defaultSiblingPath(inputPath, ".crop.png")
        : null
  if (requestedCropPath) assertDistinctOutputPath(inputPath, requestedCropPath, "--crop")
  const requestedClipPath =
    typeof options.clip === "string"
      ? options.clip
      : options.clip
        ? defaultSiblingPath(inputPath, ".clip.mp4")
        : null
  if (requestedClipPath) assertDistinctOutputPath(inputPath, requestedClipPath, "--clip")
  const requestedGifPath =
    typeof options.gif === "string"
      ? options.gif
      : options.gif
        ? defaultSiblingPath(inputPath, ".gif")
        : null
  if (requestedGifPath) assertDistinctOutputPath(inputPath, requestedGifPath, "--gif")

  const meta = probeVideo(inputPath)
  const padMs = options.padMs ?? DEFAULT_PAD_MS
  const clipPadMs = options.clipPadMs ?? DEFAULT_CLIP_PAD_MS
  const cropPad = options.cropPad ?? DEFAULT_CROP_PAD
  const threshold = options.threshold ?? DEFAULT_THRESHOLD
  const sampleFps = options.sampleFps ?? DEFAULT_SAMPLE_FPS
  const frames = clamp(options.frames ?? DEFAULT_FRAMES, 2, 36)
  const cellWidth = clamp(options.cellWidth ?? DEFAULT_CELL_WIDTH, 100, 800)

  const gray = decodeGrayFrames(inputPath, {
    sourceWidth: meta.width,
    sourceHeight: meta.height,
    sampleFps,
  })
  const analysis = analyzeGrayFrames(gray.buffer, {
    width: gray.width,
    height: gray.height,
    sampleFps: gray.sampleFps,
    sourceWidth: meta.width,
    sourceHeight: meta.height,
    threshold,
    padMs,
    cropPad,
    durationMs: meta.durationMs,
  })

  const durationMs = analysis.durationMs
  const windowStartMs =
    typeof options.fromMs === "number"
      ? clamp(options.fromMs, 0, durationMs)
      : analysis.motionWindow.startMs
  const windowEndMs =
    typeof options.toMs === "number"
      ? clamp(options.toMs, 0, durationMs)
      : analysis.motionWindow.endMs
  if (windowEndMs <= windowStartMs) {
    throw new Error(
      `Invalid empty window [${windowStartMs}..${windowEndMs}ms] for ${durationMs}ms video`,
    )
  }

  const fontFile = resolveFontFile()
  const sheet = renderContactSheet({
    inputPath,
    outPath: sheetPath,
    startMs: windowStartMs,
    endMs: windowEndMs,
    frames,
    cols: options.cols ?? null,
    cellWidth,
    fontFile,
  })

  let cropResult = null
  if (requestedCropPath && analysis.motionBox) {
    cropResult = renderContactSheet({
      inputPath,
      outPath: requestedCropPath,
      startMs: windowStartMs,
      endMs: windowEndMs,
      frames,
      cols: options.cols ?? null,
      cellWidth,
      crop: analysis.motionBox,
      fontFile,
    })
  }

  const clipStartMs = clamp(windowStartMs - Math.max(0, clipPadMs - padMs), 0, durationMs)
  const clipEndMs = clamp(windowEndMs + Math.max(0, clipPadMs - padMs), clipStartMs, durationMs)

  let clipResult = null
  if (requestedClipPath) {
    clipResult = renderClip({
      inputPath,
      outPath: requestedClipPath,
      startMs: clipStartMs,
      endMs: clipEndMs,
      maxWidth: options.clipWidth ?? DEFAULT_CLIP_WIDTH,
    })
  }

  let gifResult = null
  if (requestedGifPath) {
    gifResult = renderGif({
      inputPath,
      outPath: requestedGifPath,
      startMs: clipStartMs,
      endMs: clipEndMs,
      fps: options.gifFps ?? DEFAULT_GIF_FPS,
      maxWidth: options.gifWidth ?? DEFAULT_GIF_WIDTH,
    })
  }

  return {
    input: path.resolve(inputPath),
    source: {
      width: meta.width,
      height: meta.height,
      fps: Number(meta.fps.toFixed(2)),
      durationMs,
    },
    static: analysis.static,
    activeFrames: analysis.activeFrames,
    peakChangedRatio: analysis.peakChangedRatio,
    motionWindow: { startMs: windowStartMs, endMs: windowEndMs },
    motionBox: analysis.motionBox,
    sheet: { ...sheet, outPath: path.resolve(sheet.outPath) },
    crop: cropResult ? { ...cropResult, outPath: path.resolve(cropResult.outPath) } : null,
    clip: clipResult
      ? {
          ...clipResult,
          outPath: path.resolve(clipResult.outPath),
          startMs: clipStartMs,
          endMs: clipEndMs,
        }
      : null,
    gif: gifResult
      ? {
          ...gifResult,
          outPath: path.resolve(gifResult.outPath),
          startMs: clipStartMs,
          endMs: clipEndMs,
        }
      : null,
  }
}

function readOptionalValue(argv, index) {
  const next = argv[index + 1]
  if (next && !next.startsWith("-")) {
    return { value: next, nextIndex: index + 1 }
  }
  return { value: true, nextIndex: index }
}

function parseArgs(argv) {
  const opts = {
    input: null,
    outPath: null,
    frames: DEFAULT_FRAMES,
    cols: null,
    cellWidth: DEFAULT_CELL_WIDTH,
    fromMs: null,
    toMs: null,
    padMs: DEFAULT_PAD_MS,
    clipPadMs: DEFAULT_CLIP_PAD_MS,
    crop: false,
    cropPad: DEFAULT_CROP_PAD,
    clip: false,
    clipWidth: DEFAULT_CLIP_WIDTH,
    gif: false,
    gifFps: DEFAULT_GIF_FPS,
    gifWidth: DEFAULT_GIF_WIDTH,
    threshold: DEFAULT_THRESHOLD,
    sampleFps: DEFAULT_SAMPLE_FPS,
    json: false,
    help: false,
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--help" || arg === "-h") opts.help = true
    else if (arg === "--out" || arg === "-o") opts.outPath = argv[++i]
    else if (arg === "--frames") opts.frames = Number(argv[++i])
    else if (arg === "--cols") opts.cols = Number(argv[++i])
    else if (arg === "--cell-width") opts.cellWidth = Number(argv[++i])
    else if (arg === "--from") opts.fromMs = Number(argv[++i])
    else if (arg === "--to") opts.toMs = Number(argv[++i])
    else if (arg === "--pad-ms") opts.padMs = Number(argv[++i])
    else if (arg === "--clip-pad-ms") opts.clipPadMs = Number(argv[++i])
    else if (arg === "--crop-pad") opts.cropPad = Number(argv[++i])
    else if (arg === "--clip-width") opts.clipWidth = Number(argv[++i])
    else if (arg === "--gif-fps") opts.gifFps = Number(argv[++i])
    else if (arg === "--gif-width") opts.gifWidth = Number(argv[++i])
    else if (arg === "--threshold") opts.threshold = Number(argv[++i])
    else if (arg === "--sample-fps") opts.sampleFps = Number(argv[++i])
    else if (arg === "--crop") {
      const parsed = readOptionalValue(argv, i)
      opts.crop = parsed.value
      i = parsed.nextIndex
    } else if (arg === "--clip") {
      const parsed = readOptionalValue(argv, i)
      opts.clip = parsed.value
      i = parsed.nextIndex
    } else if (arg === "--gif") {
      const parsed = readOptionalValue(argv, i)
      opts.gif = parsed.value
      i = parsed.nextIndex
    } else if (arg === "--json") opts.json = true
    else if (!arg.startsWith("-") && !opts.input) opts.input = arg
    else throw new Error(`Unknown argument: ${arg}`)
  }

  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || !opts.input) {
    console.log(
      [
        "Usage: pnpm qa:filmstrip <video.mp4|webm> [options]",
        "  --out <path>          Contact sheet PNG path (default: <input>.filmstrip.png)",
        "  --frames <n>          Max frames in sheet (default: 16, range 2..36)",
        "  --cols <n>            Grid columns (default: auto)",
        "  --cell-width <px>     Cell width in px (default: 260)",
        "  --from <ms>           Explicit window start in ms",
        "  --to <ms>             Explicit window end in ms",
        "  --pad-ms <ms>         Padding around detected motion burst (default: 120)",
        "  --crop [path]         Also write a zoomed strip cropped to the moving region",
        "  --clip [path]         Also write a compact H.264 MP4 trimmed around motion (for chat/PRs)",
        "  --gif [path]          Also write a compact GIF trimmed around motion",
        "  --json                Output JSON summary",
      ].join("\n"),
    )
    if (!opts.help) process.exitCode = 2
    return
  }

  const result = generateFilmstrip(opts.input, opts)
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }

  const windowLabel = result.static
    ? `static clip (0..${result.source.durationMs}ms)`
    : `${result.motionWindow.startMs}..${result.motionWindow.endMs}ms (${result.activeFrames} active frames)`
  console.log(`Filmstrip ready: ${result.sheet.outPath}`)
  console.log(
    `  window=${windowLabel} grid=${result.sheet.cols}x${result.sheet.rows} (~${result.sheet.sampledFps}fps)`,
  )
  if (result.motionBox) {
    const { x, y, w, h } = result.motionBox
    console.log(`  motionBox=${x},${y} ${w}x${h}`)
  }
  if (result.crop) console.log(`  crop=${result.crop.outPath}`)
  if (result.clip)
    console.log(`  clip=${result.clip.outPath} (${Math.round(result.clip.bytes / 1024)} KB)`)
  if (result.gif)
    console.log(`  gif=${result.gif.outPath} (${Math.round(result.gif.bytes / 1024)} KB)`)
}

if (require.main === module) {
  main()
}

module.exports = {
  analyzeGrayFrames,
  assertDistinctOutputPath,
  computeGrid,
  generateFilmstrip,
  hasFfmpeg: () =>
    spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0 &&
    spawnSync("ffprobe", ["-version"], { stdio: "ignore" }).status === 0,
  parseArgs,
  parseDisplayRotation,
  parseFrameRate,
  resolveDisplayDimensions,
}
