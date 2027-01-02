import AVFoundation
import ExpoModulesCore
import Vision

// why: reading text is most of the phone's work, so reads slow down as it heats up, and the
// camera runs at the rate frames are read rather than 30 fps.
private let cameraFramesPerSecond: Int32 = 15
private func secondsBetweenReads(_ state: ProcessInfo.ThermalState) -> TimeInterval {
  switch state {
  case .nominal: 0.12
  case .fair: 0.18
  case .serious: 0.28
  default: 0.45
  }
}
// why: hiding the outline the moment one read misses the card makes it flicker on a steady card,
// but reads slow down when the phone is hot, so a count of misses would leave it up too long.
private let loseCardAfter: TimeInterval = 0.5
// why: a little room around the outline keeps a name that touches the card's edge whole.
private let readMargin: CGFloat = 0.03
// why: rejects the art box, the text box, and cards only partly in view.
private let defaultMinCardShareOfGuide: CGFloat = 0.4
private let maxDisplayZoom: CGFloat = 5.0
// why: an MTG card is 63x88. The area inside its border and a stack with a card peeking out
// are also card-like rectangles, but their shapes are further from it than a sleeve's.
private let cardAspectTolerance: CGFloat = 0.07
private let maxCornerSkew: CGFloat = 20
// why: Vision's document finder often stops at the frame printed inside a card's black border.
private let documentGrowth: CGFloat = 1.05
private let fastConfidenceFloor: Float = 0.65
private let sigCols = 16
private let sigRows = 22
private let defaultFoilLanguages = [
  "EN", "JA", "JP", "FR", "DE", "IT", "ES", "PT", "KO", "RU",
  "ZHS", "ZHT", "PH", "QYA", "GRC", "LA", "SA", "HE",
]
private let baseIgnoredSetTokens: Set<String> = [
  "TM", "WOTC", "LLC", "INC", "USA", "CBS", "THE", "AND", "FOR", "ALL",
]

private struct FoilMatcher {
  let regex: NSRegularExpression?
  let ignoredTokens: Set<String>

  static func make(languages: [String]) -> FoilMatcher {
    var unique: Set<String> = []
    for raw in languages {
      let code = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      let validLength = code.count >= 2 && code.count <= 4
      let validChars = code.allSatisfy { ch in ch.isASCII && (ch.isUppercase || ch.isNumber) }
      if validLength && validChars {
        unique.insert(code)
      }
    }
    let cleaned = unique.sorted { a, b in
      a.count != b.count ? a.count > b.count : a < b
    }
    let codes = cleaned.isEmpty ? defaultFoilLanguages : cleaned
    let alternation = codes.joined(separator: "|")
    let pattern = "\\b([A-Z0-9]{3,5})(\\s*[^A-Z0-9\\s]?\\s*)(\(alternation))(?:\\b|(?=[A-Z]))"
    return FoilMatcher(
      regex: try? NSRegularExpression(pattern: pattern),
      ignoredTokens: baseIgnoredSetTokens.union(codes)
    )
  }
}

private enum Rejection: String {
  case shape, position, size
}

/// A card's corners in Vision's normalized coordinates.
struct CardQuad {
  let topLeft: CGPoint
  let topRight: CGPoint
  let bottomRight: CGPoint
  let bottomLeft: CGPoint

  var corners: [CGPoint] { [topLeft, topRight, bottomRight, bottomLeft] }
}

extension CardQuad {
  fileprivate init(_ observation: VNRectangleObservation) {
    self.init(
      topLeft: observation.topLeft, topRight: observation.topRight,
      bottomRight: observation.bottomRight, bottomLeft: observation.bottomLeft)
  }
}

class CardTextCameraView: ExpoView, AVCaptureVideoDataOutputSampleBufferDelegate {
  let onText = EventDispatcher()
  let onCapabilities = EventDispatcher()
  var active = false {
    didSet {
      if !active {
        acquisitionTimer.reset()
      }
    }
  }
  var guide: CGRect?
  private let acquisitionTimer = CardAcquisitionTimer()

