import Foundation

func fail(_ name: String, _ got: CGFloat, _ want: CGFloat) -> Never {
  fputs("\(name) \(got) != \(want)\n", stderr)
  exit(1)
}

func close(_ name: String, _ got: CGFloat, _ want: CGFloat) {
  if abs(got - want) > 0.001 { fail(name, got, want) }
}

let rect = ocrBandRegion(
  topLeft: CGPoint(x: 0.26, y: 0.93),
  topRight: CGPoint(x: 0.86, y: 0.78),
  bottomLeft: CGPoint(x: 0.11, y: 0.23),
  bottomRight: CGPoint(x: 0.71, y: 0.08),
  band: OcrBand(top: 0.2, bottom: 0.6),
  margin: 0.03
)
close("x", rect.origin.x, 0.14)
close("y", rect.origin.y, 0.33)
close("width", rect.size.width, 0.72)
close("height", rect.size.height, 0.49)
