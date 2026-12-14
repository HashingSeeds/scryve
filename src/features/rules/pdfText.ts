import { unzlibSync } from "fflate"

import { finish, type Sliced } from "./slices"

type PdfRef = { readonly kind: "ref"; readonly num: number; readonly gen: number }
type PdfName = { readonly kind: "name"; readonly value: string }
type PdfString = { readonly kind: "str"; readonly bytes: Uint8Array }
type PdfDict = { readonly kind: "dict"; readonly map: Map<string, PdfValue> }
type PdfStream = {
  readonly kind: "stream"
  readonly dict: Map<string, PdfValue>
  readonly data: Uint8Array
}
type PdfValue =
  null | boolean | number | PdfRef | PdfName | PdfString | PdfValue[] | PdfDict | PdfStream

type CMap = {
  readonly byteLength: 1 | 2
  readonly map: Map<number, string>
}

type FontMap = Map<string, CMap | null>

// why: Windows-1252 overrides 0x80..0x9F where WinAnsiEncoding diverges from Latin-1.
const WIN_ANSI_HIGH: Readonly<Record<number, string>> = {
  0x80: "\u20ac",
  0x82: "\u201a",
  0x83: "\u0192",
  0x84: "\u201e",
  0x85: "\u2026",
  0x86: "\u2020",
  0x87: "\u2021",
  0x88: "\u02c6",
  0x89: "\u2030",
  0x8a: "\u0160",
  0x8b: "\u2039",
  0x8c: "\u0152",
  0x8e: "\u017d",
  0x91: "\u2018",
  0x92: "\u2019",
  0x93: "\u201c",
  0x94: "\u201d",
  0x95: "\u2022",
  0x96: "\u2013",
  0x97: "\u2014",
  0x98: "\u02dc",
  0x99: "\u2122",
  0x9a: "\u0161",
  0x9b: "\u203a",
  0x9c: "\u0153",
  0x9e: "\u017e",
  0x9f: "\u0178",
}

function isWhitespace(byte: number) {
  return (
    byte === 0x00 ||
    byte === 0x09 ||
    byte === 0x0a ||
    byte === 0x0c ||
    byte === 0x0d ||
    byte === 0x20
  )
}

function isDelimiter(byte: number) {
  return (
    byte === 0x28 ||
    byte === 0x29 ||
    byte === 0x3c ||
    byte === 0x3e ||
    byte === 0x5b ||
    byte === 0x5d ||
    byte === 0x7b ||
    byte === 0x7d ||
    byte === 0x2f ||
    byte === 0x25
  )
}

function bytesToLatin1(bytes: Uint8Array, start = 0, end = bytes.length): string {
  const parts: string[] = []
  const chunk = 0x4000
  for (let i = start; i < end; i += chunk) {
    const sliceEnd = Math.min(i + chunk, end)
    let text = ""
    for (let j = i; j < sliceEnd; j++) text += String.fromCharCode(bytes[j])
    parts.push(text)
  }
  return parts.join("")
}

function hexValue(byte: number): number {
  if (byte >= 0x30 && byte <= 0x39) return byte - 0x30
  if (byte >= 0x41 && byte <= 0x46) return byte - 0x41 + 10
  if (byte >= 0x61 && byte <= 0x66) return byte - 0x61 + 10
  return -1
}

function indexOfAscii(data: Uint8Array, needle: string, from: number): number {
  const len = needle.length
  const first = needle.charCodeAt(0)
  const limit = data.length - len
  outer: for (let i = from; i <= limit; i++) {
    if (data[i] !== first) continue
    for (let j = 1; j < len; j++) {
      if (data[i + j] !== needle.charCodeAt(j)) continue outer
    }
    return i
  }
  return -1
}

class PdfReader {
  pos: number

  constructor(
    readonly data: Uint8Array,
    start = 0,
  ) {
    this.pos = start
  }