  private let session = AVCaptureSession()
  private let previewLayer: AVCaptureVideoPreviewLayer
  private let outline = CAShapeLayer()
  private let frames = DispatchQueue(label: "card-text-camera.frames")
  private let reads = DispatchQueue(label: "card-text-camera.reads")
  private var device: AVCaptureDevice?
  private var windowVisible = false
  private var torchEnabled = false
  private var explicitTorchLevel: Double?
  private var displayZoom: CGFloat = 1.0
  private var baseZoomFactor: CGFloat = 1.0
  private var lastCapabilities: [String: Any]?
  private var minCardShare: CGFloat = defaultMinCardShareOfGuide
  private var cardAspect: CGFloat = defaultCardAspect
  private var ocrBands: [OcrBand] = defaultOcrBands
  private var artBand: OcrBand?
  private var faceSignatures = true
  private var energySymbols = false
  private var matcherFiles: CardMatcher.Files?
  private var matcher: CardMatcher?
  private var readsPicture = true
  private var readEvery: TimeInterval = 0
  private var sameCard: SameCardReference?
  private var edgeModelFile: CardEdgeModel.File?
  private var edgeModel: CardEdgeModel?
  private var matcherReady = false
  private var colorColumns = 0
  private var colorRows = 0
  private let matching = DispatchQueue(label: "expo.modules.cardtextreader.matching", qos: .userInitiated)
  private var colorRegions: [ColorRegion] = []
  private var accurateFallback = false
  private var foilMatcher = FoilMatcher.make(languages: defaultFoilLanguages)
  private var bulkMode = false
  private var acceptedToken = 0
  private var waitingForSwap = false
  private var sawMotion = false
  private var stableFrames = 0
  private var pendingSceneChanged = false
  private var acceptedSignature: [UInt8]?
  private var lastSignature: [UInt8]?
  private var reading = false
  private var lastFrameAt = Date.distantPast
  private var lastFallbackProbeAt = Date.distantPast
  private var motionStartedAt = Date.distantPast
  private var lastCardAt = Date.distantPast
  private var outlined = false
  private var viewSize = CGSize.zero
  private var imageSize = CGSize(width: 1080, height: 1920)
  private var captureOptions: CardCaptureOptions?
  private var recorder: CardScanRecorder?
  private var backgroundObserver: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    previewLayer = AVCaptureVideoPreviewLayer(session: session)
    super.init(appContext: appContext)
    previewLayer.videoGravity = .resizeAspectFill
    layer.addSublayer(previewLayer)
    outline.fillColor = nil
    outline.strokeColor = UIColor.systemGreen.cgColor
    outline.lineWidth = 3
    outline.lineJoin = .round
    layer.addSublayer(outline)
    frames.async { [weak self] in self?.configure() }
    // why: iOS stops the video encoder in the background, so the video ends there and a new one starts on return.
    backgroundObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: nil
    ) { [weak self] _ in
      self?.frames.async { [weak self] in self?.recorder?.finish() }
    }
  }

  deinit {
    if let backgroundObserver { NotificationCenter.default.removeObserver(backgroundObserver) }
    recorder?.finish()
  }

  func setCapture(_ raw: [String: Any]?) {
    let options = CardCaptureOptions(raw)
    frames.async { [weak self] in
      guard let self, options != self.captureOptions else { return }
      self.captureOptions = options
      self.recorder?.finish()
      self.recorder = options.map(CardScanRecorder.init)
    }
  }

  func setGuide(_ rect: CGRect?) {
    frames.async { [weak self] in
      self?.guide = rect
      self?.applyFocusPoint()
    }
  }

  func setTorch(_ on: Bool) {
    frames.async { [weak self] in
      guard let self else { return }
      self.torchEnabled = on
      self.applyTorch()
    }
  }

  func setTorchLevel(_ level: Double?) {
    frames.async { [weak self] in
      guard let self else { return }
      self.explicitTorchLevel = level
      self.applyTorch()
    }
  }

  func setZoom(_ zoom: Double) {
    frames.async { [weak self] in
      guard let self, zoom.isFinite else { return }
      self.displayZoom = CGFloat(zoom)
      self.applyZoom()
    }
  }

  func setFoilLanguages(_ languages: [String]?) {
    let matcher = FoilMatcher.make(languages: languages ?? defaultFoilLanguages)
    frames.async { [weak self] in
      self?.foilMatcher = matcher
    }
  }

  func setMinCardShare(_ share: Double?) {
    frames.async { [weak self] in
      guard let self else { return }
      if let share, share.isFinite {
        self.minCardShare = CGFloat(min(0.9, max(0.05, share)))
      } else {
        self.minCardShare = defaultMinCardShareOfGuide
      }
    }
  }

  func setCardAspect(_ aspect: Double?) {
    frames.async { [weak self] in
      guard let self else { return }
      if let aspect, aspect.isFinite, aspect >= 0.5, aspect <= 1 {
        self.cardAspect = CGFloat(aspect)
      } else {
        self.cardAspect = defaultCardAspect
      }
    }
  }

  func setOcrBands(_ raw: [[String: Any]]?) {
    let bands = parseOcrBands(raw) ?? defaultOcrBands
    frames.async { [weak self] in
      self?.ocrBands = bands
      self?.acquisitionTimer.reset()
    }
  }

  func setArtBand(_ raw: [String: Double]?) {
    let band = parseArtBand(raw)
    frames.async { [weak self] in
      self?.artBand = band
    }
  }

  func setFaceSignatures(_ enabled: Bool) {
    frames.async { [weak self] in
      self?.faceSignatures = enabled
    }
  }

  func setEnergySymbols(_ enabled: Bool) {
    frames.async { [weak self] in
      self?.energySymbols = enabled
    }
  }

  func setColorRegions(_ raw: [[String: Any]]?) {
    let regions = parseColorRegions(raw)
    frames.async { [weak self] in
      self?.colorRegions = regions
    }
  }

  func setAccurateFallback(_ enabled: Bool) {
    frames.async { [weak self] in
      self?.accurateFallback = enabled
    }
  }

  func setScanMode(_ mode: String) {
    frames.async { [weak self] in
      self?.bulkMode = (mode == "bulk")
    }
  }

  func setAcceptedToken(_ token: Int) {
    frames.async { [weak self] in
      guard let self, token > self.acceptedToken else { return }
      self.acceptedToken = token
      self.acquisitionTimer.reset()
      self.acceptedSignature = self.lastSignature
      self.waitingForSwap = self.acceptedSignature != nil
      self.sawMotion = false
      self.stableFrames = 0
      self.motionStartedAt = Date.distantPast
      self.lastFallbackProbeAt = Date()
    }
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    previewLayer.frame = bounds
    outline.frame = bounds
    let size = bounds.size
    frames.async { [weak self] in
      self?.viewSize = size
      self?.applyFocusPoint()
    }
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    let visible = window != nil
    frames.async { [weak self] in
      guard let self else { return }
      self.windowVisible = visible
      if visible {
        if !self.session.isRunning {
          self.session.startRunning()
        }
        self.applyZoom()
        self.applyTorch()
        if let capabilities = self.lastCapabilities {
          DispatchQueue.main.async { [weak self] in self?.onCapabilities(capabilities) }
        }
      } else if self.session.isRunning {
        self.acquisitionTimer.reset()
        self.applyTorch()
        self.session.stopRunning()
        self.recorder?.finish()
      }
    }
  }

  private func pickBackCamera() -> AVCaptureDevice? {
    // why: triple/dual-wide virtual cameras auto-switch to macro when holding a card close.
    return AVCaptureDevice.default(.builtInTripleCamera, for: .video, position: .back)
      ?? AVCaptureDevice.default(.builtInDualWideCamera, for: .video, position: .back)
      ?? AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back)
  }

  private func clampedRawZoom(for display: CGFloat, camera: AVCaptureDevice) -> CGFloat {
    let minRaw = max(camera.minAvailableVideoZoomFactor, baseZoomFactor * 0.5)
    let maxRaw = min(camera.maxAvailableVideoZoomFactor, baseZoomFactor * maxDisplayZoom)
    return min(maxRaw, max(minRaw, display * baseZoomFactor))
  }

  private func buildCapabilities(for camera: AVCaptureDevice, hasUltraWide: Bool, switchOvers: [CGFloat]) -> [String: Any] {
    let minRaw = max(camera.minAvailableVideoZoomFactor, baseZoomFactor * 0.5)
    let maxRaw = min(camera.maxAvailableVideoZoomFactor, baseZoomFactor * maxDisplayZoom)
    let minDisplay = (Double(minRaw / baseZoomFactor) * 100).rounded() / 100
    let maxDisplay = (Double(maxRaw / baseZoomFactor) * 100).rounded() / 100
    var presets: [Double] = [1.0]
    if maxDisplay >= 2.0 { presets.append(2.0) }
    let teleSwitchOvers = hasUltraWide ? Array(switchOvers.dropFirst()) : switchOvers
    let opticalTele = teleSwitchOvers
      .map { Double($0 / baseZoomFactor) }
      .first { $0 >= 2.5 && $0 <= min(4.0, maxDisplay) }
    if let tele = opticalTele {
      let rounded = (tele * 2).rounded() / 2
      if !presets.contains(rounded) { presets.append(rounded) }
    } else if maxDisplay >= 3.0 {
      presets.append(3.0)
    }
    return [
      "minZoom": minDisplay,
      "maxZoom": maxDisplay,
      "zoomPresets": presets.sorted(),
      "hasTorch": camera.hasTorch,
      "torchLevels": camera.hasTorch ? 4 : 0,
      "nativeScan": 2,
    ]
  }

  private func configure() {
    guard
      let camera = pickBackCamera(),
      let input = try? AVCaptureDeviceInput(device: camera)
    else { return }
    device = camera
    let hasUltraWide =
      camera.deviceType == .builtInTripleCamera || camera.deviceType == .builtInDualWideCamera
    let switchOvers = camera.virtualDeviceSwitchOverVideoZoomFactors.map { CGFloat($0.doubleValue) }
    // why: triple/dual-wide virtual cameras start at 1.0 = 0.5x ultra-wide; the first switchover is the 1x main wide lens.
    baseZoomFactor = max(1.0, hasUltraWide ? (switchOvers.first ?? 2.0) : 1.0)
    let capabilities = buildCapabilities(for: camera, hasUltraWide: hasUltraWide, switchOvers: switchOvers)
    lastCapabilities = capabilities

    let output = AVCaptureVideoDataOutput()
    output.alwaysDiscardsLateVideoFrames = true
    output.setSampleBufferDelegate(self, queue: frames)
    session.beginConfiguration()
    session.sessionPreset = .hd1920x1080
    if session.canAddInput(input) { session.addInput(input) }
    if session.canAddOutput(output) { session.addOutput(output) }
    if (try? camera.lockForConfiguration()) != nil {
      camera.activeVideoMinFrameDuration = CMTime(value: 1, timescale: cameraFramesPerSecond)
      camera.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: cameraFramesPerSecond)
      camera.videoZoomFactor = clampedRawZoom(for: displayZoom, camera: camera)
      if camera.isFocusModeSupported(.continuousAutoFocus) {
        camera.focusMode = .continuousAutoFocus
      }
      if camera.isExposureModeSupported(.continuousAutoExposure) {
        camera.exposureMode = .continuousAutoExposure
      }
      camera.unlockForConfiguration()
    }
    session.commitConfiguration()
    applyFocusPoint()
    DispatchQueue.main.async { [weak self] in self?.onCapabilities(capabilities) }
    if windowVisible {
      session.startRunning()
      applyZoom()
      applyTorch()
    }
  }

  private func applyZoom() {
    guard let camera = device else { return }
    let target = clampedRawZoom(for: displayZoom, camera: camera)
    if (try? camera.lockForConfiguration()) != nil {
      camera.videoZoomFactor = target
      camera.unlockForConfiguration()
    }
  }

  private func applyTorch() {
    guard let camera = device, camera.hasTorch else { return }
    let requested = explicitTorchLevel ?? (torchEnabled ? 1.0 : 0.0)
    let level = windowVisible ? requested : 0.0
    if (try? camera.lockForConfiguration()) != nil {
      if level <= 0.001 {
        if camera.isTorchModeSupported(.off) {
          camera.torchMode = .off
        }
      } else {
        let clamped = min(AVCaptureDevice.maxAvailableTorchLevel, max(0.01, Float(level)))
        if (try? camera.setTorchModeOn(level: clamped)) == nil, camera.isTorchModeSupported(.on) {
          camera.torchMode = .on
        }
      }
      camera.unlockForConfiguration()
    }
  }

  private func applyFocusPoint() {
    guard let guide, viewSize.width > 0, viewSize.height > 0 else { return }
    let layerPoint = CGPoint(x: guide.midX, y: guide.midY)
    DispatchQueue.main.async { [weak self] in
      guard let self, self.previewLayer.bounds.width > 0, self.previewLayer.bounds.height > 0 else { return }
      let converted = self.previewLayer.captureDevicePointConverted(fromLayerPoint: layerPoint)
      let point = CGPoint(
        x: min(1.0, max(0.0, converted.x)),
        y: min(1.0, max(0.0, converted.y))
      )
      self.frames.async { [weak self] in
        guard let camera = self?.device else { return }
        if (try? camera.lockForConfiguration()) != nil {
          if camera.isFocusPointOfInterestSupported {
            camera.focusPointOfInterest = point
            if camera.isFocusModeSupported(.continuousAutoFocus) {
              camera.focusMode = .continuousAutoFocus
            }
          }
          if camera.isExposurePointOfInterestSupported {
            camera.exposurePointOfInterest = point
            if camera.isExposureModeSupported(.continuousAutoExposure) {
              camera.exposureMode = .continuousAutoExposure
            }
          }
          camera.unlockForConfiguration()
        }
      }
    }
  }

  func captureOutput(
    _ output: AVCaptureOutput,
    didOutput sampleBuffer: CMSampleBuffer,
    from connection: AVCaptureConnection
  ) {
    guard active, let buffer = CMSampleBufferGetImageBuffer(sampleBuffer) else {
      if outlined { lose() }
      return
    }
    recorder?.append(sampleBuffer)
    let thermalState = ProcessInfo.processInfo.thermalState
    let frameAt = Date()
    guard !reading,
      frameAt.timeIntervalSince(lastFrameAt) >= max(readEvery, secondsBetweenReads(thermalState))
    else { return }
    lastFrameAt = frameAt
    // why: the back camera delivers landscape buffers; the scanner is locked to portrait,
    // so `.right` makes Vision read them upright and swaps width and height.
    imageSize = CGSize(width: CVPixelBufferGetHeight(buffer), height: CVPixelBufferGetWidth(buffer))

    let signature = sampleLumaSignature(buffer)
    if bulkMode, waitingForSwap, let accepted = acceptedSignature, let current = signature {
      let motionThreshold: Double = 14.0
      let settleThreshold: Double = 14.0
      let neededStable = 2
      let diffFromAccepted = meanAbsDiff(current, accepted)
      let now = Date()
      if !sawMotion {
        if diffFromAccepted < motionThreshold {
          lastSignature = current
          if now.timeIntervalSince(lastFallbackProbeAt) >= 0.6 {
            lastFallbackProbeAt = now
          } else {
            return
          }
        } else {
          sawMotion = true
          stableFrames = 0
          motionStartedAt = now
          lastSignature = current
          return
        }
      } else {
        let frameDiff = lastSignature.map { meanAbsDiff(current, $0) } ?? 255.0
        lastSignature = current
        if frameDiff < settleThreshold {
          stableFrames += 1
          if stableFrames >= neededStable {
            waitingForSwap = false
            sawMotion = false
            stableFrames = 0
            pendingSceneChanged = true
          } else if now.timeIntervalSince(motionStartedAt) >= 0.45 {
            waitingForSwap = false
            sawMotion = false
            stableFrames = 0
            pendingSceneChanged = true
          } else {
            return
          }
        } else if now.timeIntervalSince(motionStartedAt) >= 0.45 {
          waitingForSwap = false
          sawMotion = false
          stableFrames = 0
          pendingSceneChanged = true
        } else {
          stableFrames = 0
          return
        }
      }
    } else if let current = signature {
      waitingForSwap = false
      sawMotion = false
      stableFrames = 0
      lastSignature = current
    }

    reading = true
    let capture = recorder?.note(buffer, sample: sampleBuffer)
    let sceneChanged = pendingSceneChanged
    pendingSceneChanged = false
    let aspect = cardAspect
    let bands = ocrBands
    let hashedBand = artBand
    let includeFaceSignatures = faceSignatures
    let includeEnergy = energySymbols
    let watch = matcherReady ? sameCard : nil
    let includePicture = readsPicture || watch != nil
    let watchColumns = colorColumns
    let watchRows = colorRows
    let regions = colorRegions
    let frameStartMs = ProcessInfo.processInfo.systemUptime * 1000.0
    let cycleId = acquisitionTimer.beginFrame(
      atMs: frameStartMs,
      sceneChanged: sceneChanged,
      bandCount: bands.count
    )
    // why: looking for the card only on the frames that are read keeps the phone from heating up.
    let (card, rectangles) = detect(buffer, aspect: aspect)
    show(card)
    let outlineResult = card != nil
      ? acquisitionTimer.recordOutline(
        cycleId: cycleId,
        atMs: ProcessInfo.processInfo.systemUptime * 1000.0,
        bandCount: bands.count
      )
      : (cycleId: cycleId, firstOutlineMs: nil)
    let effectiveCycleId = outlineResult.cycleId
    let newlyLatchedOutlineMs = outlineResult.firstOutlineMs
    let size = imageSize
    let matcher = foilMatcher
    let useAccurateFallback = accurateFallback
    let detection: [String: Any] = [
      "rectangles": rectangles, "thermal": heat(thermalState),
    ]
    reads.async { [weak self] in
      self?.read(
        buffer,
        size: size,
        card: card,
        detection: detection,
        sceneChanged: sceneChanged,
        foilMatcher: matcher,
        accurateFallback: useAccurateFallback,
        bands: bands,
        artBand: hashedBand,
        faceSignatures: includeFaceSignatures,
        energySymbols: includeEnergy,
        readsPicture: includePicture,
        sameCard: watch,
        colorColumns: watchColumns,
        colorRows: watchRows,
        colorRegions: regions,
        startedAtMs: frameStartMs,
        cycleId: effectiveCycleId,
        newlyLatchedOutlineMs: newlyLatchedOutlineMs,
        capture: capture
      )
      self?.frames.async { self?.reading = false }
    }
  }

  func setScanModel(_ files: CardMatcher.Files?) {
    matching.async { [weak self] in
      guard let self, self.matcherFiles != files else { return }
      self.matcherFiles = files
      if files.map({ self.matcher?.adopt($0) ?? false }) != true {
        self.matcher = files.flatMap(CardMatcher.init)
        if let files { _ = CardPicturesFile.at(files.cards) }
        self.prepareNeuralModel()
      }
      let ready = self.matcher != nil
      let columns = files?.colorColumns ?? 0
      let rows = files?.colorRows ?? 0
      self.frames.async { [weak self] in
        self?.matcherReady = ready
        self?.colorColumns = columns
        self?.colorRows = rows
      }
    }
  }

  /// why: preparing the Neural Engine takes seconds, so cards are matched on the CPU until it's ready.
  private func prepareNeuralModel() {
    guard let matcher, let coreMl = matcher.files.coreMl else { return }
    let model = matcher.files.model
    DispatchQueue.global(qos: .utility).async { [weak self, weak matcher] in
      guard
        let neural = NeuralPictureModel(coreMl), let exact = PictureModel(model),
        neural.beats(exact)
      else { return }
      self?.matching.async { matcher?.use(neural) }
    }
  }

  func setEdgeModel(_ file: CardEdgeModel.File?) {
    frames.async { [weak self] in
      guard let self, self.edgeModelFile != file else { return }
      self.edgeModelFile = file
      self.edgeModel = file.flatMap(CardEdgeModel.init)
    }
  }

  func setReadsPicture(_ enabled: Bool) {
    frames.async { [weak self] in self?.readsPicture = enabled }
  }

  func setReadEvery(_ milliseconds: Double) {
    frames.async { [weak self] in self?.readEvery = milliseconds / 1000 }
  }

  func setSameCard(_ raw: [String: Any]?) {
    let reference = parseSameCardReference(raw)
    frames.async { [weak self] in self?.sameCard = reference }
  }

  private func sampleLumaSignature(_ buffer: CVPixelBuffer) -> [UInt8]? {
    guard CVPixelBufferGetPlaneCount(buffer) > 0 else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    let rowStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let planeWidth = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let planeHeight = CVPixelBufferGetHeightOfPlane(buffer, 0)
    guard planeWidth > sigCols, planeHeight > sigRows else { return nil }

    var out = [UInt8](repeating: 0, count: sigCols * sigRows)
    let xStart = planeWidth / 6
    let xSpan = (planeWidth * 2) / 3
    let yStart = planeHeight / 6
    let ySpan = (planeHeight * 2) / 3
    for row in 0..<sigRows {
      let y = yStart + (row * ySpan) / sigRows
      for col in 0..<sigCols {
        let x = xStart + (col * xSpan) / sigCols
        out[row * sigCols + col] = bytes[y * rowStride + x]
      }
    }
    return out
  }

  private func detect(_ buffer: CVPixelBuffer, aspect: CGFloat) -> (CardQuad?, [[String: Any]]) {
    if let edgeModel, let guide = guideInPicture() {
      guard let quad = edgeModel.find(buffer, guide: guide).map(inVision) else { return (nil, []) }
      return (
        rejection(quad, aspect: aspect) == nil ? quad : nil, [describe(quad, aspect: aspect)]
      )
    }
    let request = VNDetectRectanglesRequest()
    // why: MTG cards are 63x88 (0.716); the range allows for the card being tilted.
    request.minimumAspectRatio = 0.55
    request.maximumAspectRatio = 0.9
    request.minimumSize = 0.25
    request.quadratureTolerance = 25
    request.minimumConfidence = 0.5
    request.maximumObservations = 6
    let handler = VNImageRequestHandler(cvPixelBuffer: buffer, orientation: .right)
    try? handler.perform([request])
    var results = (request.results ?? []).map(CardQuad.init)
    var found = results.filter { rejection($0, aspect: aspect) == nil }.min {
      abs(widthOverHeight($0) - aspect) < abs(widthOverHeight($1) - aspect)
    }
    if found == nil, let document = detectDocument(handler) {
      results.append(document)
      if rejection(document, aspect: aspect) == nil { found = document }
    }
    return (found, results.map { describe($0, aspect: aspect) })
  }

  /// Finds cards whose edges the rectangle finder can't see, like a black border on a dark table.
  private func detectDocument(_ handler: VNImageRequestHandler) -> CardQuad? {
    let request = VNDetectDocumentSegmentationRequest()
    try? handler.perform([request])
    guard
      let quad = request.results?.first.map(CardQuad.init),
      cornerSkew(onScreen(quad.corners)) <= maxCornerSkew
    else { return nil }
    let center = midpoint(quad.corners)
    func grown(_ point: CGPoint) -> CGPoint {
      CGPoint(
        x: center.x + (point.x - center.x) * documentGrowth,
        y: center.y + (point.y - center.y) * documentGrowth)
    }
    return CardQuad(
      topLeft: grown(quad.topLeft),
      topRight: grown(quad.topRight),
      bottomRight: grown(quad.bottomRight),
      bottomLeft: grown(quad.bottomLeft))
  }

  private func rejection(_ quad: CardQuad, aspect: CGFloat) -> Rejection? {
    guard abs(widthOverHeight(quad) - aspect) <= cardAspectTolerance else { return .shape }
    guard let guide, guide.width > 0 else { return nil }
    let points = onScreen(quad.corners)
    guard guide.insetBy(dx: -guide.width * 0.1, dy: -guide.height * 0.1).contains(midpoint(points))
    else { return .position }
    return shareOfGuide(points) < minCardShare ? .size : nil
  }

  private func shareOfGuide(_ points: [CGPoint]) -> CGFloat {
    guard let guide, guide.width > 0 else { return 0 }
    return polygonArea(points) / (guide.width * guide.height)
  }

  private func describe(_ quad: CardQuad, aspect: CGFloat) -> [String: Any] {
    var description: [String: Any] = [
      "aspect": Double(widthOverHeight(quad)),
      "share": Double(shareOfGuide(onScreen(quad.corners))),
    ]
    if let rejected = rejection(quad, aspect: aspect) { description["rejected"] = rejected.rawValue }
    return description
  }

  private func widthOverHeight(_ quad: CardQuad) -> CGFloat {
    let points = onScreen(quad.corners)
    let ends = distance(points[0], points[1]) + distance(points[3], points[2])
    let sides = distance(points[0], points[3]) + distance(points[1], points[2])
    return sides > 0 ? ends / sides : 0
  }

  // why: the outline stays up briefly to avoid flicker, but text is only filtered by an outline
  // from this frame, so a card that moved on is never read through its old outline.
  private func show(_ quad: CardQuad?) {
    guard quad != nil || outlined else { return }
    if quad != nil { lastCardAt = Date() }
    if quad == nil, Date().timeIntervalSince(lastCardAt) < loseCardAfter { return }
    if quad == nil { acquisitionTimer.onCardLost() }
    draw(quad)
  }

  private func lose() {
    draw(nil)
  }

  private func draw(_ quad: CardQuad?) {
    outlined = quad != nil
    let path = quad.map { quad in
      let path = CGMutablePath()
      path.addLines(between: onScreen(quad.corners))
      path.closeSubpath()
      return path
    }
    DispatchQueue.main.async { [weak self] in
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      self?.outline.path = path
      CATransaction.commit()
    }
  }

  /// Takes corners in the upright picture's pixels, from its top left.
  private func inVision(_ corners: [CGPoint]) -> CardQuad {
    let points = corners.map {
      CGPoint(x: $0.x / imageSize.width, y: 1 - $0.y / imageSize.height)
    }
    return CardQuad(
      topLeft: points[0], topRight: points[1], bottomRight: points[2], bottomLeft: points[3])
  }

  /// The guide in the upright picture's pixels, undoing `onScreen`.
  private func guideInPicture() -> CGRect? {
    guard let guide, guide.width > 0, viewSize.width > 0, viewSize.height > 0 else { return nil }
    let scale = max(viewSize.width / imageSize.width, viewSize.height / imageSize.height)
    return CGRect(
      x: (guide.minX - (viewSize.width - imageSize.width * scale) / 2) / scale,
      y: (guide.minY - (viewSize.height - imageSize.height * scale) / 2) / scale,
      width: guide.width / scale, height: guide.height / scale)
  }

  private func onScreen(_ points: [CGPoint]) -> [CGPoint] {
    let scale = max(viewSize.width / imageSize.width, viewSize.height / imageSize.height)
    let dx = (viewSize.width - imageSize.width * scale) / 2
    let dy = (viewSize.height - imageSize.height * scale) / 2
    return points.map {
      CGPoint(x: $0.x * imageSize.width * scale + dx, y: (1 - $0.y) * imageSize.height * scale + dy)
    }
  }

  // Reports the M15+ foil star (`★`) between the set and language codes. Vision reads it as `*` or
  // `★`; the luma blob between the two boxes rejects reads too small to be a star.
  private func detectFoilStar(
    _ buffer: CVPixelBuffer,
    region: CGRect,
    candidate: VNRecognizedText,
    accurate: Bool,
    foilMatcher: FoilMatcher
  ) -> Bool {
    let text = candidate.string
    guard let regex = foilMatcher.regex else { return false }
    let nsRange = NSRange(text.startIndex..<text.endIndex, in: text)
    guard
      let match = regex.firstMatch(in: text, range: nsRange),
      let setRange = Range(match.range(at: 1), in: text),
      let sepRange = Range(match.range(at: 2), in: text),
      let langRange = Range(match.range(at: 3), in: text),
      !foilMatcher.ignoredTokens.contains(String(text[setRange])),
      let setRel = try? candidate.boundingBox(for: setRange)?.boundingBox,
      let langRel = try? candidate.boundingBox(for: langRange)?.boundingBox
    else { return false }

    let sep = text[sepRange]
    guard accurate, sep.contains("*") || sep.contains("★") || sep.contains("☆") else { return false }

    let toFull: (CGRect) -> CGRect = { r in
      CGRect(
        x: region.minX + r.minX * region.width,
        y: region.minY + r.minY * region.height,
        width: r.width * region.width,
        height: r.height * region.height
      )
    }
    let setBox = toFull(setRel)
    let langBox = toFull(langRel)
    guard CVPixelBufferGetPlaneCount(buffer) > 0 else { return false }

    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return false }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    let rowStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let bufW = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let bufH = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let capH = Double(setBox.height) * Double(bufW)
    guard capH >= 12.0 else { return false }
    // Vision boxes a run-together "40K*EN" as one word, which leaves no gap to sample.
    guard langBox.minX > setBox.maxX else { return true }

    func lumaAt(vx: CGFloat, vy: CGFloat) -> Int {
      let bx = max(0, min(bufW - 1, Int(((1 - vy) * CGFloat(bufW - 1)).rounded())))
      let by = max(0, min(bufH - 1, Int(((1 - vx) * CGFloat(bufH - 1)).rounded())))
      return Int(bytes[by * rowStride + bx])
    }

    var refSamples: [Int] = []
    let refMinX = max(0, setBox.minX - setBox.width * 0.1)
    let refMaxX = min(1, setBox.maxX + setBox.width * 0.1)
    let refMinY = max(0, setBox.minY - setBox.height * 0.25)
    let refMaxY = min(1, setBox.maxY + setBox.height * 0.25)
    let refStepsX = min(24, max(6, Int((refMaxX - refMinX) * CGFloat(bufH))))
    let refStepsY = min(16, max(6, Int((refMaxY - refMinY) * CGFloat(bufW))))
    for iy in 0..<refStepsY {
      let vy = refMinY + (refMaxY - refMinY) * CGFloat(iy) / CGFloat(max(1, refStepsY - 1))
      for ix in 0..<refStepsX {
        let vx = refMinX + (refMaxX - refMinX) * CGFloat(ix) / CGFloat(max(1, refStepsX - 1))
        refSamples.append(lumaAt(vx: vx, vy: vy))
      }
    }
    refSamples.sort()
    guard !refSamples.isEmpty else { return false }
    let bg = refSamples[refSamples.count / 6]
    let ink = refSamples[(refSamples.count * 9) / 10]
    let contrast = ink - bg
    guard contrast >= 8 else { return false }
    let thresh = bg + Int(Double(contrast) * 0.45)

    let gx0 = setBox.maxX
    let gx1 = langBox.minX
    let gy0 = max(0, min(setBox.minY, langBox.minY))
    let gy1 = min(1, max(setBox.maxY, langBox.maxY))
    let gapW = max(3, min(28, Int(((gx1 - gx0) * CGFloat(bufH)).rounded())))
    let gapH = max(3, min(28, Int(((gy1 - gy0) * CGFloat(bufW)).rounded())))
    var mask = [Bool](repeating: false, count: gapW * gapH)
    for r in 0..<gapH {
      let vy = gy1 - (gy1 - gy0) * CGFloat(r) / CGFloat(max(1, gapH - 1))
      for c in 0..<gapW {
        let vx = gx0 + (gx1 - gx0) * CGFloat(c) / CGFloat(max(1, gapW - 1))
        mask[r * gapW + c] = lumaAt(vx: vx, vy: vy) >= thresh
      }
    }

    var visited = [Bool](repeating: false, count: gapW * gapH)
    var bestDist = Double.greatestFiniteMagnitude
    var bestArea = 0
    var bestH = 0

    for r in 0..<gapH {
      for c in 0..<gapW {
        let start = r * gapW + c
        if !mask[start] || visited[start] { continue }
        var queue = [start]
        var head = 0
        visited[start] = true
        var minR = r
        var maxR = r
        var minC = c
        var maxC = c
        var area = 0
        while head < queue.count {
          let pos = queue[head]
          head += 1
          let cr = pos / gapW
          let cc = pos % gapW
          area += 1
          if cr < minR { minR = cr }
          if cr > maxR { maxR = cr }
          if cc < minC { minC = cc }
          if cc > maxC { maxC = cc }
          if cr > 0, mask[pos - gapW], !visited[pos - gapW] {
            visited[pos - gapW] = true
            queue.append(pos - gapW)
          }
          if cr + 1 < gapH, mask[pos + gapW], !visited[pos + gapW] {
            visited[pos + gapW] = true
            queue.append(pos + gapW)
          }
          if cc > 0, mask[pos - 1], !visited[pos - 1] {
            visited[pos - 1] = true
            queue.append(pos - 1)
          }
          if cc + 1 < gapW, mask[pos + 1], !visited[pos + 1] {
            visited[pos + 1] = true
            queue.append(pos + 1)
          }
        }
        if minR == 0 || maxR == gapH - 1 || minC == 0 || maxC == gapW - 1 { continue }
        let cy = Double(minR + maxR) / 2.0
        let dist = abs(cy - Double(gapH) / 2.0)
        if dist < bestDist {
          bestDist = dist
          bestArea = area
          bestH = maxR - minR + 1
        }
      }
    }

    let hasBlob = bestArea > 0
    let hRatio = hasBlob ? Double(bestH) / capH : 0.0
    let areaRatio = hasBlob ? Double(bestArea) / (capH * capH) : 0.0
    return !hasBlob || gapW <= 5 || (hRatio >= 0.30 && areaRatio >= 0.06)
  }

  private func recognize(
    _ buffer: CVPixelBuffer,
    region: CGRect,
    level: VNRequestTextRecognitionLevel,
    size: CGSize,
    foilMatcher: FoilMatcher,
    languages: [String]? = nil
  ) -> ([[String: Any]], Float) {
    let width = Double(size.width)
    let height = Double(size.height)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = level
    request.usesLanguageCorrection = false
    request.regionOfInterest = region
    // why: Vision's fast path only supports Latin, so explicit recognition languages apply only to accurate reads.
    if level == .accurate, let languages, !languages.isEmpty {
      request.recognitionLanguages = languages
    }
    guard (try? VNImageRequestHandler(cvPixelBuffer: buffer, orientation: .right).perform([request])) != nil
    else { return ([], 0) }
    var bestConfidence: Float = 0
    let lines: [[String: Any]] = (request.results ?? []).compactMap { observation in
      guard let candidate = observation.topCandidates(1).first else { return nil }
      if candidate.confidence > bestConfidence { bestConfidence = candidate.confidence }
      // why: Vision reports text inside the region of interest relative to that region.
      let inRegion = observation.boundingBox
      let box = CGRect(
        x: region.minX + inRegion.minX * region.width,
        y: region.minY + inRegion.minY * region.height,
        width: inRegion.width * region.width,
        height: inRegion.height * region.height)
      let dx = (observation.topRight.x - observation.topLeft.x) * region.width * width
      let dy = (observation.topLeft.y - observation.topRight.y) * region.height * height
      var item: [String: Any] = [
        "text": candidate.string,
        "x": box.minX * width,
        "y": (1 - box.maxY) * height,
        "width": box.width * width,
        "height": box.height * height,
        "angle": atan2(dy, dx) * 180 / .pi,
        "confidence": Double(candidate.confidence),
      ]
      if detectFoilStar(
        buffer,
        region: region,
        candidate: candidate,
        accurate: level == .accurate,
        foilMatcher: foilMatcher
      ) {
        item["foilStar"] = true
      }
      return item
    }
    return (lines, bestConfidence)
  }

  private func read(
    _ buffer: CVPixelBuffer,
    size: CGSize,
    card: CardQuad?,
    detection: [String: Any],
    sceneChanged: Bool,
    foilMatcher: FoilMatcher,
    accurateFallback: Bool,
    bands: [OcrBand],
    artBand: OcrBand?,
    faceSignatures: Bool,
    energySymbols: Bool,
    readsPicture: Bool,
    sameCard: SameCardReference?,
    colorColumns: Int,
    colorRows: Int,
    colorRegions: [ColorRegion],
    startedAtMs: Double,
    cycleId: Int,
    newlyLatchedOutlineMs: Double?,
    capture: [String: Any]?
  ) {
    let width = Double(size.width)
    let height = Double(size.height)
    var topLines: [[String: Any]]
    var bottomLines: [[String: Any]] = []
    var bandLines: [[[String: Any]]] = []
    var bandCompletedAtMs: [Double?] = []
    var precomputedPicture: [String: Any]?
    if let card, let watch = sameCard {
      let art = withCardPixels(buffer) { _, pixelAt in
        sameCardArtThumbnail(card, pixelAt: pixelAt)
      }
      if let art, let similarity = artSimilarity(watch.art, art) {
        if similarity >= sameCardArtSameThreshold {
          emitSameCard(
            buffer, card: card, size: size, detection: detection,
            colorColumns: colorColumns, colorRows: colorRows,
            startedAtMs: startedAtMs, capture: capture, colors: nil)
          return
        }
        if similarity > sameCardArtDifferentThreshold {
          let fields = matching.sync {
            self.matcher?.read(
              buffer, corners: card.corners, colorsOnly: false, includeNearest: false)
          }
          if
            let fields,
            let pictureHex = fields["picture"] as? String,
            let picture = pictureBytes(pictureHex),
            let score = sameCardPictureSimilarity(watch.picture, picture),
            score >= sameCardPictureSameThreshold
          {
            emitSameCard(
              buffer, card: card, size: size, detection: detection,
              colorColumns: colorColumns, colorRows: colorRows,
              startedAtMs: startedAtMs, capture: capture,
              colors: fields["colors"] as? String)
            return
          }
          precomputedPicture = fields
        }
      }
    }
    var picture = precomputedPicture
    let matched = DispatchGroup()

    if let card {
      let quad = card.corners
      if let fields = precomputedPicture {
        if let pictureHex = fields["picture"] as? String,
          let bytes = pictureBytes(pictureHex)
        {
          matching.async(group: matched) { [weak self] in
            var full = fields
            if let nearest = self?.matcher?.nearest(bytes) {
              full["nearest"] = nearest
            }
            picture = full
          }
        }
      } else {
        matching.async(group: matched) { [weak self] in
          picture = self?.matcher?.read(
            buffer, corners: quad, colorsOnly: !readsPicture, includeNearest: true)
        }
      }
      for (index, band) in bands.enumerated() {
        let region = bandRegion(card, band: band)
        let fastByDefault = index == 0
        let useFast = (band.level ?? (fastByDefault ? .fast : .accurate)) == .fast
        let allowAccurateFallback = band.fallback ?? fastByDefault
        let (primaryLines, bestConf) = recognize(
          buffer,
          region: region,
          level: useFast ? .fast : .accurate,
          size: size,
          foilMatcher: foilMatcher,
          languages: band.languages
        )
        let lines: [[String: Any]]
        if useFast && allowAccurateFallback && (primaryLines.isEmpty || bestConf < fastConfidenceFloor) {
          lines = recognize(
            buffer,
            region: region,
            level: .accurate,
            size: size,
            foilMatcher: foilMatcher,
            languages: band.languages
          ).0
        } else {
          lines = primaryLines
        }
        bandLines.append(lines)
        bandCompletedAtMs.append(
          bandHasNonEmptyText(lines) ? ProcessInfo.processInfo.systemUptime * 1000.0 : nil
        )
      }
      topLines = bandLines.first ?? []
      if bandLines.count > 1 {
        bottomLines = bandLines.dropFirst().flatMap { $0 }
      }
    } else {
      topLines = recognize(
        buffer,
        region: CGRect(x: 0, y: 0, width: 1, height: 1),
        level: accurateFallback ? .accurate : .fast,
        size: size,
        foilMatcher: foilMatcher
      ).0
    }

    matched.wait()
    guard active else { return }
    var photo: [String: Any] = [
      "width": width,
      "height": height,
      "lines": topLines,
      "bottomLines": bottomLines,
      "nativeScan": 2,
      "detection": detection,
    ]
    if !bandLines.isEmpty { photo["bandLines"] = bandLines }
    if sceneChanged { photo["sceneChanged"] = true }
    if let picture { photo.merge(picture) { $1 } }
    if let capture { photo["capture"] = capture }
    if let card {
      photo["cardCorners"] = card.corners.map { ["x": $0.x * width, "y": (1 - $0.y) * height] }
      if let art = withCardPixels(buffer, { _, pixelAt in
        sameCardArtThumbnail(card, pixelAt: pixelAt)
      }) {
        photo["art"] = hex(art)
      }
      if let artBand, let hash = hashArt(buffer, card: card, band: artBand) {
        photo["artHash"] = hash
      }
      if let fields = faceSignaturePayload(enabled: faceSignatures, compute: {
        hashFaceSignature(buffer, card: card)
      }) {
        for (key, value) in fields { photo[key] = value }
      }
      if energySymbols, let energy = sampleEnergy(buffer, card: card) {
        photo["energy"] = energy
      }
      if !colorRegions.isEmpty, let cells = sampleColorRegions(buffer, card: card, regions: colorRegions) {
        photo["regionColors"] = cells
      }
    }
    let finishedAtMs = ProcessInfo.processInfo.systemUptime * 1000.0
    photo["processingMs"] = max(0, finishedAtMs - startedAtMs)
    if let acquisition = acquisitionTimer.finishFrame(
      cycleId: cycleId,
      newlyLatchedOutlineMs: newlyLatchedOutlineMs,
      bandCompletedAtMs: bandCompletedAtMs
    ) {
      photo["acquisition"] = acquisition.payload()
    }
    onText(photo)
  }

  private func emitSameCard(
    _ buffer: CVPixelBuffer,
    card: CardQuad,
    size: CGSize,
    detection: [String: Any],
    colorColumns: Int,
    colorRows: Int,
    startedAtMs: Double,
    capture: [String: Any]?,
    colors: String?
  ) {
    guard active else { return }
    let width = Double(size.width)
    let height = Double(size.height)
    var photo: [String: Any] = [
      "width": width,
      "height": height,
      "lines": [],
      "bottomLines": [],
      "nativeScan": 2,
      "sameCard": true,
      "detection": detection,
      "cardCorners": card.corners.map { ["x": $0.x * width, "y": (1 - $0.y) * height] },
    ]
    if let colors {
      photo["colors"] = colors
    } else if colorColumns > 0, colorRows > 0,
      let grid = withCardPixels(buffer, { _, pixelAt in
        sameCardColors(card, columns: colorColumns, rows: colorRows, pixelAt: pixelAt)
      })
    {
      photo["colors"] = hex(grid)
    }
    if let capture { photo["capture"] = capture }
    photo["processingMs"] = max(0, ProcessInfo.processInfo.systemUptime * 1000.0 - startedAtMs)
    onText(photo)
  }

  private func bandRegion(_ card: CardQuad, band: OcrBand) -> CGRect {
    ocrBandRegion(
      topLeft: card.topLeft,
      topRight: card.topRight,
      bottomLeft: card.bottomLeft,
      bottomRight: card.bottomRight,
      band: band,
      margin: readMargin
    )
  }

  private func hashArt(_ buffer: CVPixelBuffer, card: CardQuad, band: OcrBand) -> String? {
    guard CVPixelBufferGetPlaneCount(buffer) > 0 else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    let rowStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let bufW = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let bufH = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let lumaAt: (CGFloat, CGFloat) -> Int = { vx, vy in
      let bx = max(0, min(bufW - 1, Int(((1 - vy) * CGFloat(bufW - 1)).rounded())))
      let by = max(0, min(bufH - 1, Int(((1 - vx) * CGFloat(bufH - 1)).rounded())))
      return Int(bytes[by * rowStride + bx])
    }
    return artHash(
      band: band,
      topLeft: card.topLeft,
      topRight: card.topRight,
      bottomLeft: card.bottomLeft,
      bottomRight: card.bottomRight,
      lumaAt: lumaAt
    )
  }

  private func sampleEnergy(_ buffer: CVPixelBuffer, card: CardQuad) -> [String: String]? {
    withCardPixels(buffer) { lumaAt, pixelAt in
      energySample(
        topLeft: card.topLeft,
        topRight: card.topRight,
        bottomLeft: card.bottomLeft,
        bottomRight: card.bottomRight,
        lumaAt: lumaAt,
        pixelAt: pixelAt
      )
    }
  }

  private func sampleColorRegions(
    _ buffer: CVPixelBuffer,
    card: CardQuad,
    regions: [ColorRegion]
  ) -> [String: String]? {
    withCardPixels(buffer) { _, pixelAt in
      colorRegionCells(
        regions,
        topLeft: card.topLeft,
        topRight: card.topRight,
        bottomLeft: card.bottomLeft,
        bottomRight: card.bottomRight,
        pixelAt: pixelAt
      )
    }
  }

  /// Runs `body` with readers for the frame's full-range BT.601 colors at normalized Vision points.
  private func withCardPixels<Result>(
    _ buffer: CVPixelBuffer,
    _ body: (_ lumaAt: (CGFloat, CGFloat) -> Int, _ pixelAt: (CGFloat, CGFloat) -> EnergyPixel) -> Result
  ) -> Result? {
    let format = CVPixelBufferGetPixelFormatType(buffer)
    guard
      format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
        || format == kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
      CVPixelBufferGetPlaneCount(buffer) >= 2,
      CVPixelBufferLockBaseAddress(buffer, .readOnly) == kCVReturnSuccess
    else { return nil }
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard
      let lumaBase = CVPixelBufferGetBaseAddressOfPlane(buffer, 0),
      let chromaBase = CVPixelBufferGetBaseAddressOfPlane(buffer, 1)
    else { return nil }
    let luma = lumaBase.assumingMemoryBound(to: UInt8.self)
    let chroma = chromaBase.assumingMemoryBound(to: UInt8.self)
    let lumaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let chromaStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 1)
    let bufW = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let bufH = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let chromaW = CVPixelBufferGetWidthOfPlane(buffer, 1)
    let chromaH = CVPixelBufferGetHeightOfPlane(buffer, 1)
    guard
      bufW > 0, bufH > 0, chromaW > 0, chromaH > 0,
      lumaStride >= bufW, chromaStride >= chromaW * 2
    else { return nil }
    // why: the matcher's colors are full-range BT.601, while HD camera buffers default to video-range BT.709.
    let videoRange = format == kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
    let isBT709: Bool = {
      guard let matrix = CVBufferCopyAttachment(buffer, kCVImageBufferYCbCrMatrixKey, nil) else {
        return false
      }
      return CFEqual(matrix, kCVImageBufferYCbCrMatrix_ITU_R_709_2)
    }()
    return body(
      { vx, vy in
        let bx = max(0, min(bufW - 1, Int(((1 - vy) * CGFloat(bufW - 1)).rounded())))
        let by = max(0, min(bufH - 1, Int(((1 - vx) * CGFloat(bufH - 1)).rounded())))
        let rawY = Int(luma[by * lumaStride + bx])
        guard videoRange else { return rawY }
        return max(0, min(255, (rawY - 16) * 255 / 219))
      },
      { vx, vy in
        let bx = max(0, min(bufW - 1, Int(((1 - vy) * CGFloat(bufW - 1)).rounded())))
        let by = max(0, min(bufH - 1, Int(((1 - vx) * CGFloat(bufH - 1)).rounded())))
        let cx = min(chromaW - 1, bx * chromaW / bufW)
        let cy = min(chromaH - 1, by * chromaH / bufH)
        let rawY = Int(luma[by * lumaStride + bx])
        let rawCb = Int(chroma[cy * chromaStride + cx * 2])
        let rawCr = Int(chroma[cy * chromaStride + cx * 2 + 1])
        let y = videoRange ? max(0, min(255, (rawY - 16) * 255 / 219)) : rawY
        let cb = videoRange ? max(0, min(255, (rawCb - 128) * 255 / 224 + 128)) : rawCb
        let cr = videoRange ? max(0, min(255, (rawCr - 128) * 255 / 224 + 128)) : rawCr
        guard isBT709 else { return (y, cb, cr) }
        let dCb = cb - 128
        let dCr = cr - 128
        let y601 = max(0, min(255, y + ((104 * dCb + 201 * dCr + 512) >> 10)))
        let cb601 = max(0, min(255, 128 + ((1014 * dCb - 113 * dCr + 512) >> 10)))
        let cr601 = max(0, min(255, 128 + ((-74 * dCb + 1007 * dCr + 512) >> 10)))
        return (y601, cb601, cr601)
      }
    )
  }

  private func hashFaceSignature(_ buffer: CVPixelBuffer, card: CardQuad) -> String? {
    guard CVPixelBufferGetPlaneCount(buffer) > 0 else { return nil }
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buffer, 0) else { return nil }
    let bytes = base.assumingMemoryBound(to: UInt8.self)
    let rowStride = CVPixelBufferGetBytesPerRowOfPlane(buffer, 0)
    let bufW = CVPixelBufferGetWidthOfPlane(buffer, 0)
    let bufH = CVPixelBufferGetHeightOfPlane(buffer, 0)
    let lumaAt: (CGFloat, CGFloat) -> Int = { vx, vy in
      let bx = max(0, min(bufW - 1, Int(((1 - vy) * CGFloat(bufW - 1)).rounded())))
      let by = max(0, min(bufH - 1, Int(((1 - vx) * CGFloat(bufH - 1)).rounded())))
      return Int(bytes[by * rowStride + bx])
    }
    return faceSignature(
      topLeft: card.topLeft,
      topRight: card.topRight,
      bottomLeft: card.bottomLeft,
      bottomRight: card.bottomRight,
      lumaAt: lumaAt
    )
  }
}

