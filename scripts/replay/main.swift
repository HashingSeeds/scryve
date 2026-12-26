import CoreGraphics
import CoreImage
import CryptoKit
import Foundation
import ImageIO
import Vision

// Replays raw photos through the card-text-reader's detection and OCR configuration.
//
// The request parameters below pin to modules/card-text-reader/ios/CardTextCameraView.swift;
// test/config/replayParity.test.ts fails when the two drift. CardArtHash.swift (band regions,
// art hashing) compiles in from the pod source, so both entry points share one implementation.

let replayMinimumAspectRatio: VNAspectRatio = 0.55
let replayMaximumAspectRatio: VNAspectRatio = 0.9
let replayMinimumSize: VNAspectRatio = 0.25
let replayQuadratureTolerance: VNDegrees = 25
let replayMinimumConfidence: Float = 0.5
let replayMaximumObservations = 6
let replayCardAspectTolerance: CGFloat = 0.07
let replayFastConfidenceFloor: Float = 0.65
let replayReadMargin: CGFloat = 0.03

struct ReplayBand: Decodable {
  let top: Double
  let bottom: Double
  let level: String?
  let fallback: Bool?
  let languages: [String]?
}

struct ReplayColorRegion: Decodable {
  let key: String
  let left: Double
  let right: Double
  let top: Double
  let bottom: Double
  let cols: Double
  let rows: Double
  let subsamples: Double?
}

struct ReplaySpec: Decodable {
  let mode: String
  let profile: String?
  let bands: [ReplayBand]
  let artBand: [String: Double]?
  let cardAspect: Double
  let foilLanguages: [String]?
  let colorRegions: [ReplayColorRegion]?
}

var replayFoilMatcher = FoilMatcher.make(languages: defaultFoilLanguages)

func parseReplayBands(_ bands: [ReplayBand]) -> [OcrBand] {
  parseOcrBands(bands.map { band in
    var item: [String: Any] = ["top": band.top, "bottom": band.bottom]
    if let level = band.level { item["level"] = level }
    if let fallback = band.fallback { item["fallback"] = fallback }
    if let languages = band.languages { item["languages"] = languages }
    return item
  }) ?? []
}

struct ReplayPoint: Codable {
  let x: Double
  let y: Double
}

struct ReplayLine: Codable {
  let text: String
  let x: Double
  let y: Double
  let width: Double
  let height: Double
  let angle: Double
  let confidence: Double
  var foilStar: Bool?
}

struct ReplayDetection: Codable {
  let corners: [ReplayPoint]
  let aspect: Double
}

struct ReplayRecord: Codable {
  let profile: String?
  let image: String
  var rescue: String?
  let width: Double
  let height: Double
  let orientation: String
  let detections: [ReplayDetection]
  let acceptedDetections: Int
  let cardCorners: [ReplayPoint]?
  var sourceCorners: [ReplayPoint]?
  var lines: [ReplayLine]
  var bottomLines: [ReplayLine]
  var artHash: String?
  var signature: String?
  var energy: [String: String]?
  var regionColors: [String: String]?
}

func sha256Hex(_ data: Data) -> String {
  SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

func loadCGImage(_ url: URL) -> (CGImage, Data)? {
  guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
        let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
        let data = try? Data(contentsOf: url)
  else { return nil }
  return (image, data)
}

func imageGray(_ image: CGImage) -> GrayImage? {
  let width = image.width
  let height = image.height
  guard let context = CGContext(
    data: nil,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: width,
    space: CGColorSpaceCreateDeviceGray(),
    bitmapInfo: CGImageAlphaInfo.none.rawValue
  ) else { return nil }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  guard let base = context.data else { return nil }
  let bytes = base.bindMemory(to: UInt8.self, capacity: width * height)
  return (
    Array(UnsafeBufferPointer(start: bytes, count: width * height)),
    width,
    height
  )
}

// Mirrors CardTextCameraView.widthOverHeight: distances in uniformly scaled pixels, so the
// ratio is the card's physical aspect. The observation's normalized coordinates would distort
// by the image aspect.
func widthOverHeight(_ quad: VNRectangleObservation, width: Int, height: Int) -> CGFloat {
  let points = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft].map {
    CGPoint(x: $0.x * CGFloat(width), y: $0.y * CGFloat(height))
  }
  func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, a.y - b.y) }
  let ends = distance(points[0], points[1]) + distance(points[3], points[2])
  let sides = distance(points[0], points[3]) + distance(points[1], points[2])
  return sides > 0 ? ends / sides : 0
}