  skipWsAndComments() {
    const { data } = this
    while (this.pos < data.length) {
      const byte = data[this.pos]
      if (isWhitespace(byte)) {
        this.pos++
      } else if (byte === 0x25) {
        while (this.pos < data.length && data[this.pos] !== 0x0a && data[this.pos] !== 0x0d) {
          this.pos++
        }
      } else {
        break
      }
    }
  }

  readToken(): string | undefined {
    this.skipWsAndComments()
    if (this.pos >= this.data.length) return undefined
    const start = this.pos
    while (
      this.pos < this.data.length &&
      !isWhitespace(this.data[this.pos]) &&
      !isDelimiter(this.data[this.pos])
    ) {
      this.pos++
    }
    if (this.pos === start) return undefined
    return bytesToLatin1(this.data, start, this.pos)
  }

  readName(): PdfName {
    this.pos++
    const bytes: number[] = []
    while (
      this.pos < this.data.length &&
      !isWhitespace(this.data[this.pos]) &&
      !isDelimiter(this.data[this.pos])
    ) {
      const b = this.data[this.pos++]
      if (b === 0x23 && this.pos + 1 < this.data.length) {
        const hi = hexValue(this.data[this.pos])
        const lo = hexValue(this.data[this.pos + 1])
        if (hi >= 0 && lo >= 0) {
          bytes.push((hi << 4) | lo)
          this.pos += 2
          continue
        }
      }
      bytes.push(b)
    }
    return { kind: "name", value: bytesToLatin1(new Uint8Array(bytes)) }
  }

  readLiteralString(): PdfString {
    this.pos++
    const out: number[] = []
    let depth = 1
    while (this.pos < this.data.length && depth > 0) {
      const b = this.data[this.pos++]
      if (b === 0x5c) {
        if (this.pos >= this.data.length) break
        const next = this.data[this.pos++]
        switch (next) {
          case 0x6e:
            out.push(0x0a)
            break
          case 0x72:
            out.push(0x0d)
            break
          case 0x74:
            out.push(0x09)
            break
          case 0x62:
            out.push(0x08)
            break
          case 0x66:
            out.push(0x0c)
            break
          case 0x0d:
            if (this.data[this.pos] === 0x0a) this.pos++
            break
          case 0x0a:
            break
          default:
            if (next >= 0x30 && next <= 0x37) {
              let oct = next - 0x30
              for (let k = 0; k < 2 && this.pos < this.data.length; k++) {
                const d = this.data[this.pos]
                if (d < 0x30 || d > 0x37) break
                oct = (oct << 3) | (d - 0x30)
                this.pos++
              }
              out.push(oct & 0xff)
            } else {
              out.push(next)
            }
        }
      } else if (b === 0x28) {
        depth++
        out.push(b)
      } else if (b === 0x29) {
        depth--
        if (depth > 0) out.push(b)
      } else {
        out.push(b)
      }
    }
    return { kind: "str", bytes: new Uint8Array(out) }
  }

  readHexString(): PdfString {
    this.pos++
    const nibbles: number[] = []
    while (this.pos < this.data.length) {
      const b = this.data[this.pos++]
      if (b === 0x3e) break
      const val = hexValue(b)
      if (val >= 0) nibbles.push(val)
    }
    if (nibbles.length % 2 === 1) nibbles.push(0)
    const out = new Uint8Array(nibbles.length / 2)
    for (let i = 0; i < out.length; i++) {
      out[i] = (nibbles[i * 2] << 4) | nibbles[i * 2 + 1]
    }
    return { kind: "str", bytes: out }
  }

  readArray(): PdfValue[] {
    this.pos++
    const items: PdfValue[] = []
    while (this.pos < this.data.length) {
      this.skipWsAndComments()
      if (this.data[this.pos] === 0x5d) {
        this.pos++
        break
      }
      const value = this.readValue()
      if (value === undefined) break
      items.push(value)
    }
    return items
  }

  readDict(): PdfDict {
    this.pos += 2
    const map = new Map<string, PdfValue>()
    while (this.pos < this.data.length) {
      this.skipWsAndComments()
      if (this.data[this.pos] === 0x3e && this.data[this.pos + 1] === 0x3e) {
        this.pos += 2
        break
      }
      if (this.data[this.pos] !== 0x2f) {
        this.pos++
        continue
      }
      const key = this.readName().value
      const value = this.readValue()
      if (value !== undefined) map.set(key, value)
    }
    return { kind: "dict", map }
  }

