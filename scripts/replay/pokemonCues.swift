import CoreGraphics
import CoreImage
import CryptoKit
import Foundation
import ImageIO

// Opt-in offline sampler for the Pokémon visual-cue diagnostic. Reads replay records
// (cardCorners in the replay working image) and samples two inset, card-relative regions:
// red ink in the printed upper right and a central emblem-sized box. It only reports
// measurements; scripts/replay/pokemonCues.ts decides when to abstain.

struct CuePoint: Decodable {
  let x: Double
  let y: Double
}

struct CueLine: Decodable {
  let text: String
  let angle: Double
  let confidence: Double
}

struct CueRecord: Decodable {
  let profile: String?
  let image: String
  let width: Double
  let height: Double
  let orientation: String
  let cardCorners: [CuePoint]?
  let sourceCorners: [CuePoint]?
  let lines: [CueLine]?
  let bottomLines: [CueLine]?
}

struct CueTextOrientation: Encodable {
  let confidentLines: Int
  let meanAngleDegrees: Double?
  let rotation: String
}

struct CueUpperRight: Encodable {
  let u: [Double]
  let v: [Double]
  let redInkShare: Double
  let redInkComponents: Int
  let redInkLargestComponentShare: Double
  let redInkLargestComponentSamples: Int
  let redInkLargestComponentSourcePixels: Int
  let washedShare: Double
  let lumaContrast: Double
}

struct CueCenter: Encodable {
  let u: [Double]
  let v: [Double]
  let saturatedShare: Double
  let meanHueDegrees: Double?
  let hueConcentration: Double
  let darkShare: Double
  let edgeShare: Double
  let washedShare: Double
  let lumaContrast: Double
}

struct RawPokemonCues: Encodable {
  let image: String
  let profile: String?
  let width: Double
  let height: Double
  let orientation: String
  let outlined: Bool
  let cardWidthPx: Double?
  let cardHeightPx: Double?
  let text: CueTextOrientation
  let upperRight: CueUpperRight?
  let center: CueCenter?
  let error: String?
}

// Card-relative regions in printed card coordinates (u from the start of the card, v from the top).
let cueUpperRightU = [0.60, 0.86]
let cueUpperRightV = [0.04, 0.13]
let cueCenterU = [0.28, 0.72]
let cueCenterV = [0.40, 0.72]
let cueUpperRightCols = 96
let cueUpperRightRows = 36
let cueCenterCols = 84
let cueCenterRows = 84
// why: matches the live card-text confidence floor, so low-confidence upside-down garbage does not pick rotation.
let cueConfidenceFloor = 0.75
// why: conflicting text directions must not leave floating-point residue to pick a card rotation.
let cueMinRotationAgreement = 0.5
let cueRedHueWindow = 20.0
let cueRedMinSaturation = 0.5
let cueRedMinValue = 0.3
let cueWashedMinValue = 0.92
let cueWashedMaxSaturation = 0.15
let cueSaturatedMinSaturation = 0.4
let cueSaturatedMinValue = 0.25
let cueDarkLuma = 70.0
let cueEdgeLuma = 60.0

