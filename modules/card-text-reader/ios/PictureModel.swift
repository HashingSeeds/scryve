import Accelerate
import CoreML
import Foundation
import TensorFlowLiteC

private let pixelCount = CardMatcher.width * CardMatcher.height * 3

/// The network that turns a straightened card into `CardPictures.size` numbers.
final class PictureModel {
  private let interpreter: OpaquePointer

  init?(_ file: URL) {
    guard let model = TfLiteModelCreateFromFile(file.path) else { return nil }
    let options = TfLiteInterpreterOptionsCreate()
    TfLiteInterpreterOptionsSetNumThreads(options, 2)
    let interpreter = TfLiteInterpreterCreate(model, options)
    TfLiteInterpreterOptionsDelete(options)
    TfLiteModelDelete(model)
    guard let interpreter else { return nil }
    self.interpreter = interpreter
    guard
      TfLiteInterpreterAllocateTensors(interpreter) == kTfLiteOk,
      TfLiteTensorByteSize(TfLiteInterpreterGetInputTensor(interpreter, 0))
        == pixelCount * MemoryLayout<Float>.stride,
      TfLiteTensorByteSize(TfLiteInterpreterGetOutputTensor(interpreter, 0))
        == CardPictures.size * MemoryLayout<Float>.stride
    else { return nil }
  }

  deinit { TfLiteInterpreterDelete(interpreter) }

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

/// The same network as a Core ML file, which the Neural Engine runs several times faster.
final class NeuralPictureModel {
  private let compiled: URL
  private let model: MLModel
  private let input: MLMultiArray
  private let features: MLDictionaryFeatureProvider

  init?(_ file: URL) {
    let settings = MLModelConfiguration()
    settings.computeUnits = .cpuAndNeuralEngine
    // why: Core ML names the folder after the file, and a second camera must not delete the first one's.
    let compiled = FileManager.default.temporaryDirectory
      .appendingPathComponent("\(UUID().uuidString).mlmodelc")
    guard
      let made = try? MLModel.compileModel(at: file),
      (try? FileManager.default.moveItem(at: made, to: compiled)) != nil
    else { return nil }
    guard
      let model = try? MLModel(contentsOf: compiled, configuration: settings),
      let input = try? MLMultiArray(
        shape: [1, CardMatcher.height as NSNumber, CardMatcher.width as NSNumber, 3],
        dataType: .float32),
      let features = try? MLDictionaryFeatureProvider(dictionary: ["card": input])
    else {
      try? FileManager.default.removeItem(at: compiled)
      return nil
    }
    self.compiled = compiled
    self.model = model
    self.input = input
    self.features = features
  }

  deinit { try? FileManager.default.removeItem(at: compiled) }

  func run(_ pixels: [Float]) -> [Float]? {
    input.withUnsafeMutableBytes { to, _ in pixels.withUnsafeBytes { to.copyMemory(from: $0) } }
    guard
      let answer = try? model.prediction(from: features),
      let numbers = answer.featureValue(for: "numbers")?.multiArrayValue,
      numbers.count == CardPictures.size
    else { return nil }
    return MLShapedArray<Float>(converting: numbers).scalars
  }

  /// Whether it's worth using on this phone: faster than `exact`, with the same answer for a made-up card.
  func beats(_ exact: PictureModel) -> Bool {
    let sample = (0..<pixelCount).map { index -> Float in
      let x = index / 3 % CardMatcher.width
      let y = index / 3 / CardMatcher.width
      return Float((x / 20 * 53 + y / 28 * 97 + index % 3 * 71 + x + y) % 256)
    }
    func timed(_ run: ([Float]) -> [Float]?) -> (answer: [Float], seconds: Double)? {
      // why: timing the first run would count its set-up and turn down a faster chip.
      _ = run(sample)
      let startedAt = ProcessInfo.processInfo.systemUptime
      guard let answer = run(sample) else { return nil }
      return (answer, ProcessInfo.processInfo.systemUptime - startedAt)
    }
    guard let ours = timed(run), let theirs = timed(exact.run) else { return false }
    let lengths = sqrt(vDSP.sumOfSquares(ours.answer) * vDSP.sumOfSquares(theirs.answer))
    return ours.seconds < theirs.seconds && lengths > 0
      && vDSP.dot(ours.answer, theirs.answer) >= 0.999 * lengths
  }
}
