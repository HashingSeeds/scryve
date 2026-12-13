const assert = require("node:assert/strict")
const { Buffer } = require("node:buffer")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { describe, it } = require("node:test")

const {
  analyzeGrayFrames,
  assertDistinctOutputPath,
  computeGrid,
  generateFilmstrip,
  hasFfmpeg,
  parseArgs,
  parseFrameRate,
  resolveDisplayDimensions,
} = require("./filmstrip.cjs")

function makeSyntheticGrayClip({ width, height, frameCount, activeStart, activeEnd, box }) {
  const frameSize = width * height
  const buffer = Buffer.alloc(frameSize * frameCount, 20)
  for (let frame = 0; frame < frameCount; frame++) {
    const offset = frame * frameSize
    const progress =
      frame < activeStart
        ? 0
        : frame >= activeEnd
          ? 1
          : (frame - activeStart) / Math.max(1, activeEnd - activeStart)
    const x0 = Math.round(box.startX + (box.endX - box.startX) * progress)
    const y0 = box.y
    for (let y = y0; y < y0 + box.h; y++) {
      for (let x = x0; x < x0 + box.w; x++) {
        buffer[offset + y * width + x] = 240
      }
    }
  }
  return buffer
}

describe("filmstrip pure analysis", () => {
  it("parses fractional and numeric frame rates", () => {
    assert.equal(parseFrameRate("30000/1001").toFixed(2), "29.97")
    assert.equal(parseFrameRate("60/1"), 60)
    assert.equal(parseFrameRate("24"), 24)
    assert.equal(parseFrameRate("0/0"), 30)
  })

  it("picks balanced contact sheet grids", () => {
    assert.deepEqual(computeGrid(4), { cols: 4, rows: 1 })
    assert.deepEqual(computeGrid(12), { cols: 4, rows: 3 })
    assert.deepEqual(computeGrid(16), { cols: 4, rows: 4 })
    assert.deepEqual(computeGrid(20), { cols: 5, rows: 4 })
    assert.deepEqual(computeGrid(10, 2), { cols: 2, rows: 5 })
  })

  it("detects a localized motion burst and maps its bounding box back to source coords", () => {
    const buffer = makeSyntheticGrayClip({
      width: 80,
      height: 160,
      frameCount: 30,
      activeStart: 10,
      activeEnd: 18,
      box: { startX: 20, endX: 40, y: 60, w: 10, h: 10 },
    })

    const result = analyzeGrayFrames(buffer, {
      width: 80,
      height: 160,
      sampleFps: 15,
      sourceWidth: 400,
      sourceHeight: 800,
      padMs: 100,
      cropPad: 20,
      durationMs: 2000,
    })

    assert.equal(result.static, false)
    assert.ok(result.activeFrames >= 7)
    assert.ok(result.motionWindow.startMs >= 450 && result.motionWindow.startMs <= 700)
    assert.ok(result.motionWindow.endMs >= 1200 && result.motionWindow.endMs <= 1450)
    assert.ok(result.motionBox)
    assert.ok(result.motionBox.x <= 100 && result.motionBox.x + result.motionBox.w >= 250)
    assert.ok(result.motionBox.y <= 300 && result.motionBox.y + result.motionBox.h >= 350)
    assert.equal(result.motionBox.w % 2, 0)
    assert.equal(result.motionBox.h % 2, 0)
  })

  it("handles static clips without throwing", () => {
    const buffer = Buffer.alloc(80 * 160 * 10, 40)
    const result = analyzeGrayFrames(buffer, {
      width: 80,
      height: 160,
      sampleFps: 15,
      sourceWidth: 400,
      sourceHeight: 800,
      durationMs: 1000,
    })
    assert.equal(result.static, true)
    assert.equal(result.motionBox, null)
    assert.deepEqual(result.motionWindow, { startMs: 0, endMs: 1000 })
  })

  it("swaps encoded dimensions when display rotation metadata is 90 or 270 degrees", () => {
    assert.deepEqual(
      resolveDisplayDimensions({
        width: 360,
        height: 640,
        side_data_list: [{ rotation: -90 }],
      }),
      { width: 640, height: 360, rotation: 270 },
    )
    assert.deepEqual(
      resolveDisplayDimensions({
        width: 360,
        height: 640,
        tags: { rotate: "180" },
      }),
      { width: 360, height: 640, rotation: 180 },
    )
  })

  it("rejects direct and hard-link aliases to the input path", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-filmstrip-alias-"))
    try {
      const inputPath = path.join(dir, "input.mp4")
      const hardLinkPath = path.join(dir, "alias.mp4")
      fs.writeFileSync(inputPath, "stub")
      fs.linkSync(inputPath, hardLinkPath)

      assert.throws(
        () => assertDistinctOutputPath(inputPath, inputPath, "--out"),
        /--out path must differ from input video/,
      )
      assert.throws(
        () => assertDistinctOutputPath(inputPath, hardLinkPath, "--clip"),
        /--clip path must differ from input video/,
      )
      assert.doesNotThrow(() =>
        assertDistinctOutputPath(inputPath, path.join(dir, "out.png"), "--out"),
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it("parses optional path flags for crop, clip, and gif", () => {
    const opts = parseArgs(["demo.mp4", "--crop", "--clip", "out.mp4", "--gif", "--json"])
    assert.equal(opts.input, "demo.mp4")
    assert.equal(opts.crop, true)
    assert.equal(opts.clip, "out.mp4")
    assert.equal(opts.gif, true)
    assert.equal(opts.json, true)
  })
})

describe("filmstrip end-to-end with ffmpeg", { skip: !hasFfmpeg() }, () => {
  it("generates contact sheet, cropped strip, compact mp4 clip, and gif from a real video", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-filmstrip-test-"))
    try {
      const videoPath = path.join(dir, "sample.mp4")
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x111111:s=360x640:r=30:d=2.0",
          "-f",
          "lavfi",
          "-i",
          "color=c=0xffffff:s=48x48:r=30:d=2.0",
          "-filter_complex",
          "[0:v][1:v]overlay=x='if(lt(t,0.6),40,if(gt(t,1.2),240,40+200*(t-0.6)/0.6))':y=280:shortest=1",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          videoPath,
        ],
        { stdio: "ignore" },
      )

      const result = generateFilmstrip(videoPath, {
        frames: 12,
        crop: true,
        clip: true,
        gif: true,
      })

      assert.equal(result.static, false)
      assert.ok(result.motionWindow.startMs >= 350 && result.motionWindow.startMs <= 650)
      assert.ok(result.motionWindow.endMs >= 1200 && result.motionWindow.endMs <= 1550)
      assert.ok(result.motionBox)
      assert.ok(result.motionBox.h < 250, `Expected tight crop height, got ${result.motionBox.h}`)

      for (const filePath of [
        result.sheet.outPath,
        result.crop.outPath,
        result.clip.outPath,
        result.gif.outPath,
      ]) {
        assert.ok(fs.existsSync(filePath), `Expected output file ${filePath}`)
        assert.ok(fs.statSync(filePath).size > 500, `Expected non-empty output ${filePath}`)
      }
      const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47])
      assert.deepEqual(fs.readFileSync(result.sheet.outPath).subarray(0, 4), pngMagic)
      assert.deepEqual(fs.readFileSync(result.crop.outPath).subarray(0, 4), pngMagic)
      assert.equal(fs.readFileSync(result.gif.outPath).subarray(0, 3).toString("ascii"), "GIF")
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it("handles odd-dimension WebM recordings below the clip width cap", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-filmstrip-odd-"))
    try {
      const videoPath = path.join(dir, "odd.webm")
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x111111:s=321x241:r=15:d=1.0",
          "-c:v",
          "libvpx",
          videoPath,
        ],
        { stdio: "ignore" },
      )

      const result = generateFilmstrip(videoPath, { frames: 4, clip: true })
      assert.ok(fs.existsSync(result.sheet.outPath))
      assert.ok(fs.existsSync(result.clip.outPath))
      assert.ok(result.clip.bytes > 500)

      assert.throws(
        () => generateFilmstrip(videoPath, { fromMs: 1000, toMs: 1000 }),
        /Invalid empty window/,
      )
      assert.throws(
        () => generateFilmstrip(videoPath, { outPath: videoPath }),
        /--out path must differ from input video/,
      )
      const hardLinkPath = path.join(dir, "alias.mp4")
      fs.linkSync(videoPath, hardLinkPath)
      assert.throws(
        () => generateFilmstrip(videoPath, { clip: hardLinkPath }),
        /--clip path must differ from input video/,
      )
      assert.ok(fs.existsSync(videoPath))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it("uses display dimensions for rotation-metadata recordings when computing motionBox", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-filmstrip-rot-"))
    try {
      const basePath = path.join(dir, "base.mp4")
      const videoPath = path.join(dir, "rotated.mp4")
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-f",
          "lavfi",
          "-i",
          "color=c=0x111111:s=240x480:r=15:d=1.2",
          "-f",
          "lavfi",
          "-i",
          "color=c=0xffffff:s=40x40:r=15:d=1.2",
          "-filter_complex",
          "[0:v][1:v]overlay=x=20:y='if(lt(t,0.3),40,if(gt(t,0.9),240,40+200*(t-0.3)/0.6))':shortest=1",
          "-c:v",
          "libx264",
          "-pix_fmt",
          "yuv420p",
          basePath,
        ],
        { stdio: "ignore" },
      )
      execFileSync(
        "ffmpeg",
        ["-y", "-v", "error", "-display_rotation", "90", "-i", basePath, "-c", "copy", videoPath],
        { stdio: "ignore" },
      )

      const result = generateFilmstrip(videoPath, { frames: 6, crop: true })
      assert.equal(result.source.width, 480)
      assert.equal(result.source.height, 240)
      assert.ok(result.motionBox)
      assert.ok(result.motionBox.x + result.motionBox.w <= 480)
      assert.ok(result.motionBox.y + result.motionBox.h <= 240)
      assert.ok(fs.existsSync(result.crop.outPath))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
