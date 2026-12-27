import ExpoModulesCore
import TensorFlowLiteC

private struct RuleEncoderError: Error {
  let step: String
}

public class RuleEncoderModule: Module {
  private var interpreter: OpaquePointer?

  public func definition() -> ModuleDefinition {
    Name("RuleEncoder")

    AsyncFunction("encode") { (ids: [Int32]) -> [Float] in
      try self.encode(ids)
    }

    OnDestroy {
      if let interpreter = self.interpreter { TfLiteInterpreterDelete(interpreter) }
      self.interpreter = nil
    }
  }

  private func load() throws -> OpaquePointer {
    if let interpreter { return interpreter }
    guard
      let resources = Bundle(for: Self.self).url(forResource: "RuleEncoder", withExtension: "bundle"),
      let path = Bundle(url: resources)?.path(forResource: "rule-encoder", ofType: "tflite"),
      let model = TfLiteModelCreateFromFile(path)
    else { throw RuleEncoderError(step: "model") }
    let options = TfLiteInterpreterOptionsCreate()
    TfLiteInterpreterOptionsSetNumThreads(options, 2)
    let created = TfLiteInterpreterCreate(model, options)
    TfLiteInterpreterOptionsDelete(options)
    TfLiteModelDelete(model)
    guard let created else { throw RuleEncoderError(step: "interpreter") }
    guard TfLiteInterpreterAllocateTensors(created) == kTfLiteOk else {
      TfLiteInterpreterDelete(created)
      throw RuleEncoderError(step: "allocate")
    }
    interpreter = created
    return created
  }

  private func encode(_ ids: [Int32]) throws -> [Float] {
    let interpreter = try load()
    let input = TfLiteInterpreterGetInputTensor(interpreter, 0)
    guard
      TfLiteTensorCopyFromBuffer(input, ids, ids.count * MemoryLayout<Int32>.stride) == kTfLiteOk,
      TfLiteInterpreterInvoke(interpreter) == kTfLiteOk
    else { throw RuleEncoderError(step: "run") }
    let output = TfLiteInterpreterGetOutputTensor(interpreter, 0)
    let size = TfLiteTensorByteSize(output)
    var vector = [Float](repeating: 0, count: size / MemoryLayout<Float>.stride)
    guard TfLiteTensorCopyToBuffer(output, &vector, size) == kTfLiteOk else {
      throw RuleEncoderError(step: "read")
    }
    return vector
  }
}
