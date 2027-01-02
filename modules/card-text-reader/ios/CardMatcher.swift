import Accelerate
import CoreImage
import ExpoModulesCore

/// Every printing's picture as 256 signed bytes, read straight from the file scripts/scan-model/cards.py writes, which describes the layout.
final class CardPictures {
  static let size = 256
  let url: URL
  private let bytes: Data
  private let count: Int
  private let rowCount: Int
  private let idsAt: Int
  private let rowsAt: Int
  private var rowLengths: [Float] = []
  private var rowOwners: [Int32] = []

  init?(_ url: URL) {
    guard let bytes = try? Data(contentsOf: url, options: .alwaysMapped), bytes.count >= 8 else {
      return nil
    }
    self.url = url
    self.bytes = bytes
    count = Self.int(bytes, 0)
    rowCount = Self.int(bytes, 1)
    idsAt = (2 * count + 3) * 4
    guard count > 0, bytes.count > idsAt else { return nil }
    rowsAt = idsAt + Self.int(bytes, count + 2)
    guard bytes.count == rowsAt + rowCount * Self.size else { return nil }
    rowLengths.reserveCapacity(rowCount)
    eachBlock(0..<rowCount) { rows, values in
      for row in 0..<rows.count {
        var squares: Float = 0
        vDSP_svesq(values + row * Self.size, 1, &squares, vDSP_Length(Self.size))
        rowLengths.append(sqrt(squares))
      }
    }
    rowOwners = [Int32](repeating: -1, count: rowCount)
    for index in 0..<count where rowOwners[row(at: index)] < 0 {
      rowOwners[row(at: index)] = Int32(index)
    }
  }

  private static func int(_ bytes: Data, _ index: Int) -> Int {
    bytes.withUnsafeBytes { Int(Int32(littleEndian: $0.loadUnaligned(fromByteOffset: index * 4, as: Int32.self))) }
  }

  private func idRange(_ index: Int) -> Range<Int> {
    (idsAt + Self.int(bytes, index + 2))..<(idsAt + Self.int(bytes, index + 3))
  }

  private func row(at index: Int) -> Int { Self.int(bytes, count + 3 + index) }

  private func row(of id: String) -> Int? {
    let wanted = Array(id.utf8)
    var low = 0
    var high = count - 1
    while low <= high {
      let middle = (low + high) / 2
      let found = bytes[idRange(middle)]
      if found.elementsEqual(wanted) { return row(at: middle) }
      if found.lexicographicallyPrecedes(wanted) { low = middle + 1 } else { high = middle - 1 }
    }
    return nil
  }

  /// why: turning a few hundred rows into floats at once lets Accelerate compare them all in one call.
  private func eachBlock(_ rows: Range<Int>, _ body: (Range<Int>, UnsafePointer<Float>) -> Void) {
    let most = min(rows.count, 512)
    var values = [Float](repeating: 0, count: most * Self.size)
    bytes.withUnsafeBytes { raw in
      let start = raw.baseAddress!.advanced(by: rowsAt).assumingMemoryBound(to: Int8.self)
      for from in stride(from: rows.lowerBound, to: rows.upperBound, by: 512) {
        let block = from..<min(from + most, rows.upperBound)
        vDSP_vflt8(start + from * Self.size, 1, &values, 1, vDSP_Length(block.count * Self.size))
        body(block, values)
      }
    }
  }

  private func score(_ rows: Range<Int>, _ picture: [Int8], _ found: (Int, Float) -> Void) {
    var query = [Float](repeating: 0, count: Self.size)
    vDSP_vflt8(picture, 1, &query, 1, vDSP_Length(Self.size))
    let length = max(sqrt(vDSP.sumOfSquares(query)), .leastNormalMagnitude)
    var dots = [Float](repeating: 0, count: min(rows.count, 512))
    eachBlock(rows) { block, values in
      vDSP_mmul(
        values, 1, query, 1, &dots, 1, vDSP_Length(block.count), 1, vDSP_Length(Self.size))
      for (place, row) in block.enumerated() {
        let rowLength = rowLengths[row]
        found(row, rowLength > 0 ? dots[place] / (rowLength * length) : 0)
      }
    }
  }