func sha256Hex(_ data: Data) -> String {
  SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func loadCueImage(_ url: URL) -> (CGImage, Data)? {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
        let data = try? Data(contentsOf: url)
  else { return nil }
  return (image, data)
}

// Mirrors scripts/replay/main.swift: the replay's corners belong to the oriented working image.
func cueWorkingImage(_ image: CGImage, orientation: String) -> CGImage? {
  if orientation == "up" || orientation == "crop" { return image }
  let value: CGImagePropertyOrientation
  switch orientation {
  case "down": value = .down
  case "right": value = .right
  case "left": value = .left
  default: return nil
  }
  let oriented = CIImage(cgImage: image).oriented(value)
  return CIContext().createCGImage(oriented, from: oriented.extent)
}

func cueRGBBytes(_ image: CGImage) -> (bytes: [UInt8], width: Int, height: Int)? {
  let width = image.width
  let height = image.height
  var bytes = [UInt8](repeating: 0, count: width * height * 4)
  let ok = bytes.withUnsafeMutableBytes { raw -> Bool in
    guard let context = CGContext(
      data: raw.baseAddress,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: width * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return false }
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return true
  }
  return ok ? (bytes, width, height) : nil
}

// corners follow replay order: topLeft, topRight, bottomRight, bottomLeft in working-image pixels.
// Maps the card's printed unit square through a projective transform so angled photos stay aligned.
struct CueHomography {
  let a: Double
  let b: Double
  let c: Double
  let d: Double
  let e: Double
  let f: Double
  let g: Double
  let h: Double

  init?(_ corners: [CuePoint]) {
    let x0 = corners[0].x
    let y0 = corners[0].y
    let x1 = corners[1].x
    let y1 = corners[1].y
    let x2 = corners[2].x
    let y2 = corners[2].y
    let x3 = corners[3].x
    let y3 = corners[3].y
    let dx1 = x1 - x2
    let dx2 = x3 - x2
    let dx3 = x0 - x1 + x2 - x3
    let dy1 = y1 - y2
    let dy2 = y3 - y2
    let dy3 = y0 - y1 + y2 - y3
    let denom = dx1 * dy2 - dx2 * dy1
    guard abs(denom) > 1e-9 else { return nil }
    let g = (dx3 * dy2 - dx2 * dy3) / denom
    let h = (dx1 * dy3 - dx3 * dy1) / denom
    self.g = g
    self.h = h
    a = x1 - x0 + g * x1
    b = x3 - x0 + h * x3
    c = x0
    d = y1 - y0 + g * y1
    e = y3 - y0 + h * y3
    f = y0
  }

  func point(_ u: Double, _ v: Double, upsideDown: Bool) -> (x: Double, y: Double) {
    let pu = upsideDown ? 1 - u : u
    let pv = upsideDown ? 1 - v : v
    let den = g * pu + h * pv + 1
    return ((a * pu + b * pv + c) / den, (d * pu + e * pv + f) / den)
  }
}

func cueBilinear(
  _ rgb: (bytes: [UInt8], width: Int, height: Int),
  _ x: Double,
  _ y: Double
) -> (r: Double, g: Double, b: Double) {
  let width = rgb.width
  let height = rgb.height
  let cx = max(0, min(Double(width - 1), x))
  let cy = max(0, min(Double(height - 1), y))
  let x0 = Int(cx)
  let y0 = Int(cy)
  let x1 = min(width - 1, x0 + 1)
  let y1 = min(height - 1, y0 + 1)
  let fx = cx - Double(x0)
  let fy = cy - Double(y0)
  func pixel(_ px: Int, _ py: Int) -> (r: Double, g: Double, b: Double) {
    let i = (py * width + px) * 4
    return (Double(rgb.bytes[i]), Double(rgb.bytes[i + 1]), Double(rgb.bytes[i + 2]))
  }
  let a = pixel(x0, y0)
  let b = pixel(x1, y0)
  let c = pixel(x0, y1)
  let d = pixel(x1, y1)
  let top = (a.r + (b.r - a.r) * fx, a.g + (b.g - a.g) * fx, a.b + (b.b - a.b) * fx)
  let bottom = (c.r + (d.r - c.r) * fx, c.g + (d.g - c.g) * fx, c.b + (d.b - c.b) * fx)
  return (
    top.0 + (bottom.0 - top.0) * fy,
    top.1 + (bottom.1 - top.1) * fy,
    top.2 + (bottom.2 - top.2) * fy
  )
}

func cueHSV(_ r: Double, _ g: Double, _ b: Double) -> (hue: Double, saturation: Double, value: Double) {
  let rn = r / 255
  let gn = g / 255
  let bn = b / 255
  let maxValue = max(rn, gn, bn)
  let minValue = min(rn, gn, bn)
  let delta = maxValue - minValue
  var hue = 0.0
  if delta > 0 {
    if maxValue == rn {
      hue = ((gn - bn) / delta).truncatingRemainder(dividingBy: 6)
    } else if maxValue == gn {
      hue = (bn - rn) / delta + 2
    } else {
      hue = (rn - gn) / delta + 4
    }
    hue *= 60
    if hue < 0 { hue += 360 }
  }
  return (hue, maxValue == 0 ? 0 : delta / maxValue, maxValue)
}

func cueLuma(_ r: Double, _ g: Double, _ b: Double) -> Double {
  0.2126 * r + 0.7152 * g + 0.0722 * b
}

func cueRound(_ value: Double) -> Double {
  (value * 10000).rounded() / 10000
}

func cueTextOrientation(_ lines: [CueLine]) -> CueTextOrientation {
  let confident = lines.filter { $0.confidence >= cueConfidenceFloor }
  if confident.isEmpty {
    return CueTextOrientation(confidentLines: 0, meanAngleDegrees: nil, rotation: "unknown")
  }
  var sinSum = 0.0
  var cosSum = 0.0
  var weightSum = 0.0
  for line in confident {
    let radians = line.angle * .pi / 180
    let weight = Double(max(1, line.text.count))
    sinSum += sin(radians) * weight
    cosSum += cos(radians) * weight
    weightSum += weight
  }
  let mean = atan2(sinSum, cosSum) * 180 / .pi
  let cosMean = cosSum / weightSum
  let sinMean = sinSum / weightSum
  let agreement = hypot(cosMean, sinMean)
  let rotation: String
  if agreement < cueMinRotationAgreement {
    rotation = "unknown"
  } else if abs(cosMean) >= abs(sinMean) {
    rotation = cosMean > 0 ? "upright" : "upsideDown"
  } else {
    rotation = "sideways"
  }
  return CueTextOrientation(
    confidentLines: confident.count,
    meanAngleDegrees: cueRound(mean),
    rotation: rotation
  )
}

typealias CueSample = (
  h: Double, s: Double, v: Double, luma: Double, sampleX: Double, sampleY: Double
)

func cueSampleGrid(
  cols: Int,
  rows: Int,
  u: [Double],
  v: [Double],
  homography: CueHomography,
  upsideDown: Bool,
  rgb: (bytes: [UInt8], width: Int, height: Int)
) -> [CueSample] {
  var samples: [CueSample] = []
  samples.reserveCapacity(cols * rows)
  for row in 0..<rows {
    let vv = v[0] + (v[1] - v[0]) * ((Double(row) + 0.5) / Double(rows))
    for col in 0..<cols {
      let uu = u[0] + (u[1] - u[0]) * ((Double(col) + 0.5) / Double(cols))
      let point = homography.point(uu, vv, upsideDown: upsideDown)
      let sampleX = max(0, min(Double(rgb.width - 1), point.x))
      let sampleY = max(0, min(Double(rgb.height - 1), point.y))
      let color = cueBilinear(rgb, sampleX, sampleY)
      let hsv = cueHSV(color.r, color.g, color.b)
      samples.append((
        hsv.hue, hsv.saturation, hsv.value, cueLuma(color.r, color.g, color.b), sampleX, sampleY
      ))
    }
  }
  return samples
}

func cueLumaContrast(_ samples: [CueSample]) -> Double {
  let sorted = samples.map(\.luma).sorted()
  let low = sorted[Int(Double(sorted.count - 1) * 0.05)]
  let high = sorted[Int(Double(sorted.count - 1) * 0.95)]
  return cueRound(max(0, high - low))
}

func cueRedInk(h: Double, s: Double, v: Double) -> Bool {
  let nearRed = h >= 360 - cueRedHueWindow || h <= cueRedHueWindow
  return nearRed && s >= cueRedMinSaturation && v >= cueRedMinValue
}

func cueRedInk(_ hsv: CueSample) -> Bool {
  cueRedInk(h: hsv.h, s: hsv.s, v: hsv.v)
}

func cueSourceRedPixels(
  _ rgb: (bytes: [UInt8], width: Int, height: Int),
  _ sample: CueSample
) -> Set<Int> {
  let cx = max(0, min(Double(rgb.width - 1), sample.sampleX))
  let cy = max(0, min(Double(rgb.height - 1), sample.sampleY))
  let x0 = Int(cx)
  let y0 = Int(cy)
  let x1 = min(rgb.width - 1, x0 + 1)
  let y1 = min(rgb.height - 1, y0 + 1)
  let fx = cx - Double(x0)
  let fy = cy - Double(y0)
  var keys = Set<Int>()
  func consider(_ x: Int, _ y: Int, _ weight: Double) {
    guard weight > 0 else { return }
    let color = cueBilinear(rgb, Double(x), Double(y))
    let hsv = cueHSV(color.r, color.g, color.b)
    if cueRedInk(h: hsv.hue, s: hsv.saturation, v: hsv.value) {
      keys.insert(y * rgb.width + x)
    }
  }
  consider(x0, y0, (1 - fx) * (1 - fy))
  consider(x1, y0, fx * (1 - fy))
  consider(x0, y1, (1 - fx) * fy)
  consider(x1, y1, fx * fy)
  return keys
}

func cueWashed(_ hsv: CueSample) -> Bool {
  hsv.v >= cueWashedMinValue && hsv.s <= cueWashedMaxSaturation
}

func cueUpperRight(
  homography: CueHomography,
  upsideDown: Bool,
  rgb: (bytes: [UInt8], width: Int, height: Int)
) -> CueUpperRight {
  let samples = cueSampleGrid(
    cols: cueUpperRightCols,
    rows: cueUpperRightRows,
    u: cueUpperRightU,
    v: cueUpperRightV,
    homography: homography,
    upsideDown: upsideDown,
    rgb: rgb
  )
  let total = samples.count
  var mask = [Bool](repeating: false, count: total)
  var redCount = 0
  var washedCount = 0
  for (index, sample) in samples.enumerated() {
    if cueRedInk(sample) {
      mask[index] = true
      redCount += 1
    }
    if cueWashed(sample) { washedCount += 1 }
  }
  var seen = [Bool](repeating: false, count: total)
  var components: [(samples: Int, sourcePixels: Int)] = []
  let cols = cueUpperRightCols
  let rows = cueUpperRightRows
  for start in 0..<total where mask[start] && !seen[start] {
    var stack = [start]
    seen[start] = true
    var members: [Int] = []
    while let current = stack.popLast() {
      members.append(current)
      let x = current % cols
      let y = current / cols
      for dy in -1...1 {
        for dx in -1...1 where dx != 0 || dy != 0 {
          let nx = x + dx
          let ny = y + dy
          guard nx >= 0, nx < cols, ny >= 0, ny < rows else { continue }
          let next = ny * cols + nx
          if mask[next] && !seen[next] {
            seen[next] = true
            stack.append(next)
          }
        }
      }
    }
    var sourcePixels = Set<Int>()
    for index in members {
      sourcePixels.formUnion(cueSourceRedPixels(rgb, samples[index]))
    }
    components.append((members.count, sourcePixels.count))
  }
  let largest = components.max { $0.samples < $1.samples }
  let largestSamples = largest?.samples ?? 0
  let largestSourcePixels = largest?.sourcePixels ?? 0
  return CueUpperRight(
    u: cueUpperRightU,
    v: cueUpperRightV,
    redInkShare: cueRound(Double(redCount) / Double(total)),
    redInkComponents: components.count,
    redInkLargestComponentShare: redCount == 0 ? 0 : cueRound(Double(largestSamples) / Double(redCount)),
    redInkLargestComponentSamples: largestSamples,
    redInkLargestComponentSourcePixels: largestSourcePixels,
    washedShare: cueRound(Double(washedCount) / Double(total)),
    lumaContrast: cueLumaContrast(samples)
  )
}

func cueCenter(
  homography: CueHomography,
  upsideDown: Bool,
  rgb: (bytes: [UInt8], width: Int, height: Int)
) -> CueCenter {
  let samples = cueSampleGrid(
    cols: cueCenterCols,
    rows: cueCenterRows,
    u: cueCenterU,
    v: cueCenterV,
    homography: homography,
    upsideDown: upsideDown,
    rgb: rgb
  )
  let total = samples.count
  var saturatedCount = 0
  var darkCount = 0
  var washedCount = 0
  var sinSum = 0.0
  var cosSum = 0.0
  for sample in samples {
    if sample.s >= cueSaturatedMinSaturation && sample.v >= cueSaturatedMinValue {
      saturatedCount += 1
      let radians = sample.h * .pi / 180
      sinSum += sin(radians)
      cosSum += cos(radians)
    }
    if sample.luma < cueDarkLuma { darkCount += 1 }
    if cueWashed(sample) { washedCount += 1 }
  }
  var edgeCount = 0
  let cols = cueCenterCols
  let rows = cueCenterRows
  for y in 1..<(rows - 1) {
    for x in 1..<(cols - 1) {
      let i = y * cols + x
      let gx = abs(samples[i + 1].luma - samples[i - 1].luma)
      let gy = abs(samples[i + cols].luma - samples[i - cols].luma)
      if gx + gy > cueEdgeLuma { edgeCount += 1 }
    }
  }
  let interior = (rows - 2) * (cols - 2)
  let concentration = saturatedCount == 0 ? 0 : hypot(sinSum, cosSum) / Double(saturatedCount)
  let hue = saturatedCount == 0
    ? nil
    : cueRound((atan2(sinSum, cosSum) * 180 / .pi + 360).truncatingRemainder(dividingBy: 360))
  return CueCenter(
    u: cueCenterU,
    v: cueCenterV,
    saturatedShare: cueRound(Double(saturatedCount) / Double(total)),
    meanHueDegrees: hue,
    hueConcentration: cueRound(concentration),
    darkShare: cueRound(Double(darkCount) / Double(total)),
    edgeShare: cueRound(Double(edgeCount) / Double(interior)),
    washedShare: cueRound(Double(washedCount) / Double(total)),
    lumaContrast: cueLumaContrast(samples)
  )
}

func cueDistance(_ a: CuePoint, _ b: CuePoint) -> Double {
  hypot(a.x - b.x, a.y - b.y)
}

func measureCueRecord(_ record: CueRecord, photoURL: URL) -> RawPokemonCues {
  let allLines = (record.lines ?? []) + (record.bottomLines ?? [])
  let text = cueTextOrientation(allLines)
  let empty = RawPokemonCues(
    image: record.image,
    profile: record.profile,
    width: record.width,
    height: record.height,
    orientation: record.orientation,
    outlined: false,
    cardWidthPx: nil,
    cardHeightPx: nil,
    text: text,
    upperRight: nil,
    center: nil,
    error: nil
  )
  // why: rectify records store rectified-frame corners, so the sampler must use the original photo's quad when one is provided.
  let corners = record.sourceCorners ?? record.cardCorners
  guard let corners, corners.count == 4 else { return empty }
  let widthPx = (cueDistance(corners[0], corners[1]) + cueDistance(corners[3], corners[2])) / 2
  let heightPx = (cueDistance(corners[0], corners[3]) + cueDistance(corners[1], corners[2])) / 2
  var sampledWidth = record.width
  var sampledHeight = record.height
  func outlined(
    _ upperRight: CueUpperRight?,
    _ center: CueCenter?,
    error: String? = nil
  ) -> RawPokemonCues {
    RawPokemonCues(
      image: record.image,
      profile: record.profile,
      width: sampledWidth,
      height: sampledHeight,
      orientation: record.orientation,
      outlined: true,
      cardWidthPx: cueRound(widthPx),
      cardHeightPx: cueRound(heightPx),
      text: text,
      upperRight: upperRight,
      center: center,
      error: error
    )
  }
  guard let (image, _) = loadCueImage(photoURL) else { return outlined(nil, nil, error: "photo_unreadable") }
  guard let working = cueWorkingImage(image, orientation: record.orientation) else {
    return outlined(nil, nil, error: "orientation_unreadable")
  }
  if record.sourceCorners != nil {
    sampledWidth = Double(working.width)
    sampledHeight = Double(working.height)
  }
  guard text.rotation == "upright" || text.rotation == "upsideDown" else { return outlined(nil, nil) }
  guard let rgb = cueRGBBytes(working) else { return outlined(nil, nil, error: "bitmap_unreadable") }
  guard let homography = CueHomography(corners) else { return outlined(nil, nil, error: "degenerate_outline") }
  let upsideDown = text.rotation == "upsideDown"
  let upperRight = cueUpperRight(homography: homography, upsideDown: upsideDown, rgb: rgb)
  let center = cueCenter(homography: homography, upsideDown: upsideDown, rgb: rgb)
  return outlined(upperRight, center)
}

func cueMain() {
  var arguments = Array(CommandLine.arguments.dropFirst())
  var replayPath: String?
  var outputPath: String?
  var paths: [String] = []
  while let argument = arguments.first {
    arguments.removeFirst()
    switch argument {
    case "--replay":
      guard let value = arguments.first else {
        fputs("usage: cardphoto-cues --replay <jsonl> --out <jsonl> <dir-or-file...>\n", stderr)
        exit(2)
      }
      replayPath = value
      arguments.removeFirst()
    case "--out":
      guard let value = arguments.first else {
        fputs("usage: cardphoto-cues --replay <jsonl> --out <jsonl> <dir-or-file...>\n", stderr)
        exit(2)
      }
      outputPath = value
      arguments.removeFirst()
    default:
      paths.append(argument)
    }
  }
  guard let replayPath, let outputPath, !paths.isEmpty else {
    fputs("usage: cardphoto-cues --replay <jsonl> --out <jsonl> <dir-or-file...>\n", stderr)
    exit(2)
  }
  var photos: [String: URL] = [:]
  for path in paths {
    let url = URL(fileURLWithPath: path)
    var isDirectory: ObjCBool = false
    if FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue {
      guard let children = try? FileManager.default.contentsOfDirectory(
        at: url,
        includingPropertiesForKeys: nil
      ) else {
        fputs("cannot list \(path)\n", stderr)
        exit(2)
      }
      for child in children where ["jpg", "jpeg", "png"].contains(child.pathExtension.lowercased()) {
        if let data = try? Data(contentsOf: child) { photos[sha256Hex(data)] = child }
      }
    } else if let data = try? Data(contentsOf: url) {
      photos[sha256Hex(data)] = url
    } else {
      fputs("cannot read \(path)\n", stderr)
      exit(2)
    }
  }
  let records: [CueRecord]
  do {
    let raw = try String(contentsOfFile: replayPath, encoding: .utf8)
    records = try raw.split(separator: "\n").map {
      try JSONDecoder().decode(CueRecord.self, from: Data($0.utf8))
    }
  } catch {
    fputs("bad --replay: \(error)\n", stderr)
    exit(2)
  }
  let encoder = JSONEncoder()
  encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
  var lines: [String] = []
  for record in records {
    let measured: RawPokemonCues
    if let photo = photos[record.image] {
      measured = measureCueRecord(record, photoURL: photo)
    } else {
      let text = cueTextOrientation((record.lines ?? []) + (record.bottomLines ?? []))
      measured = RawPokemonCues(
        image: record.image,
        profile: record.profile,
        width: record.width,
        height: record.height,
        orientation: record.orientation,
        outlined: false,
        cardWidthPx: nil,
        cardHeightPx: nil,
        text: text,
        upperRight: nil,
        center: nil,
        error: "photo_not_found"
      )
    }
    guard let encoded = try? encoder.encode(measured),
          let line = String(data: encoded, encoding: .utf8)
    else {
      fputs("cannot encode \(record.image)\n", stderr)
      exit(1)
    }
    lines.append(line)
  }
  do {
    try (lines.joined(separator: "\n") + (lines.isEmpty ? "" : "\n")).write(
      toFile: outputPath,
      atomically: true,
      encoding: .utf8
    )
  } catch {
    fputs("cannot write \(outputPath): \(error)\n", stderr)
    exit(1)
  }
  print("measured \(records.count) records -> \(outputPath)")
}

cueMain()
