import CoreGraphics
import Foundation

let maxScanBands = 16
let faceSignatureCols = 24
let faceSignatureRows = 32

enum OcrLevel {
  case fast
  case accurate
}

struct OcrBand {
  let top: CGFloat
  let bottom: CGFloat
  let level: OcrLevel?
  let fallback: Bool?
  let languages: [String]?

  init(
    top: CGFloat,
    bottom: CGFloat,
    level: OcrLevel? = nil,
    fallback: Bool? = nil,
    languages: [String]? = nil
  ) {
    self.top = top
    self.bottom = bottom
    self.level = level
    self.fallback = fallback
    self.languages = languages
  }
}

let defaultCardAspect: CGFloat = 63.0 / 88.0
let defaultOcrBands = [
  OcrBand(top: 0, bottom: 0.24),
  OcrBand(top: 0.80, bottom: 1),
]

private func bandNumber(_ value: Any?) -> Double? {
  if let value = value as? Double { return value }
  if let value = value as? NSNumber { return value.doubleValue }
  return nil
}

private func bandBool(_ value: Any?) -> Bool? {
  if let value = value as? Bool { return value }
  if let value = value as? NSNumber { return value.boolValue }
  return nil
}

private func bandLanguages(_ value: Any?) -> [String]? {
  guard let raw = value as? [Any] else { return nil }
  let cleaned = raw.prefix(4).compactMap { item -> String? in
    guard let text = item as? String else { return nil }
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? nil : trimmed
  }
  return cleaned.isEmpty ? nil : cleaned
}

func parseOcrBands(_ raw: [[String: Any]]?) -> [OcrBand]? {
  guard let raw, !raw.isEmpty else { return nil }
  var bands: [OcrBand] = []
  bands.reserveCapacity(min(raw.count, maxScanBands))
  for item in raw.prefix(maxScanBands) {
    guard
      let top = bandNumber(item["top"]),
      let bottom = bandNumber(item["bottom"]),
      top.isFinite,
      bottom.isFinite,
      top >= 0,
      bottom <= 1,
      bottom - top >= 0.02
    else { return nil }
    let level: OcrLevel?
    switch item["level"] as? String {
    case "fast": level = .fast
    case "accurate": level = .accurate
    default: level = nil
    }
    bands.append(
      OcrBand(
        top: CGFloat(top),
        bottom: CGFloat(bottom),
        level: level,
        fallback: bandBool(item["fallback"]),
        languages: bandLanguages(item["languages"])
      )
    )
  }
  return bands
}

func ocrBandRegion(
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  band: OcrBand,
  margin: CGFloat
) -> CGRect {
  func lerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
    let x = a.x + (b.x - a.x) * t
    let y = a.y + (b.y - a.y) * t
    return CGPoint(x: x, y: y)
  }
  let topEdgeLeft = lerp(topLeft, bottomLeft, band.top)
  let topEdgeRight = lerp(topRight, bottomRight, band.top)
  let bottomEdgeLeft = lerp(topLeft, bottomLeft, band.bottom)
  let bottomEdgeRight = lerp(topRight, bottomRight, band.bottom)
  let minX = min(min(topEdgeLeft.x, topEdgeRight.x), min(bottomEdgeLeft.x, bottomEdgeRight.x))
  let maxX = max(max(topEdgeLeft.x, topEdgeRight.x), max(bottomEdgeLeft.x, bottomEdgeRight.x))
  let minY = min(min(topEdgeLeft.y, topEdgeRight.y), min(bottomEdgeLeft.y, bottomEdgeRight.y))
  let maxY = max(max(topEdgeLeft.y, topEdgeRight.y), max(bottomEdgeLeft.y, bottomEdgeRight.y))
  let originX = minX - margin
  let originY = minY - margin
  let width = (maxX - minX) + (margin * 2)
  let height = (maxY - minY) + (margin * 2)
  let raw = CGRect(x: originX, y: originY, width: width, height: height)
  let unit = CGRect(x: 0, y: 0, width: 1, height: 1)
  return raw.intersection(unit)
}

func parseArtBand(_ raw: [String: Double]?) -> OcrBand? {
  guard let raw else { return nil }
  return parseOcrBands([raw.mapValues { $0 as Any }])?.first
}

/// Row-major luma bytes of the full detected card quad (TL -> TR across, TL -> BL down).
func faceSignature(
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  lumaAt: (CGFloat, CGFloat) -> Int
) -> String {
  func lerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
    CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
  let digits = Array("0123456789abcdef".utf8)
  var out = [UInt8]()
  out.reserveCapacity(faceSignatureCols * faceSignatureRows * 2)
  for row in 0..<faceSignatureRows {
    let v = (CGFloat(row) + 0.5) / CGFloat(faceSignatureRows)
    for col in 0..<faceSignatureCols {
      let u = (CGFloat(col) + 0.5) / CGFloat(faceSignatureCols)
      let top = lerp(topLeft, topRight, u)
      let bottom = lerp(bottomLeft, bottomRight, u)
      let point = lerp(top, bottom, v)
      let value = UInt8(max(0, min(255, lumaAt(point.x, point.y))))
      out.append(digits[Int(value >> 4)])
      out.append(digits[Int(value & 15)])
    }
  }
  return String(decoding: out, as: UTF8.self)
}

/// Face-signature event fields, or nil when disabled so neither hashing nor serialization runs.
func faceSignaturePayload(enabled: Bool, compute: () -> String?) -> [String: Any]? {
  guard enabled, let signature = compute() else { return nil }
  return [
    "signature": signature,
    "signatureCols": faceSignatureCols,
    "signatureRows": faceSignatureRows,
  ]
}

/// 64-bit difference hash. Bit 0 is the high bit. Same order as `src/features/decks/artHash.ts`.
func differenceHash(_ cells: [Int]) -> String {
  guard cells.count == 72 else { return "0000000000000000" }
  var bits: UInt64 = 0
  var index = 0
  for row in 0..<8 {
    let start = row * 9
    for col in 0..<8 {
      if cells[start + col] > cells[start + col + 1] {
        bits |= UInt64(1) << (63 - index)
      }
      index += 1
    }
  }
  return String(format: "%016llx", bits)
}

func artHash(
  band: OcrBand,
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  lumaAt: (CGFloat, CGFloat) -> Int
) -> String {
  func lerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
    CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
  var cells = [Int](repeating: 0, count: 72)
  let samples = 4
  for row in 0..<8 {
    for col in 0..<9 {
      var sum = 0
      for j in 0..<samples {
        for i in 0..<samples {
          let u = (CGFloat(col) + (CGFloat(i) + 0.5) / CGFloat(samples)) / 9
          let vInBand = (CGFloat(row) + (CGFloat(j) + 0.5) / CGFloat(samples)) / 8
          let v = band.top + (band.bottom - band.top) * vInBand
          let top = lerp(topLeft, topRight, u)
          let bottom = lerp(bottomLeft, bottomRight, u)
          let point = lerp(top, bottom, v)
          sum += lumaAt(point.x, point.y)
        }
      }
      cells[row * 9 + col] = (sum + samples * samples / 2) / (samples * samples)
    }
  }
  return differenceHash(cells)
}