  func scores(_ picture: [Int8], ids: [String]) -> [Double?] {
    ids.map { id in
      guard let row = row(of: id) else { return nil }
      var result: Double?
      score(row..<row + 1, picture) { result = Double($1) }
      return result
    }
  }

  func nearest(_ picture: [Int8], limit: Int) -> [[String: Any]] {
    var best: [(row: Int, score: Float)] = []
    score(0..<rowCount, picture) { row, score in
      if best.count == limit, score <= best[limit - 1].score { return }
      best.insert((row, score), at: best.firstIndex { score > $0.score } ?? best.count)
      if best.count > limit { best.removeLast() }
    }
    return best.compactMap { found in
      let owner = Int(rowOwners[found.row])
      guard owner >= 0 else { return nil }
      return [
        "id": String(decoding: bytes[idRange(owner)], as: UTF8.self), "score": Double(found.score),
      ]
    }
  }
}

/// why: the camera queue and the JS thread open files at the same time, and without the lock one could get the other game's pictures.
enum CardPicturesFile {
  private static let lock = NSLock()
  private static var open: CardPictures?

  static func at(_ url: URL) -> CardPictures? {
    lock.lock()
    defer { lock.unlock() }
    if open?.url != url { open = CardPictures(url) }
    return open
  }
}

/// Turns the outlined card into numbers that sit near its catalog picture's numbers.
final class CardMatcher {
  struct Files: Equatable {
    let model: URL
    let coreMl: URL?
    let cards: URL
    var colorColumns: Int
    var colorRows: Int
  }

  static let width = 320
  static let height = 448
  private static let nearestCount = 8

  private(set) var files: Files
  private let model: PictureModel
  private var neural: NeuralPictureModel?
  private let context = CIContext(options: [.cacheIntermediates: false])

  init?(_ files: Files) {
    guard let model = PictureModel(files.model) else { return nil }
    self.files = files
    self.model = model
  }

  /// Changes only the color grid, keeping the loaded models. False when `files` names other models.
  func adopt(_ files: Files) -> Bool {
    var wanted = files
    wanted.colorColumns = self.files.colorColumns
    wanted.colorRows = self.files.colorRows
    guard wanted == self.files else { return false }
    self.files = files
    return true
  }

  func use(_ neural: NeuralPictureModel) { self.neural = neural }

  /// Corners are Vision's normalized top left, top right, bottom right, bottom left.
  func read(
    _ buffer: CVPixelBuffer, corners: [CGPoint], colorsOnly: Bool, includeNearest: Bool
  ) -> [String: Any]? {
    let startedAt = ProcessInfo.processInfo.systemUptime
    let samplesColors = files.colorColumns > 0 && files.colorRows > 0
    guard !colorsOnly || samplesColors, let pixels = straighten(buffer, corners: corners) else {
      return nil
    }
    var fields: [String: Any] = [:]
    if samplesColors { fields["colors"] = hex(colors(pixels)) }
    if colorsOnly { return fields }
    guard let picture = numbers(pixels) else { return nil }
    fields["picture"] = hex(picture.map { UInt8(bitPattern: $0) })
    if includeNearest, let cards = CardPicturesFile.at(files.cards) {
      fields["nearest"] = cards.nearest(picture, limit: Self.nearestCount)
    }
    fields["pictureMs"] = (ProcessInfo.processInfo.systemUptime - startedAt) * 1000
    return fields
  }

  func nearest(_ picture: [Int8]) -> [[String: Any]]? {
    CardPicturesFile.at(files.cards)?.nearest(picture, limit: Self.nearestCount)
  }

  private func numbers(_ pixels: [Float]) -> [Int8]? {
    let fast = neural?.run(pixels)
    if fast == nil { neural = nil }
    guard let values = fast ?? model.run(pixels) else { return nil }
    let largest = vDSP.maximumMagnitude(values)
    guard largest > 0, largest.isFinite else { return nil }
    return values.map { Int8(($0 / largest * 127).rounded()) }
  }

