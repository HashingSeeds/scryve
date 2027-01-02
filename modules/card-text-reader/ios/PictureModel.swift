import Accelerate
import Foundation
import TensorFlowLiteC
import TensorFlowLiteCCoreML

/// The network that turns a straightened card into `CardPictures.size` numbers.
final class PictureModel {
  private static let pixelCount = CardMatcher.width * CardMatcher.height * 3

  let onNeuralEngine: Bool
  private let interpreter: OpaquePointer
  private let delegate: UnsafeMutablePointer<TfLiteDelegate>?

  init?(_ file: URL, onNeuralEngine: Bool = false) {
    guard let model = TfLiteModelCreateFromFile(file.path) else { return nil }
    defer { TfLiteModelDelete(model) }
    let options = TfLiteInterpreterOptionsCreate()
    defer { TfLiteInterpreterOptionsDelete(options) }
    TfLiteInterpreterOptionsSetNumThreads(options, 2)
    var delegate: UnsafeMutablePointer<TfLiteDelegate>?
    if onNeuralEngine {
      var settings = TfLiteCoreMlDelegateOptions()
      settings.enabled_devices = TfLiteCoreMlDelegateDevicesWithNeuralEngine
      settings.coreml_version = 3
      settings.min_nodes_per_partition = 2
      delegate = TfLiteCoreMlDelegateCreate(&settings)
      guard let delegate else { return nil }
      TfLiteInterpreterOptionsAddDelegate(options, delegate)
    }
    guard let interpreter = TfLiteInterpreterCreate(model, options) else {
      if let delegate { TfLiteCoreMlDelegateDelete(delegate) }
      return nil
    }
    self.onNeuralEngine = onNeuralEngine
    self.interpreter = interpreter
    self.delegate = delegate
    guard
      TfLiteInterpreterAllocateTensors(interpreter) == kTfLiteOk,
      TfLiteTensorByteSize(TfLiteInterpreterGetInputTensor(interpreter, 0))
        == Self.pixelCount * MemoryLayout<Float>.stride,
      TfLiteTensorByteSize(TfLiteInterpreterGetOutputTensor(interpreter, 0))
        == CardPictures.size * MemoryLayout<Float>.stride
    else { return nil }
  }

  deinit {
    TfLiteInterpreterDelete(interpreter)
    if let delegate { TfLiteCoreMlDelegateDelete(delegate) }
  }

  /// The model on the Neural Engine, or nil when this phone has none or it answers unlike the CPU.
  static func neural(_ file: URL) -> PictureModel? {
    let sample = (0..<pixelCount).map { index -> Float in
      let x = index / 3 % CardMatcher.width
      let y = index / 3 / CardMatcher.width
      return Float((x / 20 * 53 + y / 28 * 97 + index % 3 * 71 + x + y) % 256)
    }
    guard
      let neural = PictureModel(file, onNeuralEngine: true), let fast = neural.run(sample),
      let exact = PictureModel(file)?.run(sample)
    else { return nil }
    let lengths = sqrt(vDSP.sumOfSquares(fast) * vDSP.sumOfSquares(exact))
    return vDSP.dot(fast, exact) >= 0.999 * lengths && lengths > 0 ? neural : nil
  }

  func run(_ pixels: [Float]) -> [Float]? {
    var values = [Float](repeating: 0, count: CardPictures.size)
    guard
      TfLiteTensorCopyFromBuffer(
        TfLiteInterpreterGetInputTensor(interpreter, 0), pixels,
        pixels.count * MemoryLayout<Float>.stride) == kTfLiteOk,
      TfLiteInterpreterInvoke(interpreter) == kTfLiteOk,
      TfLiteTensorCopyToBuffer(
        TfLiteInterpreterGetOutputTensor(interpreter, 0), &values,
        values.count * MemoryLayout<Float>.stride) == kTfLiteOk
    else { return nil }
    return values
  }
}