func replayPoint(_ point: CGPoint, width: Double, height: Double) -> ReplayPoint {
  ReplayPoint(x: Double(point.x) * width, y: (1 - Double(point.y)) * height)
}

// Mirrors CardTextCameraView.detect, minus the live guide: a still photo has no framing guide,
// so position and size rejections do not apply.
func detectCard(
  _ image: CGImage,
  orientation: CGImagePropertyOrientation,
  aspect: CGFloat
) throws -> (VNRectangleObservation?, [ReplayDetection], Int) {
  let request = VNDetectRectanglesRequest()
  request.minimumAspectRatio = replayMinimumAspectRatio
  request.maximumAspectRatio = replayMaximumAspectRatio
  request.minimumSize = replayMinimumSize
  request.quadratureTolerance = replayQuadratureTolerance
  request.minimumConfidence = replayMinimumConfidence
  request.maximumObservations = replayMaximumObservations
  try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
  let results = (request.results ?? []).filter {
    abs(widthOverHeight($0, width: image.width, height: image.height) - aspect)
      <= replayCardAspectTolerance
  }
  let found = results.min {
    abs(widthOverHeight($0, width: image.width, height: image.height) - aspect)
      < abs(widthOverHeight($1, width: image.width, height: image.height) - aspect)
  }
  let described = (request.results ?? []).map { quad in
    ReplayDetection(
      corners: [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft].map {
        replayPoint($0, width: Double(image.width), height: Double(image.height))
      },
      aspect: Double(widthOverHeight(quad, width: image.width, height: image.height))
    )
  }
  return (found, described, results.count)
}

// Mirrors CardTextCameraView.recognize.
func recognize(
  _ image: CGImage,
  gray: GrayImage?,
  orientation: CGImagePropertyOrientation,
  region: CGRect,
  level: VNRequestTextRecognitionLevel,
  languages: [String]? = nil
) throws -> [ReplayLine] {
  let width = Double(image.width)
  let height = Double(image.height)
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = level
  request.usesLanguageCorrection = false
  request.regionOfInterest = region
  if level == .accurate, let languages, !languages.isEmpty {
    request.recognitionLanguages = languages
  }
  try VNImageRequestHandler(cgImage: image, orientation: orientation).perform([request])
  return (request.results ?? []).compactMap { observation in
    guard let candidate = observation.topCandidates(1).first else { return nil }
    let inRegion = observation.boundingBox
    let box = CGRect(
      x: region.minX + inRegion.minX * region.width,
      y: region.minY + inRegion.minY * region.height,
      width: inRegion.width * region.width,
      height: inRegion.height * region.height)
    let dx = (observation.topRight.x - observation.topLeft.x) * region.width * width
    let dy = (observation.topLeft.y - observation.topRight.y) * region.height * height
    return ReplayLine(
      text: candidate.string,
      x: box.minX * width,
      y: (1 - box.maxY) * height,
      width: box.width * width,
      height: box.height * height,
      angle: atan2(dy, dx) * 180 / .pi,
      confidence: Double(candidate.confidence),
      foilStar: gray.flatMap {
        detectFoilStar(
          $0,
          region: region,
          candidate: candidate,
          accurate: level == .accurate,
          foilMatcher: replayFoilMatcher
        ) ? true : nil
      }
    )
  }
}

