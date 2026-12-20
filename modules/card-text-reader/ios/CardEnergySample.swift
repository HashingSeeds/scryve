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

private let energyHexDigits = Array("0123456789abcdef".utf8)

private func energyLerp(_ a: CGPoint, _ b: CGPoint, _ t: CGFloat) -> CGPoint {
  CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
}

private func appendEnergyByte(_ total: Int, samples: Int, to out: inout [UInt8]) {
  let value = UInt8(max(0, min(255, (total + samples / 2) / samples)))
  out.append(energyHexDigits[Int(value >> 4)])
  out.append(energyHexDigits[Int(value & 15)])
}

/// Box-averaged luma cells of one grid as hex (1 byte per cell).
func energyLumaGridHex(
  _ grid: EnergyGrid,
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  lumaAt: (CGFloat, CGFloat) -> Int
) -> String {
  let steps = grid.subsamples
  let samples = steps * steps
  var out = [UInt8]()
  out.reserveCapacity(grid.cols * grid.rows * 2)
  for row in 0..<grid.rows {
    for col in 0..<grid.cols {
      var sumY = 0
      for j in 0..<steps {
        let v = grid.top + (grid.bottom - grid.top)
          * (CGFloat(row) + (CGFloat(j) + 0.5) / CGFloat(steps)) / CGFloat(grid.rows)
        for i in 0..<steps {
          let u = grid.left + (grid.right - grid.left)
            * (CGFloat(col) + (CGFloat(i) + 0.5) / CGFloat(steps)) / CGFloat(grid.cols)
          let point = energyLerp(energyLerp(topLeft, topRight, u), energyLerp(bottomLeft, bottomRight, u), v)
          sumY += lumaAt(point.x, point.y)
        }
      }
      appendEnergyByte(sumY, samples: samples, to: &out)
    }
  }
  return String(decoding: out, as: UTF8.self)
}

/// Box-averaged YCbCr cells of one grid as hex (3 bytes per cell).
func energyColorGridHex(
  _ grid: EnergyGrid,
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> String {
  let steps = grid.subsamples
  let samples = steps * steps
  var out = [UInt8]()
  out.reserveCapacity(grid.cols * grid.rows * 6)
  for row in 0..<grid.rows {
    for col in 0..<grid.cols {
      var sumY = 0
      var sumCb = 0
      var sumCr = 0
      for j in 0..<steps {
        let v = grid.top + (grid.bottom - grid.top)
          * (CGFloat(row) + (CGFloat(j) + 0.5) / CGFloat(steps)) / CGFloat(grid.rows)
        for i in 0..<steps {
          let u = grid.left + (grid.right - grid.left)
            * (CGFloat(col) + (CGFloat(i) + 0.5) / CGFloat(steps)) / CGFloat(grid.cols)
          let point = energyLerp(energyLerp(topLeft, topRight, u), energyLerp(bottomLeft, bottomRight, u), v)
          let pixel = pixelAt(point.x, point.y)
          sumY += pixel.y
          sumCb += pixel.cb
          sumCr += pixel.cr
        }
      }
      appendEnergyByte(sumY, samples: samples, to: &out)
      appendEnergyByte(sumCb, samples: samples, to: &out)
      appendEnergyByte(sumCr, samples: samples, to: &out)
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
  lumaAt: (CGFloat, CGFloat) -> Int,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [String: String] {
  [
    "center": energyLumaGridHex(
      energyCenterGrid,
      topLeft: topLeft,
      topRight: topRight,
      bottomLeft: bottomLeft,
      bottomRight: bottomRight,
      lumaAt: lumaAt
    ),
    "body": energyColorGridHex(
      energyBodyGrid,
      topLeft: topLeft,
      topRight: topRight,
      bottomLeft: bottomLeft,
      bottomRight: bottomRight,
      pixelAt: pixelAt
    ),
    "lower": energyLumaGridHex(
      energyLowerGrid,
      topLeft: topLeft,
      topRight: topRight,
      bottomLeft: bottomLeft,
      bottomRight: bottomRight,
      lumaAt: lumaAt
    ),
  ]
}