  readValue(): PdfValue | undefined {
    this.skipWsAndComments()
    if (this.pos >= this.data.length) return undefined
    const b = this.data[this.pos]
    if (b === 0x2f) return this.readName()
    if (b === 0x28) return this.readLiteralString()
    if (b === 0x5b) return this.readArray()
    if (b === 0x3c) {
      return this.data[this.pos + 1] === 0x3c ? this.readDict() : this.readHexString()
    }
    const saved = this.pos
    const token = this.readToken()
    if (!token) return undefined
    if (token === "null") return null
    if (token === "true") return true
    if (token === "false") return false
    const num = Number(token)
    if (!Number.isNaN(num)) {
      if (Number.isInteger(num) && num >= 0) {
        const afterNum = this.pos
        const genToken = this.readToken()
        const gen = genToken !== undefined ? Number(genToken) : Number.NaN
        if (Number.isInteger(gen) && gen >= 0 && this.readToken() === "R") {
          return { kind: "ref", num, gen }
        }
        this.pos = afterNum
      }
      return num
    }
    this.pos = saved
    return undefined
  }
}

function asDict(value: PdfValue | undefined): Map<string, PdfValue> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined
  if (value.kind === "stream") return value.dict
  if (value.kind === "dict") return value.map
  return undefined
}

function asName(value: PdfValue | undefined): string | undefined {
  return value && typeof value === "object" && !Array.isArray(value) && value.kind === "name"
    ? value.value
    : undefined
}

function asNumber(value: PdfValue | undefined): number | undefined {
  return typeof value === "number" ? value : undefined
}

function asStream(value: PdfValue | undefined): PdfStream | undefined {
  return value && typeof value === "object" && !Array.isArray(value) && value.kind === "stream"
    ? value
    : undefined
}

function asRef(value: PdfValue | undefined): PdfRef | undefined {
  return value && typeof value === "object" && !Array.isArray(value) && value.kind === "ref"
    ? value
    : undefined
}

function isObjectHeaderBoundary(data: Uint8Array, index: number) {
  return index === 0 || isWhitespace(data[index - 1])
}

function indexTopLevelObjects(data: Uint8Array): Map<number, PdfValue> {
  const objects = new Map<number, PdfValue>()
  const reader = new PdfReader(data, 0)
  const len = data.length
  let pos = 0

  while (pos < len) {
    const objIdx = indexOfAscii(data, "obj", pos)
    if (objIdx === -1) break
    const afterObj = objIdx + 3
    if (
      objIdx === 0 ||
      !isWhitespace(data[objIdx - 1]) ||
      (afterObj < len && !isWhitespace(data[afterObj]) && !isDelimiter(data[afterObj]))
    ) {
      pos = afterObj
      continue
    }

    let back = objIdx - 1
    while (back >= 0 && isWhitespace(data[back])) back--
    const genEnd = back + 1
    while (back >= 0 && data[back] >= 0x30 && data[back] <= 0x39) back--
    const genStart = back + 1
    if (genStart === genEnd || back < 0 || !isWhitespace(data[back])) {
      pos = afterObj
      continue
    }
    while (back >= 0 && isWhitespace(data[back])) back--
    const numEnd = back + 1
    while (back >= 0 && data[back] >= 0x30 && data[back] <= 0x39) back--
    const numStart = back + 1
    if (numStart === numEnd || !isObjectHeaderBoundary(data, numStart)) {
      pos = afterObj
      continue
    }
    const num = Number(bytesToLatin1(data, numStart, numEnd))
    const gen = Number(bytesToLatin1(data, genStart, genEnd))
    if (!Number.isInteger(num) || !Number.isInteger(gen)) {
      pos = afterObj
      continue
    }

    reader.pos = afterObj
    const value = reader.readValue()
    if (value === undefined) {
      pos = afterObj
      continue
    }

    if (value && typeof value === "object" && !Array.isArray(value) && value.kind === "dict") {
      const beforeStream = reader.pos
      const next = reader.readToken()
      if (next === "stream") {
        let streamStart = reader.pos
        if (data[streamStart] === 0x0d && data[streamStart + 1] === 0x0a) streamStart += 2
        else if (data[streamStart] === 0x0a || data[streamStart] === 0x0d) streamStart += 1

        const declared = asNumber(value.map.get("Length"))
        let streamEnd = -1
        if (declared !== undefined && declared >= 0 && streamStart + declared <= len) {
          streamEnd = streamStart + declared
        } else {
          streamEnd = indexOfAscii(data, "endstream", streamStart)
          if (streamEnd !== -1) {
            if (data[streamEnd - 1] === 0x0a) streamEnd--
            if (data[streamEnd - 1] === 0x0d) streamEnd--
          }
        }
        if (streamEnd >= streamStart) {
          objects.set(num, {
            kind: "stream",
            dict: value.map,
            data: data.subarray(streamStart, streamEnd),
          })
          const endStreamPos = indexOfAscii(data, "endstream", streamEnd)
          pos = endStreamPos === -1 ? streamEnd : endStreamPos + 9
          continue
        }
      }
      reader.pos = beforeStream
    }

    objects.set(num, value)
    pos = reader.pos
  }
  return objects
}