// Reads card-relative OCR bands when the whole image is the card (crop or rectified preview).
func readFullCardBands(_ image: CGImage, spec: ReplaySpec) throws -> ([ReplayLine], [ReplayLine]) {
  let bands = parseReplayBands(spec.bands)
  let gray = imageGray(image)
  var lines: [ReplayLine] = []
  var bottomLines: [ReplayLine] = []
  for (index, band) in bands.enumerated() {
    let fastByDefault = index == 0
    let useFast = (band.level ?? (fastByDefault ? .fast : .accurate)) == .fast
    let allowAccurateFallback = band.fallback ?? fastByDefault
    let region = ocrBandRegion(
      topLeft: CGPoint(x: 0, y: 1),
      topRight: CGPoint(x: 1, y: 1),
      bottomLeft: CGPoint(x: 0, y: 0),
      bottomRight: CGPoint(x: 1, y: 0),
      band: band,
      margin: replayReadMargin
    )
    var bandLines = try recognize(
      image,
      gray: gray,
      orientation: .up,
      region: region,
      level: useFast ? .fast : .accurate,
      languages: band.languages
    )
    if useFast && allowAccurateFallback {
      let bestConfidence = bandLines.map(\.confidence).max() ?? 0
      if bandLines.isEmpty || bestConfidence < Double(replayFastConfidenceFloor) {
        bandLines = try recognize(
          image,
          gray: gray,
          orientation: .up,
          region: region,
          level: .accurate,
          languages: band.languages
        )
      }
    }
    if index == 0 {
      lines = bandLines
    } else {
      bottomLines.append(contentsOf: bandLines)
    }
  }
  return (lines, bottomLines)
}

func imageYCbCr(_ image: CGImage) -> (bytes: [UInt8], width: Int, height: Int)? {
  let width = image.width
  let height = image.height
  guard let context = CGContext(
    data: nil,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: width * 4,
    space: CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
  ) else { return nil }
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  guard let base = context.data else { return nil }
  let rgba = base.bindMemory(to: UInt8.self, capacity: width * height * 4)
  var out = [UInt8](repeating: 0, count: width * height * 3)
  for index in 0..<(width * height) {
    let r = Double(rgba[index * 4])
    let g = Double(rgba[index * 4 + 1])
    let b = Double(rgba[index * 4 + 2])
    out[index * 3] = UInt8(max(0, min(255, (0.299 * r + 0.587 * g + 0.114 * b).rounded())))
    out[index * 3 + 1] = UInt8(max(0, min(255, (128 - 0.168736 * r - 0.331264 * g + 0.5 * b).rounded())))
    out[index * 3 + 2] = UInt8(max(0, min(255, (128 + 0.5 * r - 0.418688 * g - 0.081312 * b).rounded())))
  }
  return (out, width, height)
}

typealias ReplayCorners = (topLeft: CGPoint, topRight: CGPoint, bottomLeft: CGPoint, bottomRight: CGPoint)

// Same corner convention as lumaSampler: x right, y up, both normalized.
func ycbcrSampler(_ image: CGImage) -> ((CGFloat, CGFloat) -> EnergyPixel)? {
  guard let (bytes, width, height) = imageYCbCr(image) else { return nil }
  return { vx, vy in
    let bx = max(0, min(width - 1, Int((vx * CGFloat(width - 1)).rounded())))
    let by = max(0, min(height - 1, Int(((1 - vy) * CGFloat(height - 1)).rounded())))
    let index = (by * width + bx) * 3
    return (Int(bytes[index]), Int(bytes[index + 1]), Int(bytes[index + 2]))
  }
}

func energyImageSample(
  _ image: CGImage,
  corners: ReplayCorners = (
    CGPoint(x: 0, y: 1),
    CGPoint(x: 1, y: 1),
    CGPoint(x: 0, y: 0),
    CGPoint(x: 1, y: 0)
  )
) -> [String: String]? {
  guard let pixelAt = ycbcrSampler(image) else { return nil }
  return energySample(
    topLeft: corners.topLeft,
    topRight: corners.topRight,
    bottomLeft: corners.bottomLeft,
    bottomRight: corners.bottomRight,
    lumaAt: { pixelAt($0, $1).y },
    pixelAt: pixelAt
  )
}

