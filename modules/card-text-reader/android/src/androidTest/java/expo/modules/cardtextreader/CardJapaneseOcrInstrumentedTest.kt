package expo.modules.cardtextreader

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class CardJapaneseOcrInstrumentedTest {
  private fun renderCardStrip(text: String, textSize: Float = 56f): Bitmap {
    val bitmap = Bitmap.createBitmap(640, 140, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.drawColor(Color.WHITE)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.BLACK
      this.textSize = textSize
      typeface = Typeface.DEFAULT_BOLD
    }
    canvas.drawText(text, 32f, 92f, paint)
    return bitmap
  }

  @Test
  fun japaneseModelDownloadsOnlyAfterOptInAndReadsJapaneseNameAndLatinCollector() {
    val context = InstrumentationRegistry.getInstrumentation().targetContext
    assertTrue("Play Services must be available on test emulator", isJapaneseCardTextSupported(context))

    val latin = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
    val controller = JapaneseOcrController(context)
    try {
      // 1. English / Latin-only mode: zero Japanese download or work
      val enBand = ScanBand(0f, 0.30f)
      val enImage = InputImage.fromBitmap(renderCardStrip("Pikachu"), 0)
      val enDeadline = SystemClock.elapsedRealtime() + 30_000L
      var enStart = SystemClock.elapsedRealtime()
      var enText = runCatching {
        Tasks.await(controller.processBand(enImage, enBand, latin), 15, TimeUnit.SECONDS)
      }.getOrNull()
      while ((enText == null || enText.text.isBlank()) && SystemClock.elapsedRealtime() < enDeadline) {
        Thread.sleep(500)
        enStart = SystemClock.elapsedRealtime()
        enText = runCatching {
          Tasks.await(controller.processBand(enImage, enBand, latin), 15, TimeUnit.SECONDS)
        }.getOrNull()
      }
      val enMs = SystemClock.elapsedRealtime() - enStart
      assertEquals(JapaneseModelState.IDLE, controller.state)
      assertTrue(
        "Expected Latin OCR to read Pikachu, got: ${enText?.text}",
        enText?.text?.contains("Pikachu", ignoreCase = true) == true,
      )

      // 2. Collector band stays Latin-only and preserves collector codes
      val collectorBand = ScanBand(0.78f, 1f)
      val collectorImage = InputImage.fromBitmap(renderCardStrip("G SV2a 025/165 C", 44f), 0)
      val collectorText = Tasks.await(controller.processBand(collectorImage, collectorBand, latin), 15, TimeUnit.SECONDS)
      assertEquals(JapaneseModelState.IDLE, controller.state)
      assertTrue(
        "Expected Latin collector OCR to preserve 025/165, got: ${collectorText.text}",
        collectorText.text.contains("025/165"),
      )

      // 3. Explicit Japanese opt-in on name band triggers on-demand Play Services model and reads Japanese
      val jaBand = ScanBand(0f, 0.30f, level = ScanLevel.Accurate, fallback = false, languages = listOf("ja-JP", "en-US"))
      val jaImage = InputImage.fromBitmap(renderCardStrip("ピカチュウ"), 0)

      // First call kicks off check/download and gracefully falls back to Latin without throwing
      Tasks.await(controller.processBand(jaImage, jaBand, latin), 15, TimeUnit.SECONDS)

      val deadline = SystemClock.elapsedRealtime() + 60_000L
      while (controller.state != JapaneseModelState.READY && SystemClock.elapsedRealtime() < deadline) {
        Thread.sleep(500)
        Tasks.await(controller.processBand(jaImage, jaBand, latin), 15, TimeUnit.SECONDS)
      }
      assertEquals("Expected Japanese model to become READY", JapaneseModelState.READY, controller.state)

      val jaStart = SystemClock.elapsedRealtime()
      val jaText = Tasks.await(controller.processBand(jaImage, jaBand, latin), 15, TimeUnit.SECONDS)
      val jaMs = SystemClock.elapsedRealtime() - jaStart
      assertTrue(
        "Expected Japanese ML Kit OCR to read ピカチュウ, got: ${jaText.text}",
        jaText.text.contains("ピカチュウ"),
      )
      println("MLKIT_PROOF enMs=$enMs jaMs=$jaMs jaText=${jaText.text.trim()} collectorText=${collectorText.text.trim()}")
    } finally {
      controller.close()
      latin.close()
    }
  }
}