private func meanAbsDiff(_ a: [UInt8], _ b: [UInt8]) -> Double {
  let count = min(a.count, b.count)
  guard count > 0 else { return 255.0 }
  var sum = 0
  for i in 0..<count {
    sum += abs(Int(a[i]) - Int(b[i]))
  }
  return Double(sum) / Double(count)
}

private func heat(_ state: ProcessInfo.ThermalState) -> String {
  switch state {
  case .nominal: "nominal"
  case .fair: "fair"
  case .serious: "serious"
  case .critical: "critical"
  @unknown default: "critical"
  }
}

private func readRegion(_ quad: CardQuad) -> CGRect {
  let points = quad.corners
  let xs = points.map(\.x)
  let ys = points.map(\.y)
  return CGRect(
    x: xs.min()!, y: ys.min()!, width: xs.max()! - xs.min()!, height: ys.max()! - ys.min()!
  )
  .insetBy(dx: -readMargin, dy: -readMargin)
  .intersection(CGRect(x: 0, y: 0, width: 1, height: 1))
}

/// How far the corner furthest from square is off 90 degrees.
private func cornerSkew(_ points: [CGPoint]) -> CGFloat {
  points.indices.map { index in
    let corner = points[index]
    let before = points[(index + points.count - 1) % points.count]
    let after = points[(index + 1) % points.count]
    let turn = atan2(before.y - corner.y, before.x - corner.x) - atan2(after.y - corner.y, after.x - corner.x)
    return abs(90 - acos(cos(turn)) * 180 / .pi)
  }.max() ?? 0
}

private func polygonArea(_ points: [CGPoint]) -> CGFloat {
  abs(zip(points, points.dropFirst() + points.prefix(1))
    .map { $0.x * $1.y - $1.x * $0.y }
    .reduce(0, +)) / 2
}

private func midpoint(_ points: [CGPoint]) -> CGPoint {
  CGPoint(
    x: points.map(\.x).reduce(0, +) / CGFloat(points.count),
    y: points.map(\.y).reduce(0, +) / CGFloat(points.count))
}

private func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat {
  hypot(a.x - b.x, a.y - b.y)
}
