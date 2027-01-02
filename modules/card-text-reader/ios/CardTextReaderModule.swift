import ExpoModulesCore

struct ScanModelRecord: Record {
  @Field var model: URL = URL(fileURLWithPath: "/")
  @Field var coreMl: URL?
  @Field var cards: URL = URL(fileURLWithPath: "/")
  @Field var colorColumns = 0
  @Field var colorRows = 0
}

struct EdgeModelRecord: Record {
  @Field var model: URL = URL(fileURLWithPath: "/")
  @Field var reach: Double = 0
  @Field var minScore: Double = 1
}

public class CardTextReaderModule: Module {
  // why: a generator kept alive and prepared plays at once; one made per tap can lag or drop
  // while the camera and text reading keep the phone busy.
  private lazy var addedHaptic = UIImpactFeedbackGenerator(style: .medium)
  private lazy var hitHaptic = UIImpactFeedbackGenerator(style: .heavy)
  private lazy var notificationHaptic = UINotificationFeedbackGenerator()

  public func definition() -> ModuleDefinition {
    Name("CardTextReader")

    Constant("scanModelFolder") { () -> String in
      let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
      var folder = support.appendingPathComponent("scan-model", isDirectory: true)
      try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try? folder.setResourceValues(values)
      return folder.absoluteString
    }

    Constant("canCaptureScans") { true }

    AsyncFunction("zipDirectory") { (from: URL, to: URL) in
      var coordinationError: NSError?
      var copyError: Error?
      NSFileCoordinator().coordinate(
        readingItemAt: from, options: .forUploading, error: &coordinationError
      ) { zipped in
        do {
          try? FileManager.default.removeItem(at: to)
          try FileManager.default.copyItem(at: zipped, to: to)
        } catch {
          copyError = error
        }
      }
      if let error = coordinationError ?? copyError { throw error }
    }

    AsyncFunction("prepareHaptics") {
      self.addedHaptic.prepare()
      self.hitHaptic.prepare()
      self.notificationHaptic.prepare()
    }.runOnQueue(.main)

    AsyncFunction("haptic") { (kind: String) in
      switch kind {
      case "skipped":
        self.notificationHaptic.notificationOccurred(.error)
        self.notificationHaptic.prepare()
      case "bigHit":
        self.notificationHaptic.notificationOccurred(.success)
        self.hitHaptic.impactOccurred()
        self.notificationHaptic.prepare()
        self.hitHaptic.prepare()
      case "hit":
        self.hitHaptic.impactOccurred()
        self.hitHaptic.prepare()
      default:
        self.addedHaptic.impactOccurred()
        self.addedHaptic.prepare()
      }
    }.runOnQueue(.main)

    Function("scorePrintings") { (cards: URL, picture: String, ids: [String]) -> [Double?] in
      guard let bytes = pictureBytes(picture), let file = CardPicturesFile.at(cards) else {
        return ids.map { _ in nil }
      }
      return file.scores(bytes, ids: ids)
    }

    View(CardTextCameraView.self) {
      Events("onText", "onCapabilities")

      Prop("active") { (view: CardTextCameraView, active: Bool) in
        view.active = active
      }

      Prop("guide") { (view: CardTextCameraView, guide: [String: Double]?) in
        view.setGuide(guide.map {
          CGRect(x: $0["x"] ?? 0, y: $0["y"] ?? 0, width: $0["width"] ?? 0, height: $0["height"] ?? 0)
        })
      }

      Prop("torch") { (view: CardTextCameraView, torch: Bool?) in
        view.setTorch(torch ?? false)
      }

      Prop("torchLevel") { (view: CardTextCameraView, level: Double?) in
        view.setTorchLevel(level)
      }

      Prop("zoom") { (view: CardTextCameraView, zoom: Double?) in
        view.setZoom(zoom ?? 1.0)
      }

      Prop("foilLanguages") { (view: CardTextCameraView, languages: [String]?) in
        view.setFoilLanguages(languages)
      }

      Prop("minCardShare") { (view: CardTextCameraView, share: Double?) in
        view.setMinCardShare(share)
      }

      Prop("accurateFallback") { (view: CardTextCameraView, enabled: Bool?) in
        view.setAccurateFallback(enabled ?? false)
      }

      Prop("scanMode") { (view: CardTextCameraView, mode: String?) in
        view.setScanMode(mode ?? "handheld")
      }

      Prop("acceptedToken") { (view: CardTextCameraView, token: Int?) in
        view.setAcceptedToken(token ?? 0)
      }

      Prop("ocrBands") { (view: CardTextCameraView, bands: [[String: Any]]?) in
        view.setOcrBands(bands)
      }

      Prop("cardAspect") { (view: CardTextCameraView, aspect: Double?) in
        view.setCardAspect(aspect)
      }

      Prop("artBand") { (view: CardTextCameraView, band: [String: Double]?) in
        view.setArtBand(band)
      }

      Prop("faceSignatures") { (view: CardTextCameraView, enabled: Bool?) in
        view.setFaceSignatures(enabled ?? true)
      }

      Prop("capture") { (view: CardTextCameraView, capture: [String: Any]?) in
        view.setCapture(capture)
      }

      Prop("energySymbols") { (view: CardTextCameraView, enabled: Bool?) in
        view.setEnergySymbols(enabled ?? false)
      }

      Prop("readsPicture") { (view: CardTextCameraView, enabled: Bool?) in
        view.setReadsPicture(enabled ?? true)
      }

      Prop("readEveryMs") { (view: CardTextCameraView, milliseconds: Double?) in
        view.setReadEvery(milliseconds ?? 0)
      }

      Prop("sameCard") { (view: CardTextCameraView, reference: [String: Any]?) in
        view.setSameCard(reference)
      }

      Prop("scanModel") { (view: CardTextCameraView, model: ScanModelRecord?) in
        view.setScanModel(model.map {
          CardMatcher.Files(
            model: $0.model, coreMl: $0.coreMl, cards: $0.cards, colorColumns: $0.colorColumns,
            colorRows: $0.colorRows)
        })
      }

      Prop("edgeModel") { (view: CardTextCameraView, model: EdgeModelRecord?) in
        view.setEdgeModel(model.map {
          CardEdgeModel.File(model: $0.model, reach: $0.reach, minScore: Float($0.minScore))
        })
      }

      Prop("colorRegions") { (view: CardTextCameraView, regions: [[String: Any]]?) in
        view.setColorRegions(regions)
      }
    }
  }
}
