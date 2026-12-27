import ExpoModulesCore
import TensorFlowLiteC

private struct RuleEncoderError: Error {
  let step: String
}

private struct RuleVectors {
  let bytes: Data
  let count: Int

  init(_ url: URL) throws {
    bytes = try Data(contentsOf: url)
    count = bytes.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
  }

  /// why: hash, score, hash, score: one flat list crosses to JavaScript much faster than objects.
  func nearest(_ search: [Float], _ limit: Int) -> [Double] {
    bytes.withUnsafeBytes { raw in
      let rows = raw.baseAddress!.advanced(by: 4 + count * 4).assumingMemoryBound(to: Int8.self)
      let scores = search.withUnsafeBufferPointer { search in
        (0..<count).map { row in
          let at = rows + row * search.count
          var score: Float = 0
          for i in 0..<search.count { score += Float(at[i]) * search[i] }
          return score
        }
      }
      return scores.indices.sorted { scores[$0] > scores[$1] }.prefix(limit).flatMap { row in
        [Double(raw.loadUnaligned(fromByteOffset: 4 + row * 4, as: Int32.self)), Double(scores[row])]
      }
    }
  }
}

public class RuleEncoderModule: Module {
  private var interpreter: OpaquePointer?
  private var vectors: [URL: RuleVectors] = [:]

  public func definition() -> ModuleDefinition {
    Name("RuleEncoder")

    AsyncFunction("nearest") { (ids: [Int32], vectorsUri: URL, limit: Int) -> [Double] in
      let search = try self.encode(ids)
      let rules = try self.vectors[vectorsUri] ?? RuleVectors(vectorsUri)
      self.vectors[vectorsUri] = rules
      return rules.nearest(search, limit)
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
      let path = Bundle(url: resources)?.path(forResource: "search-encoder", ofType: "tflite"),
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