function decodeStream(stream: PdfStream): Uint8Array | undefined {
  const filterVal = stream.dict.get("Filter")
  const filters: string[] = []
  if (Array.isArray(filterVal)) {
    for (const f of filterVal) {
      const name = asName(f)
      if (name) filters.push(name)
    }
  } else {
    const name = asName(filterVal)
    if (name) filters.push(name)
  }

  let data = stream.data
  for (const filter of filters) {
    if (filter === "FlateDecode" || filter === "Fl") {
      try {
        data = unzlibSync(data)
      } catch {
        return undefined
      }
    } else {
      return undefined
    }
  }
  return data
}

function unpackObjectStreams(objects: Map<number, PdfValue>) {
  const streams: PdfStream[] = []
  for (const val of objects.values()) {
    const stream = asStream(val)
    if (stream && asName(stream.dict.get("Type")) === "ObjStm") streams.push(stream)
  }
  for (const stream of streams) {
    const first = asNumber(stream.dict.get("First"))
    const count = asNumber(stream.dict.get("N"))
    if (first === undefined || count === undefined || first < 0 || count <= 0) continue
    const decoded = decodeStream(stream)
    if (!decoded || first > decoded.length) continue
    const header = new PdfReader(decoded, 0)
    const pairs: Array<{ num: number; offset: number }> = []
    for (let i = 0; i < count; i++) {
      const numTok = header.readToken()
      const offTok = header.readToken()
      if (!numTok || !offTok) break
      const num = Number(numTok)
      const offset = Number(offTok)
      if (Number.isInteger(num) && Number.isInteger(offset)) pairs.push({ num, offset })
    }
    const body = new PdfReader(decoded, first)
    for (const { num, offset } of pairs) {
      if (objects.has(num)) continue
      body.pos = first + offset
      const value = body.readValue()
      if (value !== undefined) objects.set(num, value)
    }
  }
}

function resolve(
  objects: Map<number, PdfValue>,
  value: PdfValue | undefined,
): PdfValue | undefined {
  let current = value
  for (let depth = 0; depth < 8; depth++) {
    const ref = asRef(current)
    if (!ref) return current
    current = objects.get(ref.num)
  }
  return current
}

function hexBytesToNumber(bytes: Uint8Array): number {
  let value = 0
  for (const byte of bytes) value = (value << 8) | byte
  return value
}

function decodeUtf16Be(bytes: Uint8Array): string {
  if (bytes.length === 1) return String.fromCharCode(bytes[0])
  let out = ""
  for (let i = 0; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1])
  }
  return out
}