  /// The card in a coarse grid of red, green and blue, for watching how its shine moves.
  private func colors(_ pixels: [Float]) -> [UInt8] {
    var grid: [UInt8] = []
    grid.reserveCapacity(files.colorColumns * files.colorRows * 3)
    for row in 0..<files.colorRows {
      let ys = (row * Self.height / files.colorRows)..<((row + 1) * Self.height / files.colorRows)
      for column in 0..<files.colorColumns {
        let xs = (column * Self.width / files.colorColumns)..<((column + 1) * Self.width / files.colorColumns)
        for channel in 0..<3 {
          var total: Float = 0
          pixels.withUnsafeBufferPointer { all in
            for y in ys {
              var sum: Float = 0
              vDSP_sve(
                all.baseAddress! + (y * Self.width + xs.lowerBound) * 3 + channel, 3, &sum,
                vDSP_Length(xs.count))
              total += sum
            }
          }
          grid.append(UInt8(max(0, min(255, total / Float(ys.count * xs.count)))))
        }
      }
    }
    return grid
  }

  private func straighten(_ buffer: CVPixelBuffer, corners: [CGPoint]) -> [Float]? {
    let image = CIImage(cvPixelBuffer: buffer).oriented(.right)
    let points = corners.map {
      CIVector(x: $0.x * image.extent.width, y: $0.y * image.extent.height)
    }
    let flat = image.applyingFilter(
      "CIPerspectiveCorrection",
      parameters: [
        "inputTopLeft": points[0], "inputTopRight": points[1],
        "inputBottomRight": points[2], "inputBottomLeft": points[3],
      ])
    guard flat.extent.width > 1, flat.extent.height > 1 else { return nil }
    let sized = flat
      .transformed(by: CGAffineTransform(translationX: -flat.extent.minX, y: -flat.extent.minY))
      .transformed(
        by: CGAffineTransform(
          scaleX: CGFloat(Self.width) / flat.extent.width,
          y: CGFloat(Self.height) / flat.extent.height),
        highQualityDownsample: true)
    var bytes = [UInt8](repeating: 0, count: Self.width * Self.height * 4)
    context.render(
      sized, toBitmap: &bytes, rowBytes: Self.width * 4,
      bounds: CGRect(x: 0, y: 0, width: Self.width, height: Self.height), format: .RGBA8,
      colorSpace: CGColorSpace(name: CGColorSpace.sRGB))
    var pixels = [Float](repeating: 0, count: Self.width * Self.height * 3)
    for channel in 0..<3 {
      bytes.withUnsafeBufferPointer { from in
        pixels.withUnsafeMutableBufferPointer { to in
          vDSP_vfltu8(
            from.baseAddress! + channel, 4, to.baseAddress! + channel, 3,
            vDSP_Length(Self.width * Self.height))
        }
      }
    }
    return pixels
  }
}

func hex(_ bytes: [UInt8]) -> String {
  let digits = Array("0123456789abcdef".utf8)
  var out: [UInt8] = []
  out.reserveCapacity(bytes.count * 2)
  for byte in bytes {
    out.append(digits[Int(byte >> 4)])
    out.append(digits[Int(byte & 15)])
  }
  return String(decoding: out, as: UTF8.self)
}

/// Reads the bytes `hex` wrote; nil when they are not one picture.
func pictureBytes(_ hex: String) -> [Int8]? {
  let digits = Array(hex.utf8)
  guard digits.count == CardPictures.size * 2 else { return nil }
  var out: [Int8] = []
  out.reserveCapacity(CardPictures.size)
  for index in stride(from: 0, to: digits.count, by: 2) {
    guard
      let byte = UInt8(String(decoding: digits[index...index + 1], as: UTF8.self), radix: 16)
    else { return nil }
    out.append(Int8(bitPattern: byte))
  }
  return out
}
