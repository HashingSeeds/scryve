import CoreGraphics
import Foundation

/// A card-relative grid: `cols` x `rows` cells over u `left..right`, v `top..bottom` (v from the card top).
struct EnergyGrid {
  let left: CGFloat
  let right: CGFloat
  let top: CGFloat
  let bottom: CGFloat
  let cols: Int
  let rows: Int
  let subsamples: Int
}

let energyCenterGrid = EnergyGrid(left: 0.22, right: 0.78, top: 0.28, bottom: 0.72, cols: 20, rows: 20, subsamples: 5)
let energyBodyGrid = EnergyGrid(left: 0.14, right: 0.86, top: 0.20, bottom: 0.82, cols: 12, rows: 16, subsamples: 3)
let energyLowerGrid = EnergyGrid(left: 0.14, right: 0.86, top: 0.68, bottom: 0.86, cols: 64, rows: 16, subsamples: 3)

/// Full-range BT.601 Y, Cb, Cr of one source pixel.
typealias EnergyPixel = (y: Int, cb: Int, cr: Int)

/// Box-averaged cells of one grid, `channels` bytes per cell (1 = luma, 3 = Y Cb Cr), as hex.
func energyGridHex(
  _ grid: EnergyGrid,
  channels: Int,
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> String {
  func lerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
    CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
  }
  let digits = Array("0123456789abcdef".utf8)
  let steps = grid.subsamples
  let samples = steps * steps
  var out = [UInt8]()
  out.reserveCapacity(grid.cols * grid.rows * channels * 2)
  for row in 0..<grid.rows {
    for col in 0..<grid.cols {
      var sum = (0, 0, 0)
      for j in 0..<steps {
        let v = grid.top + (grid.bottom - grid.top)
          * (CGFloat(row) + (CGFloat(j) + 0.5) / CGFloat(steps)) / CGFloat(grid.rows)
        for i in 0..<steps {
          let u = grid.left + (grid.right - grid.left)
            * (CGFloat(col) + (CGFloat(i) + 0.5) / CGFloat(steps)) / CGFloat(grid.cols)
          let point = lerp(lerp(topLeft, topRight, u), lerp(bottomLeft, bottomRight, u), v)
          let pixel = pixelAt(point.x, point.y)
          sum.0 += pixel.y
          sum.1 += pixel.cb
          sum.2 += pixel.cr
        }
      }
      let values = [sum.0, sum.1, sum.2].prefix(channels)
      for total in values {
        let value = UInt8(max(0, min(255, (total + samples / 2) / samples)))
        out.append(digits[Int(value >> 4)])
        out.append(digits[Int(value & 15)])
      }
    }
  }
  return String(decoding: out, as: UTF8.self)
}

/// Samples the regions src/features/decks/energySymbol.ts reads to name a Basic Energy's type.
func energySample(
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [String: String] {
  func grid(_ grid: EnergyGrid, channels: Int) -> String {
    energyGridHex(
      grid,
      channels: channels,
      topLeft: topLeft,
      topRight: topRight,
      bottomLeft: bottomLeft,
      bottomRight: bottomRight,
      pixelAt: pixelAt
    )
  }
  return [
    "center": grid(energyCenterGrid, channels: 1),
    "body": grid(energyBodyGrid, channels: 3),
    "lower": grid(energyLowerGrid, channels: 1),
  ]
}