function parseCMap(bytes: Uint8Array): CMap {
  const reader = new PdfReader(bytes, 0)
  const map = new Map<number, string>()
  let byteLength: 1 | 2 = 1

  while (reader.pos < bytes.length) {
    const tok = reader.readToken()
    if (!tok) {
      reader.pos++
      continue
    }
    if (tok === "begincodespacerange") {
      while (reader.pos < bytes.length) {
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        const low = reader.readHexString()
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        reader.readHexString()
        if (low.bytes.length >= 2) byteLength = 2
      }
    } else if (tok === "beginbfchar") {
      while (reader.pos < bytes.length) {
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        const src = reader.readHexString()
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        const dst = reader.readHexString()
        if (src.bytes.length >= 2) byteLength = 2
        map.set(hexBytesToNumber(src.bytes), decodeUtf16Be(dst.bytes))
      }
    } else if (tok === "beginbfrange") {
      while (reader.pos < bytes.length) {
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        const start = reader.readHexString()
        reader.skipWsAndComments()
        if (bytes[reader.pos] !== 0x3c) break
        const end = reader.readHexString()
        if (start.bytes.length >= 2) byteLength = 2
        const lo = hexBytesToNumber(start.bytes)
        const hi = hexBytesToNumber(end.bytes)
        reader.skipWsAndComments()
        if (bytes[reader.pos] === 0x5b) {
          const arr = reader.readArray()
          for (let code = lo; code <= hi && code - lo < arr.length; code++) {
            const item = arr[code - lo]
            if (item && typeof item === "object" && !Array.isArray(item) && item.kind === "str") {
              map.set(code, decodeUtf16Be(item.bytes))
            }
          }
        } else if (bytes[reader.pos] === 0x3c) {
          const target = reader.readHexString()
          let base = hexBytesToNumber(target.bytes)
          const singleCodeUnit = target.bytes.length <= 2
          for (let code = lo; code <= hi; code++) {
            if (singleCodeUnit) {
              map.set(code, String.fromCharCode(base++))
            } else {
              const copy = new Uint8Array(target.bytes)
              const last = copy.length - 1
              const delta = code - lo
              copy[last] = (copy[last] + delta) & 0xff
              map.set(code, decodeUtf16Be(copy))
            }
          }
        } else {
          break
        }
      }
    }
  }
  return { byteLength, map }
}

function decodeTextBytes(bytes: Uint8Array, cmap: CMap | null | undefined): string {
  if (cmap && cmap.map.size > 0) {
    let out = ""
    const step = cmap.byteLength
    for (let i = 0; i < bytes.length; i += step) {
      const code = step === 2 && i + 1 < bytes.length ? (bytes[i] << 8) | bytes[i + 1] : bytes[i]
      const mapped = cmap.map.get(code)
      if (mapped !== undefined) out += mapped
      else if (step === 1) out += WIN_ANSI_HIGH[code] ?? String.fromCharCode(code)
    }
    return out
  }
  let out = ""
  for (const byte of bytes) {
    out += WIN_ANSI_HIGH[byte] ?? String.fromCharCode(byte)
  }
  return out
}

function collectPages(
  objects: Map<number, PdfValue>,
  nodeVal: PdfValue | undefined,
  inheritedResources: Map<string, PdfValue> | undefined,
  pages: Array<{ page: Map<string, PdfValue>; resources: Map<string, PdfValue> | undefined }>,
  visited: Set<Map<string, PdfValue>>,
) {
  const dict = asDict(resolve(objects, nodeVal))
  if (!dict || visited.has(dict)) return
  visited.add(dict)
  const resources = asDict(resolve(objects, dict.get("Resources"))) ?? inheritedResources
  const type = asName(dict.get("Type"))
  if (type === "Page") {
    pages.push({ page: dict, resources })
    return
  }
  const kids = resolve(objects, dict.get("Kids"))
  if (Array.isArray(kids)) {
    for (const kid of kids) collectPages(objects, kid, resources, pages, visited)
  }
}

