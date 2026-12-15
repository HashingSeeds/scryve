import Foundation

struct OcrBand {
  var top: CGFloat
  var bottom: CGFloat
}

let defaultCardAspect: CGFloat = 63.0 / 88.0
let defaultOcrBands = [
  OcrBand(top: 0, bottom: 0.24),
  OcrBand(top: 0.80, bottom: 1),
]

func parseOcrBands(_ raw: [[String: Double]]?) -> [OcrBand]? {
  guard let raw, !raw.isEmpty, raw.count <= 4 else { return nil }
  var bands: [OcrBand] = []
  bands.reserveCapacity(raw.count)
  for item in raw {
    guard
      let top = item["top"],
      let bottom = item["bottom"],
      top.isFinite,
      bottom.isFinite,
      top >= 0,
      bottom <= 1,
      bottom - top >= 0.02
    else { return nil }
    bands.append(OcrBand(top: CGFloat(top), bottom: CGFloat(bottom)))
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
    CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
  let points = [
    lerp(topLeft, bottomLeft, band.top),
    lerp(topRight, bottomRight, band.top),
    lerp(topLeft, bottomLeft, band.bottom),
    lerp(topRight, bottomRight, band.bottom),
  ]
  let minX = points.map(\.x).min() ?? 0
  let maxX = points.map(\.x).max() ?? 1
  let minY = points.map(\.y).min() ?? 0
  let maxY = points.map(\.y).max() ?? 1
  return CGRect(
    x: minX - margin,
    y: minY - margin,
    width: (maxX - minX) + margin * 2,
    height: (maxY - minY) + margin * 2
  ).intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
}

func parseArtBand(_ raw: [String: Double]?) -> OcrBand? {
  guard let raw else { return nil }
  return parseOcrBands([raw])?.first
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
