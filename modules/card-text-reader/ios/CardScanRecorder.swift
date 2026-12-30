import AVFoundation
import CoreImage
import UIKit

struct CardCaptureOptions: Equatable {
  let directory: URL
  let videoBitsPerSecond: Int
  let videoShortSide: Int
  let frameEveryMs: Double
  let frameQuality: Double

  init?(_ raw: [String: Any]?) {
    guard let raw, let path = raw["directory"] as? String, let url = URL(string: path), url.isFileURL
    else { return nil }
    directory = url
    videoBitsPerSecond = (raw["videoBitsPerSecond"] as? NSNumber)?.intValue ?? 0
    videoShortSide = (raw["videoShortSide"] as? NSNumber)?.intValue ?? 1080
    frameEveryMs = (raw["frameEveryMs"] as? NSNumber)?.doubleValue ?? 0
    frameQuality = (raw["frameQuality"] as? NSNumber)?.doubleValue ?? 0.95
  }
}

private let restartVideoAfter: TimeInterval = 2

/// Saves the camera feed as video and the frames the scanner reads as JPEGs. Call it only on the camera's frame queue.
final class CardScanRecorder {
  private let options: CardCaptureOptions
  private let stills = DispatchQueue(label: "card-scan-stills", qos: .utility)
  private let images = CIContext(options: [.cacheIntermediates: false])
  private var writer: AVAssetWriter?
  private var input: AVAssetWriterInput?
  private var partURL: URL?
  private var startedAt = CMTime.zero
  private var lastTime = CMTime.zero
  private var lastStillAt = -Double.infinity
  private var lastStartAt = Date.distantPast
  private let stillSlot = DispatchSemaphore(value: 1)

  init(options: CardCaptureOptions) {
    self.options = options
  }

  func append(_ sample: CMSampleBuffer) {
    guard options.videoBitsPerSecond > 0 else { return }
    if writer == nil || writer?.status == .failed, Date().timeIntervalSince(lastStartAt) >= restartVideoAfter {
      lastStartAt = Date()
      start(with: sample)
    }
    guard let input, writer?.status == .writing, input.isReadyForMoreMediaData else { return }
    if input.append(sample) { lastTime = CMSampleBufferGetPresentationTimeStamp(sample) }
  }

  /// Says where in the video this read frame is, and saves the frame itself when one is due.
  func note(_ buffer: CVPixelBuffer, sample: CMSampleBuffer) -> [String: Any] {
    let time = CMSampleBufferGetPresentationTimeStamp(sample)
    let atMs = time.seconds * 1000
    var note: [String: Any] = [:]
    if writer?.status == .writing, let partURL {
      note["video"] = partURL.deletingPathExtension().lastPathComponent
      note["videoMs"] = max(0, (time - startedAt).seconds * 1000)
    }
    guard options.frameEveryMs > 0, atMs - lastStillAt >= options.frameEveryMs,
      stillSlot.wait(timeout: .now()) == .success
    else { return note }
    lastStillAt = atMs
    let name = "frame-\(Int(Date().timeIntervalSince1970 * 1000)).jpg"
    note["frame"] = name
    let url = options.directory.appendingPathComponent(name)
    let partURL = url.appendingPathExtension("part")
    // why: the app packs the folder once no .part is left, so this one counts from the moment it is queued.
    FileManager.default.createFile(atPath: partURL.path, contents: nil)
    let quality = options.frameQuality
    stills.async { [images, stillSlot] in
      let image = CIImage(cvPixelBuffer: buffer).oriented(.right)
      let key = CIImageRepresentationOption(rawValue: kCGImageDestinationLossyCompressionQuality as String)
      do {
        try images.writeJPEGRepresentation(
          of: image, to: partURL, colorSpace: CGColorSpace(name: CGColorSpace.sRGB)!, options: [key: quality])
        try FileManager.default.moveItem(at: partURL, to: url)
      } catch {
        try? FileManager.default.removeItem(at: partURL)
      }
      stillSlot.signal()
    }
    return note
  }

  func finish() {
    guard let writer, let partURL else { return }
    let end = lastTime
    self.writer = nil
    self.input = nil
    self.partURL = nil
    let rename = {
      try? FileManager.default.moveItem(at: partURL, to: partURL.deletingPathExtension())
    }
    guard writer.status == .writing else {
      rename()
      return
    }
    writer.endSession(atSourceTime: end)
    writer.finishWriting { rename() }
  }

  private func start(with sample: CMSampleBuffer) {
    finish()
    guard let buffer = CMSampleBufferGetImageBuffer(sample) else { return }
    let url = options.directory
      .appendingPathComponent("video-\(Int(Date().timeIntervalSince1970 * 1000)).mov.part")
    guard let writer = try? AVAssetWriter(outputURL: url, fileType: .mov) else { return }
    // why: a video cut off by a crash still plays up to its last fragment.
    writer.movieFragmentInterval = CMTime(value: 5, timescale: 1)
    let width = CVPixelBufferGetWidth(buffer)
    let height = CVPixelBufferGetHeight(buffer)
    let scale = min(1, Double(options.videoShortSide) / Double(min(width, height)))
    let even = { (side: Int) in Int(Double(side) * scale / 2) * 2 }
    let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
      AVVideoCodecKey: AVVideoCodecType.hevc,
      AVVideoWidthKey: even(width),
      AVVideoHeightKey: even(height),
      AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: options.videoBitsPerSecond],
    ])
    input.expectsMediaDataInRealTime = true
    input.transform = CGAffineTransform(rotationAngle: .pi / 2)
    guard writer.canAdd(input) else { return }
    writer.add(input)
    guard writer.startWriting() else { return }
    startedAt = CMSampleBufferGetPresentationTimeStamp(sample)
    lastTime = startedAt
    writer.startSession(atSourceTime: startedAt)
    self.writer = writer
    self.input = input
    partURL = url
  }
}