function pageFontMap(
  objects: Map<number, PdfValue>,
  resources: Map<string, PdfValue> | undefined,
  cmapCache: Map<number, CMap | null>,
): FontMap {
  const fonts: FontMap = new Map()
  const fontDict = asDict(resolve(objects, resources?.get("Font")))
  if (!fontDict) return fonts
  for (const [fontName, refOrDict] of fontDict) {
    const fontObj = asDict(resolve(objects, refOrDict))
    if (!fontObj) continue
    const toUnicodeVal = fontObj.get("ToUnicode")
    const toUnicodeRef = asRef(toUnicodeVal)
    if (toUnicodeRef && cmapCache.has(toUnicodeRef.num)) {
      fonts.set(fontName, cmapCache.get(toUnicodeRef.num) ?? null)
      continue
    }
    const stream = asStream(resolve(objects, toUnicodeVal))
    const decoded = stream && decodeStream(stream)
    const cmap = decoded ? parseCMap(decoded) : null
    if (toUnicodeRef) cmapCache.set(toUnicodeRef.num, cmap)
    fonts.set(fontName, cmap)
  }
  return fonts
}

function pageContentBytes(
  objects: Map<number, PdfValue>,
  page: Map<string, PdfValue>,
): Uint8Array[] {
  const contents = resolve(objects, page.get("Contents"))
  const list = Array.isArray(contents) ? contents : contents ? [contents] : []
  const chunks: Uint8Array[] = []
  for (const entry of list) {
    const stream = asStream(resolve(objects, entry))
    if (!stream) continue
    const decoded = decodeStream(stream)
    if (!decoded) throw new Error("Rules PDF page content stream cannot be decoded")
    chunks.push(decoded)
  }
  return chunks
}

type TextSpan = { x: number; y: number; size: number; text: string }

