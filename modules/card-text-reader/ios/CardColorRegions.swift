import CoreGraphics
import Foundation

private let maxColorRegions = 16
private let maxColorRegionCells = 4096

/// A named grid the app asks for. Edges may run past 0...1 to sample around the detected outline.
struct ColorRegion {
  let key: String
  let grid: EnergyGrid
}

/// Reads the `colorRegions` prop, skipping regions that are malformed or past the cell budget.
func parseColorRegions(_ raw: [[String: Any]]?) -> [ColorRegion] {
  var cells = 0
  return (raw ?? []).prefix(maxColorRegions).compactMap { item in
    func number(_ name: String) -> Double? {
      guard let value = (item[name] as? NSNumber)?.doubleValue, value.isFinite else { return nil }
      return value
    }
    guard
      let key = item["key"] as? String,
      let left = number("left"), let right = number("right"),
      let top = number("top"), let bottom = number("bottom"),
      let cols = number("cols"), let rows = number("rows"),
      min(left, top) >= -1, max(right, bottom) <= 2, left < right, top < bottom,
      (1...64).contains(cols), (1...64).contains(rows),
      cells + Int(cols) * Int(rows) <= maxColorRegionCells
    else { return nil }
    cells += Int(cols) * Int(rows)
    let subsamples = Int(max(1, min(5, number("subsamples") ?? 2)))
    return ColorRegion(
      key: key,
      grid: EnergyGrid(
        left: CGFloat(left),
        right: CGFloat(right),
        top: CGFloat(top),
        bottom: CGFloat(bottom),
        cols: Int(cols),
        rows: Int(rows),
        subsamples: subsamples
      )
    )
  }
}

/// Each region's box-averaged YCbCr cells as hex, by key. The app decides what they mean.
func colorRegionCells(
  _ regions: [ColorRegion],
  topLeft: CGPoint,
  topRight: CGPoint,
  bottomLeft: CGPoint,
  bottomRight: CGPoint,
  pixelAt: (CGFloat, CGFloat) -> EnergyPixel
) -> [String: String] {
  var out: [String: String] = [:]
  for region in regions {
    out[region.key] = energyColorGridHex(
      region.grid,
      topLeft: topLeft,
      topRight: topRight,
      bottomLeft: bottomLeft,
      bottomRight: bottomRight,
      pixelAt: pixelAt
    )
  }
  return out
}
