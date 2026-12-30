package expo.modules.cardtextreader

import android.net.Uri
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import java.io.File
import java.net.URI

class ScanModelRecord : Record {
  @Field val model: String = ""
  @Field val cards: String = ""
  @Field val colorColumns: Int = 0
  @Field val colorRows: Int = 0
}

class CardTextReaderModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CardTextReader")

    Constant("supportsJapaneseCardText") {
      isJapaneseCardTextSupported(appContext.reactContext)
    }

    AsyncFunction("getJapaneseOcrStatus") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.resolve(JapaneseOcrStatusValue.UNAVAILABLE)
        return@AsyncFunction
      }
      JapaneseOcrController.shared(context).checkStatus()
        .addOnSuccessListener { status -> promise.resolve(status) }
        .addOnFailureListener { promise.resolve(JapaneseOcrStatusValue.UNAVAILABLE) }
    }

    AsyncFunction("downloadJapaneseOcr") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null) {
        promise.reject("JAPANESE_OCR_UNAVAILABLE", "Android context unavailable", null)
        return@AsyncFunction
      }
      JapaneseOcrController.shared(context).downloadModel()
        .addOnSuccessListener { promise.resolve(null) }
        .addOnFailureListener { error ->
          promise.reject(
            "JAPANESE_OCR_DOWNLOAD_FAILED",
            error.message ?: "Japanese OCR model download failed",
            error,
          )
        }
    }

    Constant("scanModelFolder") {
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      Uri.fromFile(File(context.filesDir, "scan-model").apply { mkdirs() }).toString()
    }

    Function("scorePrintings") { cards: String, picture: String, ids: List<String> ->
      val file = CardPictures.at(File(URI(cards)))
      pictureBytes(picture)?.let { file?.scores(it, ids) } ?: ids.map { null }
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

      Prop("pictureRestMs") { view: CardTextCameraView, milliseconds: Double? ->
        view.pictureRestMs = milliseconds?.toLong() ?: 0L
      }

      Prop("scanModel") { view: CardTextCameraView, model: ScanModelRecord? ->
        view.setScanModel(
          model?.let {
            ScanModelFiles(File(URI(it.model)), File(URI(it.cards)), it.colorColumns, it.colorRows)
          },
        )
      }

      OnViewDestroys { view -> view.release() }
    }
  }
}
