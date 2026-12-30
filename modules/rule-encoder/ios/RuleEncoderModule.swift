import ExpoModulesCore
import TensorFlowLiteC

private struct RuleEncoderError: Error {
  let step: String
}

private struct RuleVectors {
  let bytes: Data
  let count: Int

  init(_ url: URL, size: Int) throws {
    bytes = try Data(contentsOf: url)
    guard bytes.count >= 4 else { throw RuleEncoderError(step: "vectors") }
    count = bytes.withUnsafeBytes { Int($0.loadUnaligned(as: Int32.self)) }
    guard bytes.count == 4 + count * (4 + size) else { throw RuleEncoderError(step: "vectors") }
  }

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

private final class Encoder {
  let modelUrl: URL
  private let interpreter: OpaquePointer
  private var vectors: [URL: RuleVectors] = [:]

  init(_ modelUrl: URL) throws {
    guard let model = TfLiteModelCreateFromFile(modelUrl.path) else {
      throw RuleEncoderError(step: "model")
    }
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
    self.modelUrl = modelUrl
    interpreter = created
  }

  // why: a running search keeps its encoder alive, so freeing here can't pull the model out from under it, while OnDestroy could.
  deinit { TfLiteInterpreterDelete(interpreter) }

  func nearest(_ ids: [Int32], _ vectorsUrl: URL, _ limit: Int) throws -> [Double] {
    let search = try encode(ids)
    let rules = try vectors[vectorsUrl] ?? RuleVectors(vectorsUrl, size: search.count)
    vectors[vectorsUrl] = rules
    return rules.nearest(search, limit)
  }

  private func encode(_ ids: [Int32]) throws -> [Float] {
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

public class RuleEncoderModule: Module {
  private var encoder: Encoder?

  public func definition() -> ModuleDefinition {
    Name("RuleEncoder")

    Constant("folder") { () -> String in
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      var folder = support.appendingPathComponent("rules-search", isDirectory: true)
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? folder.setResourceValues(values)
      return folder.absoluteString
    }

    AsyncFunction("nearest") {
      (ids: [Int32], modelUri: URL, vectorsUri: URL, limit: Int) -> [Double] in
      if self.encoder?.modelUrl != modelUri { self.encoder = try Encoder(modelUri) }
      return try self.encoder!.nearest(ids, vectorsUri, limit)
    }
  }
}