// why: regions can sit outside the outline, so they sample the photo the card was found in, never a crop.
func colorRegionSample(
  _ image: CGImage,
  card: VNRectangleObservation,
  spec: ReplaySpec
) -> [String: String]? {
  let regions = parseColorRegions(spec.colorRegions?.map { region in
    var item: [String: Any] = [
      "key": region.key, "left": region.left, "right": region.right, "top": region.top,
      "bottom": region.bottom, "cols": region.cols, "rows": region.rows,
    ]
    if let subsamples = region.subsamples { item["subsamples"] = subsamples }
    return item
  })
  guard !regions.isEmpty, let pixelAt = ycbcrSampler(image) else { return nil }
  return colorRegionCells(
    regions,
    topLeft: card.topLeft,
    topRight: card.topRight,
    bottomLeft: card.bottomLeft,
    bottomRight: card.bottomRight,
    pixelAt: pixelAt
  )
}

func fullCardHashes(_ image: CGImage, spec: ReplaySpec) -> (artHash: String?, signature: String?) {
  guard let gray = imageGray(image) else { return (nil, nil) }
  var hashedArt: String?
  if let artBand = parseArtBand(spec.artBand) {
    hashedArt = artHash(
      band: artBand,
      topLeft: CGPoint(x: 0, y: 1),
      topRight: CGPoint(x: 1, y: 1),
      bottomLeft: CGPoint(x: 0, y: 0),
      bottomRight: CGPoint(x: 1, y: 0),
      lumaAt: lumaSampler(gray)
    )
  }
  var signature: String?
  if spec.profile == "pokemon_tcg" {
    signature = faceSignature(
      topLeft: CGPoint(x: 0, y: 1),
      topRight: CGPoint(x: 1, y: 1),
      bottomLeft: CGPoint(x: 0, y: 0),
      bottomRight: CGPoint(x: 1, y: 0),
      lumaAt: lumaSampler(gray)
    )
  }
  return (hashedArt, signature)
}

let replayPerspectiveContext = CIContext()

// Corrects a detected preview rectangle to a card-filling image so OCR bands align with tilted
// or off-center cards. Recording previews show the card inside a larger app preview.
func rectifyCard(_ image: CGImage, _ card: VNRectangleObservation) -> CGImage? {
  let width = CGFloat(image.width)
  let height = CGFloat(image.height)
  let corrected = CIImage(cgImage: image).applyingFilter("CIPerspectiveCorrection", parameters: [
    "inputTopLeft": CIVector(x: card.topLeft.x * width, y: card.topLeft.y * height),
    "inputTopRight": CIVector(x: card.topRight.x * width, y: card.topRight.y * height),
    "inputBottomLeft": CIVector(x: card.bottomLeft.x * width, y: card.bottomLeft.y * height),
    "inputBottomRight": CIVector(x: card.bottomRight.x * width, y: card.bottomRight.y * height),
  ])
  guard corrected.extent.width > 0, corrected.extent.height > 0 else { return nil }
  return replayPerspectiveContext.createCGImage(corrected, from: corrected.extent)
}

func fullFrameCorners(_ image: CGImage) -> [ReplayPoint] {
  [
    ReplayPoint(x: 0, y: 0), ReplayPoint(x: Double(image.width), y: 0),
    ReplayPoint(x: Double(image.width), y: Double(image.height)), ReplayPoint(x: 0, y: Double(image.height)),
  ]
}

func mirrorReplayLine(_ line: ReplayLine, width: Double, height: Double) -> ReplayLine {
  ReplayLine(
    text: line.text,
    x: width - line.x - line.width,
    y: height - line.y - line.height,
    width: line.width,
    height: line.height,
    angle: line.angle + 180,
    confidence: line.confidence,
    foilStar: line.foilStar
  )
}

