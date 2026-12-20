package expo.modules.cardtextreader

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CardTextReaderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CardTextReader")

    Constant("supportsJapaneseCardText") {
      isJapaneseCardTextSupported(appContext.reactContext)
    }

    View(CardTextCameraView::class) {
      Events("onText", "onCapabilities")

      Prop("active") { view: CardTextCameraView, active: Boolean ->
        view.active = active
      }

      Prop("guide") { view: CardTextCameraView, guide: Map<String, Double>? ->
        view.setGuideBox(
          guide?.mapValues { it.value.toFloat() }?.let {
            Box(it.getValue("x"), it.getValue("y"), it.getValue("width"), it.getValue("height"))
          },
        )
      }

      Prop("torch") { view: CardTextCameraView, torch: Boolean? ->
        view.setTorch(torch ?: false)
      }

      Prop("torchLevel") { view: CardTextCameraView, level: Double? ->
        view.setTorchLevel(level)
      }

      Prop("zoom") { view: CardTextCameraView, zoom: Double? ->
        view.setZoom(zoom ?: 1.0)
      }

      Prop("foilLanguages") { view: CardTextCameraView, languages: List<String>? ->
        view.setFoilLanguages(languages)
      }

      Prop("minCardShare") { view: CardTextCameraView, share: Double? ->
        view.setMinCardShare(share)
      }

      Prop("accurateFallback") { _: CardTextCameraView, _: Boolean? ->
        Unit
      }

      Prop("scanMode") { view: CardTextCameraView, mode: String? ->
        view.setScanMode(mode ?: "handheld")
      }

      Prop("acceptedToken") { view: CardTextCameraView, token: Int? ->
        view.setAcceptedToken(token ?: 0)
      }

      Prop("ocrBands") { view: CardTextCameraView, bands: List<Map<String, Any>>? ->
        view.setOcrBands(bands)
      }

      Prop("cardAspect") { view: CardTextCameraView, aspect: Double? ->
        view.setCardAspect(aspect)
      }

      Prop("artBand") { view: CardTextCameraView, band: Map<String, Double>? ->
        view.setArtBand(band)
      }

      Prop("faceSignatures") { view: CardTextCameraView, enabled: Boolean? ->
        view.faceSignatures = enabled ?: true
      }

      Prop("energySymbols") { view: CardTextCameraView, enabled: Boolean? ->
        view.energySymbols = enabled ?: false
      }

      OnViewDestroys { view -> view.release() }
    }
  }
}