function extractPageText(streams: readonly Uint8Array[], fonts: FontMap): string {
  const spans: TextSpan[] = []
  let inText = false
  let currentFont: CMap | null = null
  let fontSize = 10
  let tx = 0
  let ty = 0
  let leading = 0
  const markedStack: boolean[] = []
  let artifactDepth = 0

  for (const data of streams) {
    const reader = new PdfReader(data, 0)
    const operands: PdfValue[] = []

    while (reader.pos < data.length) {
      reader.skipWsAndComments()
      if (reader.pos >= data.length) break
      const b = data[reader.pos]
      if (b === 0x2f || b === 0x28 || b === 0x5b || b === 0x3c) {
        const val = reader.readValue()
        if (val !== undefined) operands.push(val)
        continue
      }
      const token = reader.readToken()
      if (!token) {
        reader.pos++
        continue
      }
      const num = Number(token)
      if (!Number.isNaN(num)) {
        operands.push(num)
        continue
      }
      if (token === "true" || token === "false" || token === "null") {
        operands.push(token === "true" ? true : token === "false" ? false : null)
        continue
      }

      switch (token) {
        case "BMC":
        case "BDC": {
          const tag = asName(operands[0])
          const isArtifact = tag === "Artifact"
          markedStack.push(isArtifact)
          if (isArtifact) artifactDepth++
          break
        }
        case "EMC": {
          const wasArtifact = markedStack.pop()
          if (wasArtifact && artifactDepth > 0) artifactDepth--
          break
        }
        case "BT":
          inText = true
          tx = 0
          ty = 0
          break
        case "ET":
          inText = false
          break
        case "Tf": {
          const name = asName(operands[operands.length - 2])
          const size = asNumber(operands[operands.length - 1])
          if (name !== undefined) currentFont = fonts.get(name) ?? null
          if (size !== undefined && size > 0) fontSize = size
          break
        }
        case "TL": {
          const val = asNumber(operands[operands.length - 1])
          if (val !== undefined) leading = val
          break
        }
        case "Tm": {
          const e = asNumber(operands[operands.length - 2])
          const f = asNumber(operands[operands.length - 1])
          if (e !== undefined && f !== undefined) {
            tx = e
            ty = f
          }
          break
        }
        case "Td": {
          const dx = asNumber(operands[operands.length - 2])
          const dy = asNumber(operands[operands.length - 1])
          if (dx !== undefined && dy !== undefined) {
            tx += dx
            ty += dy
          }
          break
        }
        case "TD": {
          const dx = asNumber(operands[operands.length - 2])
          const dy = asNumber(operands[operands.length - 1])
          if (dx !== undefined && dy !== undefined) {
            leading = -dy
            tx += dx
            ty += dy
          }
          break
        }
        case "T*":
          ty -= leading
          break
        case "Tj":
        case "'":
        case '"': {
          if (token === "'" || token === '"') ty -= leading
          if (!inText || artifactDepth > 0) break
          const arg = operands[operands.length - 1]
          if (arg && typeof arg === "object" && !Array.isArray(arg) && arg.kind === "str") {
            const text = decodeTextBytes(arg.bytes, currentFont)
            if (text) spans.push({ x: tx, y: ty, size: fontSize, text })
          }
          break
        }
        case "TJ": {
          if (!inText || artifactDepth > 0) break
          const arg = operands[operands.length - 1]
          if (!Array.isArray(arg)) break
          let text = ""
          for (const item of arg) {
            if (typeof item === "number") {
              // why: negative TJ kerning shifts right; large negative values encode word spaces in Bandai PDFs.
              if (item <= -180 && text && !text.endsWith(" ")) text += " "
            } else if (
              item &&
              typeof item === "object" &&
              !Array.isArray(item) &&
              item.kind === "str"
            ) {
              text += decodeTextBytes(item.bytes, currentFont)
            }
          }
          if (text) spans.push({ x: tx, y: ty, size: fontSize, text })
          break
        }
      }
      operands.length = 0
    }
  }

  if (spans.length === 0) return ""
  const lines: string[] = []
  let currentLine = ""
  let lastY: number | undefined
  let lineSize = 0

  for (const span of spans) {
    const lineTolerance = Math.max(2, Math.min(lineSize, span.size) * 0.35)
    const newLine = lastY !== undefined && Math.abs(span.y - lastY) > lineTolerance
    if (newLine) {
      const trimmed = currentLine.trim()
      if (trimmed) lines.push(trimmed)
      currentLine = span.text
      lineSize = span.size
    } else {
      currentLine += span.text
      lineSize = lastY === undefined ? span.size : Math.min(lineSize, span.size)
    }
    lastY = span.y
  }
  const trailing = currentLine.trim()
  if (trailing) lines.push(trailing)
  return lines.join("\n")
}

export function* extractPdfTextSliced(pdf: Uint8Array): Sliced<string> {
  if (pdf.length < 8 || bytesToLatin1(pdf, 0, 5) !== "%PDF-") {
    throw new Error("Input is not a PDF document")
  }
  const objects = indexTopLevelObjects(pdf)
  yield
  unpackObjectStreams(objects)
  yield

  let pagesRoot: PdfValue | undefined
  for (const val of objects.values()) {
    const dict = asDict(val)
    if (dict && asName(dict.get("Type")) === "Catalog") {
      pagesRoot = dict.get("Pages")
      break
    }
  }
  if (!pagesRoot) {
    for (const val of objects.values()) {
      const dict = asDict(val)
      if (dict && asName(dict.get("Type")) === "Pages" && !dict.has("Parent")) {
        pagesRoot = val
        break
      }
    }
  }
  if (!pagesRoot) return ""

  const pages: Array<{
    page: Map<string, PdfValue>
    resources: Map<string, PdfValue> | undefined
  }> = []
  collectPages(objects, pagesRoot, undefined, pages, new Set())

  const cmapCache = new Map<number, CMap | null>()
  const pageTexts: string[] = []
  for (const { page, resources } of pages) {
    yield
    const fonts = pageFontMap(objects, resources, cmapCache)
    const streams = pageContentBytes(objects, page)
    const text = extractPageText(streams, fonts)
    if (text) pageTexts.push(text)
  }
  return pageTexts.join("\n")
}

export function extractPdfText(pdf: Uint8Array): string {
  return finish(extractPdfTextSliced(pdf))
}