func replay(_ url: URL, spec: ReplaySpec) throws -> ReplayRecord? {
  guard let (image, data) = loadCGImage(url) else { return nil }
  let aspect = CGFloat(spec.cardAspect)
  var card: VNRectangleObservation?
  var detections: [ReplayDetection] = []
  var acceptedCount = 0
  var orientationName = "up"

  if spec.mode == "crop" {
    // why: a pre-cropped card fills its frame, so detection is skipped and the crop is the card.
    let (lines, bottomLines) = try readFullCardBands(image, spec: spec)
    let hashes = fullCardHashes(image, spec: spec)
    return ReplayRecord(
      profile: spec.profile,
      image: sha256Hex(data),
      width: Double(image.width),
      height: Double(image.height),
      orientation: "crop",
      detections: [],
      acceptedDetections: 1,
      cardCorners: fullFrameCorners(image),
      lines: lines,
      bottomLines: bottomLines,
      artHash: hashes.artHash,
      signature: hashes.signature,
      energy: spec.profile == "pokemon_tcg" ? energyImageSample(image) : nil
    )
  }

  if spec.mode == "rectify" {
    let (found, described, accepted) = try detectCard(image, orientation: .up, aspect: aspect)
    guard let found, let rectified = rectifyCard(image, found) else {
      let fallbackLines = try recognize(
        image,
        gray: imageGray(image),
        orientation: .up,
        region: CGRect(x: 0, y: 0, width: 1, height: 1),
        level: .fast
      )
      return ReplayRecord(
        profile: spec.profile,
        image: sha256Hex(data),
        rescue: nil,
        width: Double(image.width),
        height: Double(image.height),
        orientation: "up",
        detections: described,
        acceptedDetections: accepted,
        cardCorners: nil,
        lines: fallbackLines,
        bottomLines: [],
        artHash: nil,
        signature: nil
      )
    }
    let sourceCardCorners = [found.topLeft, found.topRight, found.bottomRight, found.bottomLeft].map {
      replayPoint($0, width: Double(image.width), height: Double(image.height))
    }
    let (directLines, directBottom) = try readFullCardBands(rectified, spec: spec)
    var lines = directLines
    var bottomLines = directBottom
    var rescue: String?
    var hashImage = rectified
    if lines.isEmpty && bottomLines.isEmpty, let rotated = rotate180(rectified) {
      let (rotatedLines, rotatedBottom) = try readFullCardBands(rotated, spec: spec)
      if !rotatedLines.isEmpty || !rotatedBottom.isEmpty {
        let width = Double(rectified.width)
        let height = Double(rectified.height)
        lines = rotatedLines.map { mirrorReplayLine($0, width: width, height: height) }
        bottomLines = rotatedBottom.map { mirrorReplayLine($0, width: width, height: height) }
        rescue = "flip"
        hashImage = rotated
      }
    }
    let hashes = fullCardHashes(hashImage, spec: spec)
    return ReplayRecord(
      profile: spec.profile,
      image: sha256Hex(data),
      rescue: rescue,
      width: Double(rectified.width),
      height: Double(rectified.height),
      orientation: "crop",
      detections: [],
      acceptedDetections: 1,
      cardCorners: fullFrameCorners(rectified),
      sourceCorners: sourceCardCorners,
      lines: lines,
      bottomLines: bottomLines,
      artHash: hashes.artHash,
      signature: hashes.signature,
      energy: spec.profile == "pokemon_tcg" ? energyImageSample(hashImage) : nil,
      regionColors: colorRegionSample(image, card: found, spec: spec)
    )
  }

  // why: a stored photo is upright, but one taken with the phone sideways is rotated. Each
  // candidate is normalized to upright first, so detection, OCR geometry, aspect scoring, and
  // gray sampling all work in one pixel space instead of mixing raw and oriented dimensions.
  var uprights: [(name: String, image: CGImage)] = [("up", image)]
  let ciContext = CIContext()
  for (name, orientation) in [("right", CGImagePropertyOrientation.right), ("left", CGImagePropertyOrientation.left), ("down", CGImagePropertyOrientation.down)] {
    let upright = CIImage(cgImage: image).oriented(orientation)
    if let rendered = ciContext.createCGImage(upright, from: upright.extent) {
      uprights.append((name, rendered))
    }
  }
  var bestFit: (card: VNRectangleObservation, score: CGFloat, accepted: Int, detections: [ReplayDetection], name: String, image: CGImage)?
  var upDetections: [ReplayDetection] = []
  var upAccepted = 0
  for (name, upright) in uprights {
    let (found, described, accepted) = try detectCard(upright, orientation: .up, aspect: aspect)
    if name == "up" {
      upDetections = described
      upAccepted = accepted
    }
    if let found {
      let score = abs(widthOverHeight(found, width: upright.width, height: upright.height) - aspect)
      if bestFit == nil || score < bestFit!.score {
        bestFit = (found, score, accepted, described, name, upright)
      }
    }
  }
  var workingImage = image
  if let bestFit {
    card = bestFit.card
    detections = bestFit.detections
    acceptedCount = bestFit.accepted
    orientationName = bestFit.name
    workingImage = bestFit.image
  } else {
    detections = upDetections
    acceptedCount = upAccepted
    orientationName = "up"
  }
  guard let card else {
    let fallbackLines = try recognize(
      workingImage,
      gray: imageGray(workingImage),
      orientation: .up,
      region: CGRect(x: 0, y: 0, width: 1, height: 1),
      level: .fast
    )
    return ReplayRecord(
      profile: spec.profile,
      image: sha256Hex(data),
      rescue: nil,
      width: Double(workingImage.width),
      height: Double(workingImage.height),
      orientation: orientationName,
      detections: detections,
      acceptedDetections: acceptedCount,
      cardCorners: nil,
      lines: fallbackLines,
      bottomLines: [],
      artHash: nil,
      signature: nil
    )
  }

  let gray = imageGray(workingImage)
  let bands = parseReplayBands(spec.bands)
  var lines: [ReplayLine] = []
  var bottomLines: [ReplayLine] = []
  var hashedArt: String?
  var signature: String?
  var energy: [String: String]?
  var rescue: String?
  if spec.profile == "pokemon_tcg" {
    if let gray {
      signature = faceSignature(
        topLeft: card.topLeft,
        topRight: card.topRight,
        bottomLeft: card.bottomLeft,
        bottomRight: card.bottomRight,
        lumaAt: lumaSampler(gray)
      )
    }
    energy = energyImageSample(
      workingImage,
      corners: (card.topLeft, card.topRight, card.bottomLeft, card.bottomRight)
    )
  }
  func readBands(
    _ image: CGImage,
    _ gray: GrayImage?,
    _ corners: (topLeft: CGPoint, topRight: CGPoint, bottomLeft: CGPoint, bottomRight: CGPoint),
    orientation: CGImagePropertyOrientation
  ) throws -> ([ReplayLine], [ReplayLine]) {
    var lines: [ReplayLine] = []
    var bottomLines: [ReplayLine] = []
    for (index, band) in bands.enumerated() {
      let region = ocrBandRegion(
        topLeft: corners.topLeft,
        topRight: corners.topRight,
        bottomLeft: corners.bottomLeft,
        bottomRight: corners.bottomRight,
        band: band,
        margin: replayReadMargin
      )
      let fastByDefault = index == 0
      let useFast = (band.level ?? (fastByDefault ? .fast : .accurate)) == .fast
      let allowAccurateFallback = band.fallback ?? fastByDefault
      var bandLines = try recognize(
        image,
        gray: gray,
        orientation: orientation,
        region: region,
        level: useFast ? .fast : .accurate,
        languages: band.languages
      )
      if useFast && allowAccurateFallback {
        let bestConfidence = bandLines.map(\.confidence).max() ?? 0
        if bandLines.isEmpty || bestConfidence < Double(replayFastConfidenceFloor) {
          bandLines = try recognize(
            image,
            gray: gray,
            orientation: orientation,
            region: region,
            level: .accurate,
            languages: band.languages
          )
        }
      }
      if index == 0 {
        lines = bandLines
      } else {
        bottomLines.append(contentsOf: bandLines)
      }
    }
    return (lines, bottomLines)
  }
  (lines, bottomLines) = try readBands(
    workingImage,
    gray,
    (card.topLeft, card.topRight, card.bottomLeft, card.bottomRight),
    orientation: .up
  )
  // why: Vision's rectangle does not know text orientation, so a card detected upside down reads
  // empty bands. This rescue retries once against the working image rotated 180 degrees and
  // mirrors the text back into the working image's coordinates; it is a rescue, not app parity.
  if lines.isEmpty && bottomLines.isEmpty {
    if let rotated = rotate180(workingImage) {
      let rotatedCard = mirroredCorners(card)
      let rotatedGray = imageGray(rotated)
      let (rotatedLines, rotatedBottom) = try readBands(rotated, rotatedGray, rotatedCard, orientation: .up)
      let width = Double(workingImage.width)
      let height = Double(workingImage.height)
      func mirrorLine(_ line: ReplayLine) -> ReplayLine {
        ReplayLine(
          text: line.text,
          x: width - line.x - line.width,
          y: height - line.y - line.height,
          width: line.width,
          height: line.height,
          angle: line.angle + 180,
          confidence: line.confidence,
          foilStar: line.foilStar
        )
      }
      lines = rotatedLines.map(mirrorLine)
      bottomLines = rotatedBottom.map(mirrorLine)
      if let artBand = parseArtBand(spec.artBand), let rotatedGray {
        hashedArt = artHash(
          band: artBand,
          topLeft: rotatedCard.topLeft,
          topRight: rotatedCard.topRight,
          bottomLeft: rotatedCard.bottomLeft,
          bottomRight: rotatedCard.bottomRight,
          lumaAt: lumaSampler(rotatedGray)
        )
      }
      if !lines.isEmpty || !bottomLines.isEmpty {
        rescue = "flip"
        if spec.profile == "pokemon_tcg" {
          if let rotatedGray {
            signature = faceSignature(
              topLeft: rotatedCard.topLeft,
              topRight: rotatedCard.topRight,
              bottomLeft: rotatedCard.bottomLeft,
              bottomRight: rotatedCard.bottomRight,
              lumaAt: lumaSampler(rotatedGray)
            )
          }
          energy = energyImageSample(rotated, corners: rotatedCard)
        }
      }
    }
  }
  if hashedArt == nil, let artBand = parseArtBand(spec.artBand), let gray {
    hashedArt = artHash(
      band: artBand,
      topLeft: card.topLeft,
      topRight: card.topRight,
      bottomLeft: card.bottomLeft,
      bottomRight: card.bottomRight,
      lumaAt: lumaSampler(gray)
    )
  }
  return ReplayRecord(
    profile: spec.profile,
    image: sha256Hex(data),
    rescue: rescue,
    width: Double(workingImage.width),
    height: Double(workingImage.height),
    orientation: orientationName,
    detections: detections,
    acceptedDetections: acceptedCount,
    cardCorners: [card.topLeft, card.topRight, card.bottomRight, card.bottomLeft].map {
      replayPoint($0, width: Double(workingImage.width), height: Double(workingImage.height))
    },
    lines: lines,
    bottomLines: bottomLines,
    artHash: hashedArt,
    signature: signature,
    energy: energy,
    regionColors: colorRegionSample(workingImage, card: card, spec: spec)
  )
}

