import CoreGraphics
import Foundation

let sameCardArtColumns = 16
let sameCardArtRows = 12
// why: same as CardSameCard.kt. Same-card pairs in clear stills scored at least 0.68 and different cards at most 0.66 on the art thumbnail.
let sameCardArtSameThreshold = 0.82
let sameCardArtDifferentThreshold = 0.30
let sameCardPictureSameThreshold = 0.50

struct SameCardReference {
  let picture: [Int8]
  let art: [UInt8]
}

func parseSameCardReference(_ raw: [String: Any]?) -> SameCardReference? {
  guard
    let raw,
    let pictureHex = raw["picture"] as? String,
    let artHex = raw["art"] as? String,
    let picture = pictureBytes(pictureHex),
    let art = sameCardBytes(artHex)
  else { return nil }
  return SameCardReference(picture: picture, art: art)
}

private func sameCardBytes(_ hex: String) -> [UInt8]? {
  let digits = Array(hex.utf8)
  guard digits.count == sameCardArtColumns * sameCardArtRows * 3 * 2 else { return nil }
  var out = [UInt8]()
  out.reserveCapacity(digits.count / 2)
  for index in stride(from: 0, to: digits.count, by: 2) {
    guard
      let byte = UInt8(String(decoding: digits[index...index + 1], as: UTF8.self), radix: 16)
    else { return nil }
    out.append(byte)
  }
  return out
}

private func sameCardLerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
  CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
}

private func sameCardRgbGrid(
  columns: Int,
  rows: Int,
  left: CGFloat,
  right: CGFloat,
  top: CGFloat,
  bottom: CGFloat,
  subsamples: Int,
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [UInt8] {
  let steps = max(1, subsamples)
  let samples = Double(steps * steps)
  var out = [UInt8]()
  out.reserveCapacity(columns * rows * 3)
  for row in 0..<rows {
    for col in 0..<columns {
      var red = 0.0
      var green = 0.0
      var blue = 0.0
      for j in 0..<steps {
        let v = top + (bottom - top)
          * (CGFloat(row) + (CGFloat(j) + 0.5) / CGFloat(steps)) / CGFloat(rows)
        for i in 0..<steps {
          let u = left + (right - left)
            * (CGFloat(col) + (CGFloat(i) + 0.5) / CGFloat(steps)) / CGFloat(columns)
          let point = sameCardLerp(
            sameCardLerp(topLeft, topRight, u),
            sameCardLerp(bottomLeft, bottomRight, u),
            v
          )
          let pixel = pixelAt(point.x, point.y)
          let y = Double(pixel.y)
          let cb = Double(pixel.cb) - 128
          let cr = Double(pixel.cr) - 128
          red += max(0, min(255, y + 1.402 * cr))
          green += max(0, min(255, y - 0.344136 * cb - 0.714136 * cr))
          blue += max(0, min(255, y + 1.772 * cb))
        }
      }
      out.append(UInt8(max(0, min(255, Int((red / samples).rounded())))))
      out.append(UInt8(max(0, min(255, Int((green / samples).rounded())))))
      out.append(UInt8(max(0, min(255, Int((blue / samples).rounded())))))
    }
  }
  return out
}

/// 16x12 color thumbnail of the card's art box, in the same card-relative place as the recorded tests.
func sameCardArtThumbnail(
  _ card: CardQuad,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [UInt8] {
  sameCardRgbGrid(
    columns: sameCardArtColumns,
    rows: sameCardArtRows,
    left: 25.0 / 320.0,
    right: 295.0 / 320.0,
    top: 50.0 / 448.0,
    bottom: 245.0 / 448.0,
    subsamples: 3,
    topLeft: card.topLeft,
    topRight: card.topRight,
    bottomLeft: card.bottomLeft,
    bottomRight: card.bottomRight,
    pixelAt: pixelAt
  )
}

/// Color grid for watching foil shine on a settled card, over the whole card.
func sameCardColors(
  _ card: CardQuad,
  columns: Int,
  rows: Int,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [UInt8] {
  sameCardRgbGrid(
    columns: columns,
    rows: rows,
    left: 0,
    right: 1,
    top: 0,
    bottom: 1,
    subsamples: 2,
    topLeft: card.topLeft,
    topRight: card.topRight,
    bottomLeft: card.bottomLeft,
    bottomRight: card.bottomRight,
    pixelAt: pixelAt
  )
}

/// Cosine similarity of the two art thumbnails after removing each channel's mean.
func artSimilarity(_ a: [UInt8], _ b: [UInt8]) -> Double? {
  guard a.count == b.count, a.count > 0, a.count % 3 == 0 else { return nil }
  let cells = a.count / 3
  var meansA = [0.0, 0.0, 0.0]
  var meansB = [0.0, 0.0, 0.0]
  for cell in 0..<cells {
    for channel in 0..<3 {
      meansA[channel] += Double(a[cell * 3 + channel])
      meansB[channel] += Double(b[cell * 3 + channel])
    }
  }
  for channel in 0..<3 {
    meansA[channel] /= Double(cells)
    meansB[channel] /= Double(cells)
  }
  var dot = 0.0
  var normA = 0.0
  var normB = 0.0
  for cell in 0..<cells {
    for channel in 0..<3 {
      let x = Double(a[cell * 3 + channel]) - meansA[channel]
      let y = Double(b[cell * 3 + channel]) - meansB[channel]
      dot += x * y
      normA += x * x
      normB += y * y
    }
  }
  let scale = sqrt(normA * normB)
  return scale > 0 ? dot / scale : 0
}

func sameCardPictureSimilarity(_ a: [Int8], _ b: [Int8]) -> Double? {
  guard a.count == b.count, a.count > 0 else { return nil }
  var dot = 0.0
  var normA = 0.0
  var normB = 0.0
  for index in 0..<a.count {
    let x = Double(a[index])
    let y = Double(b[index])
    dot += x * y
    normA += x * x
    normB += y * y
  }
  let scale = sqrt(normA * normB)
  return scale > 0 ? dot / scale : 0
}
