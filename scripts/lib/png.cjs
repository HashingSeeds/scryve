const { Buffer } = require("node:buffer")
const { deflateSync, inflateSync } = require("node:zlib")

const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 4, "latin1")
  const body = Buffer.concat([head.subarray(4), data])
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([head, data, tail])
}

function unfilter(filterType, line, prev, cur, bpp) {
  for (let i = 0; i < line.length; i++) {
    const a = i >= bpp ? cur[i - bpp] : 0
    const b = prev[i]
    const c = i >= bpp ? prev[i - bpp] : 0
    let x = line[i]
    if (filterType === 1) x += a
    else if (filterType === 2) x += b
    else if (filterType === 3) x += (a + b) >> 1
    else if (filterType === 4) {
      const p = a + b - c
      const pa = Math.abs(p - a)
      const pb = Math.abs(p - b)
      const pc = Math.abs(p - c)
      x += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
    }
    cur[i] = x & 255
  }
}

function decodePng(buf) {
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== SIGNATURE[i]) throw new Error("Input is not a valid PNG")
  }
  let pos = 8
  let width = 0
  let height = 0
  let depth = 0
  let color = 0
  let interlace = 0
  let palette = null
  let trns = null
  const idat = []
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString("latin1", pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      depth = data[8]
      color = data[9]
      interlace = data[12]
    } else if (type === "PLTE") palette = data
    else if (type === "tRNS") trns = data
    else if (type === "IDAT") idat.push(data)
    else if (type === "IEND") break
    pos += 12 + len
  }
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[color]
  if (!channels || (color === 3 && !palette) || interlace !== 0) {
    throw new Error(`Unsupported PNG format: color=${color} depth=${depth} interlace=${interlace}`)
  }
  const raw = inflateSync(Buffer.concat(idat))
  const out = new Uint8Array(width * height * 4)
  const bits = channels * depth
  const bpp = Math.max(1, bits >> 3)
  const stride = Math.ceil((width * bits) / 8)
  let prev = new Uint8Array(stride)
  let cur = new Uint8Array(stride)
  const sample = (row, x, c) => {
    const bit = (x * channels + c) * depth
    if (depth === 16) return (row[bit >> 3] << 8) | row[(bit >> 3) + 1]
    if (depth === 8) return row[bit >> 3]
    return (row[bit >> 3] >> (8 - depth - (bit & 7))) & ((1 << depth) - 1)
  }
  const toByte = (v) =>
    depth === 16 ? v >> 8 : depth === 8 ? v : Math.round((v * 255) / ((1 << depth) - 1))

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1)
    unfilter(raw[rowStart], raw.subarray(rowStart + 1, rowStart + 1 + stride), prev, cur, bpp)
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4
      if (color === 3) {
        const k = sample(cur, x, 0)
        out[d] = palette[3 * k]
        out[d + 1] = palette[3 * k + 1]
        out[d + 2] = palette[3 * k + 2]
        out[d + 3] = trns && k < trns.length ? trns[k] : 255
      } else {
        const grey = color === 0 || color === 4
        const r = toByte(sample(cur, x, 0))
        const g = grey ? r : toByte(sample(cur, x, 1))
        const b = grey ? r : toByte(sample(cur, x, 2))
        const a = color === 4 || color === 6 ? toByte(sample(cur, x, channels - 1)) : 255
        out[d] = r
        out[d + 1] = g
        out[d + 2] = b
        out[d + 3] = a
      }
    }
    const swap = prev
    prev = cur
    cur = swap
  }
  return { width, height, data: out }
}

function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    Buffer.from(data.buffer, data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1)
  }
  return Buffer.concat([
    SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

function readPixel(png, px, py) {
  if (px < 0 || py < 0 || px >= png.width || py >= png.height) return null
  const i = (py * png.width + px) * 4
  return [png.data[i], png.data[i + 1], png.data[i + 2]]
}

function colorDistance(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

function distanceToColorSegment(p, a, b) {
  const ab0 = b[0] - a[0]
  const ab1 = b[1] - a[1]
  const ab2 = b[2] - a[2]
  const lenSq = ab0 * ab0 + ab1 * ab1 + ab2 * ab2
  if (lenSq === 0) return colorDistance(p, a)
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * ab0 + (p[1] - a[1]) * ab1 + (p[2] - a[2]) * ab2) / lenSq),
  )
  return colorDistance(p, [a[0] + t * ab0, a[1] + t * ab1, a[2] + t * ab2])
}

function findModalColor(samples, tolerance = 12) {
  let best = null
  let bestCount = 0
  for (const candidate of samples) {
    let matches = 0
    for (const other of samples) {
      if (colorDistance(candidate, other) <= tolerance) matches++
    }
    if (matches > bestCount) {
      best = candidate
      bestCount = matches
    }
  }
  return { color: best, count: bestCount }
}