func lumaSampler(_ gray: (bytes: [UInt8], width: Int, height: Int)) -> (CGFloat, CGFloat) -> Int {
  let (bytes, width, height) = gray
  return { vx, vy in
    let bx = max(0, min(width - 1, Int((vx * CGFloat(width - 1)).rounded())))
    let by = max(0, min(height - 1, Int(((1 - vy) * CGFloat(height - 1)).rounded())))
    return Int(bytes[by * width + bx])
  }
}

func rotate180(_ image: CGImage) -> CGImage? {
  let width = image.width
  let height = image.height
  guard let context = CGContext(
    data: nil,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: image.colorSpace ?? CGColorSpaceCreateDeviceRGB(),
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  ) else { return nil }
  context.translateBy(x: CGFloat(width), y: CGFloat(height))
  context.rotate(by: .pi)
  context.draw(image, in: CGRect(x: 0, y: 0, width: CGFloat(width), height: CGFloat(height)))
  return context.makeImage()
}

func mirroredCorners(
  _ card: VNRectangleObservation
) -> (topLeft: CGPoint, topRight: CGPoint, bottomLeft: CGPoint, bottomRight: CGPoint) {
  func mirror(_ point: CGPoint) -> CGPoint { CGPoint(x: 1 - point.x, y: 1 - point.y) }
  return (
    mirror(card.bottomRight), mirror(card.bottomLeft), mirror(card.topRight), mirror(card.topLeft)
  )
}

