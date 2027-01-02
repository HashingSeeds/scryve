import CoreGraphics
import CoreVideo
import Foundation
import TensorFlowLiteC

/// Finds the front card's four corners. The model sees a grey picture `reach` times the guide's width,
/// centered on the guide, and answers with each corner's x, then each y, as shares of that picture,
/// then how sure it is that a whole card is there.
final class CardEdgeModel {
  struct File: Equatable {
    let model: URL
    let reach: CGFloat
    let minScore: Float
  }

  private static let corners = 4

  private let file: File
  private let interpreter: OpaquePointer
  private let width: Int
  private let height: Int

  init?(_ file: File) {
    guard let model = TfLiteModelCreateFromFile(file.model.path) else { return nil }
    let options = TfLiteInterpreterOptionsCreate()
    // why: a model this small gains little from a second thread.
    TfLiteInterpreterOptionsSetNumThreads(options, 1)
    let created = TfLiteInterpreterCreate(model, options)
    TfLiteInterpreterOptionsDelete(options)
    TfLiteModelDelete(model)
    guard let created else { return nil }
    let input = TfLiteInterpreterGetInputTensor(created, 0)
    height = Int(TfLiteTensorDim(input, 1))
    width = Int(TfLiteTensorDim(input, 2))
    self.file = file
    interpreter = created
    guard
      TfLiteInterpreterAllocateTensors(created) == kTfLiteOk,
      TfLiteTensorByteSize(TfLiteInterpreterGetInputTensor(created, 0))
        == width * height * MemoryLayout<Float>.stride,
      TfLiteTensorByteSize(TfLiteInterpreterGetOutputTensor(created, 0))
        == (Self.corners * 2 + 1) * MemoryLayout<Float>.stride
    else { return nil }
  }

  deinit { TfLiteInterpreterDelete(interpreter) }

  /// Top left, top right, bottom right, bottom left. Both the guide and the answer are in the upright
  /// picture's pixels, from its top left; the buffer itself lies on its side, as the camera sends it.
  func find(_ buffer: CVPixelBuffer, guide: CGRect) -> [CGPoint]? {
    let across = guide.width * file.reach
    let down = across * CGFloat(height) / CGFloat(width)
    let view = CGRect(
      x: guide.midX - across / 2, y: guide.midY - down / 2, width: across, height: down)
    guard let pixels = grey(buffer, view: view) else { return nil }
    var answer = [Float](repeating: 0, count: Self.corners * 2 + 1)
    guard
      TfLiteTensorCopyFromBuffer(
        TfLiteInterpreterGetInputTensor(interpreter, 0), pixels,
        pixels.count * MemoryLayout<Float>.stride) == kTfLiteOk,
      TfLiteInterpreterInvoke(interpreter) == kTfLiteOk,
      TfLiteTensorCopyToBuffer(
        TfLiteInterpreterGetOutputTensor(interpreter, 0), &answer,
        answer.count * MemoryLayout<Float>.stride) == kTfLiteOk,
      answer.allSatisfy(\.isFinite),
      answer[Self.corners * 2] >= file.minScore
    else { return nil }
    return (0..<Self.corners).map {
      CGPoint(
        x: view.minX + CGFloat(answer[$0]) * view.width,
        y: view.minY + CGFloat(answer[Self.corners + $0]) * view.height)
    }
  }

  /// why: each pixel averages a few spread across it, because picking one turns fine print into noise,
  /// and past the frame's edge the last pixel repeats, as in the pictures the model learned from.
  private func grey(_ buffer: CVPixelBuffer, view: CGRect) -> [Float]? {
    let format = CVPixelBufferGetPixelFormatType(buffer)
    let videoRange = format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    guard videoRange || format == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    let rowBytes = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let uprightWidth = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let uprightHeight = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let samples = 3
    func places(_ count: Int, from start: CGFloat, across length: CGFloat, limit: Int) -> [Int] {
      (0..<count * samples).map {
        let place = start + (CGFloat($0) + 0.5) * length / CGFloat(count * samples)
        return min(limit - 1, max(0, Int(place.rounded(.down))))
      }
    }
    // The upright picture's left is the buffer's bottom, and its top is the buffer's left.
    let rows = places(width, from: view.minX, across: view.width, limit: uprightWidth)
      .map { (uprightWidth - 1 - $0) * rowBytes }
    let columns = places(height, from: view.minY, across: view.height, limit: uprightHeight)
    let share = (videoRange ? 255.0 / 219.0 : 1) / Float(samples * samples)
    let black: Float = videoRange ? 16 * 255.0 / 219.0 : 0
    var pixels = [Float](repeating: 0, count: width * height)
    rows.withUnsafeBufferPointer { rows in
      columns.withUnsafeBufferPointer { columns in
        for y in 0..<height {
          for x in 0..<width {
            var sum = 0
            for i in 0..<samples {
              let column = columns[y * samples + i]
              for j in 0..<samples { sum += Int(bytes[rows[x * samples + j] + column]) }
            }
            pixels[y * width + x] = max(0, Float(sum) * share - black)
          }
        }
      }
    }
    return pixels
  }
}