function sampleBackdrop(png, rect, scale = 1) {
  const cornerInset = Math.min(2, rect.w / 8, rect.h / 8)
  const corners = [
    [rect.x + cornerInset, rect.y + cornerInset],
    [rect.x + rect.w - cornerInset, rect.y + cornerInset],
    [rect.x + cornerInset, rect.y + rect.h - cornerInset],
    [rect.x + rect.w - cornerInset, rect.y + rect.h - cornerInset],
  ]
    .map(([x, y]) => readPixel(png, Math.floor(x * scale), Math.floor(y * scale)))
    .filter(Boolean)
  const cornerMode = findModalColor(corners)
  const exterior = cornerMode.count >= 2 ? cornerMode.color : null

  const interior = []
  const padX = Math.min(rect.w * 0.15, rect.h * 0.45)
  const padY = Math.min(rect.h * 0.18, 4)
  const xStart = rect.x + padX
  const xEnd = rect.x + rect.w - padX
  const yStart = rect.y + padY
  const yEnd = rect.y + rect.h - padY
  const stepsX = 7
  const stepsY = 5
  for (let iy = 0; iy < stepsY; iy++) {
    const y = yStart + ((yEnd - yStart) * iy) / (stepsY - 1)
    for (let ix = 0; ix < stepsX; ix++) {
      const x = xStart + ((xEnd - xStart) * ix) / (stepsX - 1)
      const rgb = readPixel(png, Math.floor(x * scale), Math.floor(y * scale))
      if (rgb) interior.push(rgb)
    }
  }
  if (interior.length === 0) return null
  const interiorMode = findModalColor(interior)
  if (!interiorMode.color || interiorMode.count < interior.length * 0.35) return null
  return {
    fill: interiorMode.color,
    exterior: exterior && colorDistance(exterior, interiorMode.color) >= 16 ? exterior : null,
  }
}

function measureInkOffset(png, rect, { scale = 1, threshold = 24 } = {}) {
  const backdrop = sampleBackdrop(png, rect, scale)
  if (!backdrop) return null
  const { fill, exterior } = backdrop
  const x0 = Math.max(0, Math.floor((rect.x + 1) * scale))
  const y0 = Math.max(0, Math.floor((rect.y + 1) * scale))
  const x1 = Math.min(png.width - 1, Math.ceil((rect.x + rect.w - 1) * scale))
  const y1 = Math.min(png.height - 1, Math.ceil((rect.y + rect.h - 1) * scale))
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let inkPixels = 0
  const radius = Math.min(rect.w, rect.h) / 2
  const innerLimit = Math.max(0, radius - 2)
  for (let py = y0; py <= y1; py++) {
    const ptY = (py + 0.5) / scale
    const ry = Math.max(rect.y + radius - ptY, 0, ptY - (rect.y + rect.h - radius))
    for (let px = x0; px <= x1; px++) {
      const rgb = readPixel(png, px, py)
      if (!rgb) continue
      const ptX = (px + 0.5) / scale
      const rx = Math.max(rect.x + radius - ptX, 0, ptX - (rect.x + rect.w - radius))
      const nearCornerBorder = rx * rx + ry * ry >= innerLimit * innerLimit
      const dist =
        exterior && nearCornerBorder
          ? distanceToColorSegment(rgb, fill, exterior)
          : colorDistance(rgb, fill)
      if (dist >= threshold) {
        inkPixels++
        if (px < minX) minX = px
        if (py < minY) minY = py
        if (px > maxX) maxX = px
        if (py > maxY) maxY = py
      }
    }
  }
  if (inkPixels === 0) return null
  const inkCenterX = (minX + maxX) / 2 / scale
  const inkCenterY = (minY + maxY) / 2 / scale
  const boxCenterX = rect.x + rect.w / 2
  const boxCenterY = rect.y + rect.h / 2
  return {
    offsetX: Number((inkCenterX - boxCenterX).toFixed(2)),
    offsetY: Number((inkCenterY - boxCenterY).toFixed(2)),
    inkPixels,
    bg: fill,
    inkBox: {
      x: Number((minX / scale).toFixed(2)),
      y: Number((minY / scale).toFixed(2)),
      w: Number(((maxX - minX + 1) / scale).toFixed(2)),
      h: Number(((maxY - minY + 1) / scale).toFixed(2)),
    },
  }
}

module.exports = {
  colorDistance,
  decodePng,
  encodePng,
  measureInkOffset,
  readPixel,
  sampleBackdrop,
}