func replayMain() {
  var arguments = Array(CommandLine.arguments.dropFirst())
  var specRaw: String?
  var output: String?
  var paths: [String] = []
  while let argument = arguments.first {
    arguments.removeFirst()
    switch argument {
    case "--spec":
      guard let value = arguments.first else {
        fputs("usage: CardPhotoReplay --spec <json> --out <jsonl> <dir-or-file...>\n", stderr)
        exit(2)
      }
      specRaw = value
      arguments.removeFirst()
    case "--out":
      guard let value = arguments.first else {
        fputs("usage: CardPhotoReplay --spec <json> --out <jsonl> <dir-or-file...>\n", stderr)
        exit(2)
      }
      output = value
      arguments.removeFirst()
    default: paths.append(argument)
    }
  }
    guard let specRaw, let output, !paths.isEmpty else {
      fputs("usage: CardPhotoReplay --spec <json> --out <jsonl> <dir-or-file...>\n", stderr)
      exit(2)
    }
    guard let specData = specRaw.data(using: .utf8),
          let spec = try? JSONDecoder().decode(ReplaySpec.self, from: specData)
    else {
      fputs("bad --spec\n", stderr)
      exit(2)
    }
    replayFoilMatcher = FoilMatcher.make(languages: spec.foilLanguages ?? defaultFoilLanguages)
    var urls: [URL] = []
    for path in paths {
      let url = URL(fileURLWithPath: path)
      var isDirectory: ObjCBool = false
      if FileManager.default.fileExists(atPath: path, isDirectory: &isDirectory), isDirectory.boolValue {
        let children: [URL]
        do {
          children = try FileManager.default.contentsOfDirectory(
            at: url,
            includingPropertiesForKeys: nil
          )
        } catch {
          fputs("cannot list \(path): \(error)\n", stderr)
          exit(2)
        }
        urls.append(contentsOf: children.filter {
          ["jpg", "jpeg", "png"].contains($0.pathExtension.lowercased())
        })
      } else {
        urls.append(url)
      }
    }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    guard let handle = FileHandle(forWritingAtPath: output) ?? {
      FileManager.default.createFile(atPath: output, contents: nil)
      return FileHandle(forWritingAtPath: output)
    }() else {
      fputs("cannot open \(output)\n", stderr)
      exit(2)
    }
    defer { try? handle.close() }
    do {
      try handle.truncate(atOffset: 0)
    } catch {
      fputs("cannot truncate \(output): \(error)\n", stderr)
      exit(2)
    }
    var failures = 0
    for url in urls.sorted(by: { $0.standardizedFileURL.path < $1.standardizedFileURL.path }) {
      do {
        guard let record = try replay(url, spec: spec),
              let line = try? encoder.encode(record)
        else {
          fputs("skip \(url.path)\n", stderr)
          failures += 1
          continue
        }
        handle.write(line)
        handle.write(Data("\n".utf8))
      } catch {
        fputs("fail \(url.path): \(error)\n", stderr)
        failures += 1
      }
    }
    if failures > 0 { exit(1) }
}

replayMain()
