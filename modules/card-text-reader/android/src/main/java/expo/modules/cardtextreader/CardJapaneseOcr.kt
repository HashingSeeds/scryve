package expo.modules.cardtextreader

import android.content.Context
import android.os.SystemClock
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.moduleinstall.InstallStatusListener
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate
import com.google.android.gms.tasks.Task
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.japanese.JapaneseTextRecognizerOptions
import java.util.Locale

internal enum class BandOcrScript {
  LATIN_ONLY,
  JAPANESE_FIRST,
  LATIN_THEN_JAPANESE,
}

internal enum class JapaneseModelState {
  IDLE,
  CHECKING,
  DOWNLOADING,
  READY,
  UNAVAILABLE,
}

internal fun isJapaneseLanguageTag(tag: String): Boolean {
  val normalized = tag.trim().lowercase(Locale.US)
  return normalized == "ja" || normalized.startsWith("ja-") || normalized.startsWith("ja_")
}

internal fun bandOcrScript(band: ScanBand): BandOcrScript {
  val languages = band.languages ?: return BandOcrScript.LATIN_ONLY
  if (languages.none(::isJapaneseLanguageTag)) return BandOcrScript.LATIN_ONLY
  return if (isJapaneseLanguageTag(languages.first())) {
    BandOcrScript.JAPANESE_FIRST
  } else {
    BandOcrScript.LATIN_THEN_JAPANESE
  }
}

internal fun isJapaneseCardTextSupported(context: Context?): Boolean {
  if (context == null) return false
  return runCatching {
    GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) ==
      ConnectionResult.SUCCESS
  }.getOrDefault(false)
}

internal class JapaneseOcrController(
  private val context: Context,
  private val clock: () -> Long = SystemClock::elapsedRealtime,
) {
  companion object {
    private const val RETRY_COOLDOWN_MS = 30_000L
  }

  private val lock = Any()
  @Volatile var state: JapaneseModelState = JapaneseModelState.IDLE
    private set
  private var recognizer: TextRecognizer? = null
  private var lastFailureAtMs = 0L
  private var closed = false
  private var statusListener: InstallStatusListener? = null

  private fun ensureReady(nowMs: Long): TextRecognizer? {
    val activeRecognizer: TextRecognizer
    synchronized(lock) {
      if (closed) return null
      if (state == JapaneseModelState.READY) return recognizer
      if (state == JapaneseModelState.CHECKING || state == JapaneseModelState.DOWNLOADING) {
        return null
      }
      if (state == JapaneseModelState.UNAVAILABLE && nowMs - lastFailureAtMs < RETRY_COOLDOWN_MS) {
        return null
      }
      if (!isJapaneseCardTextSupported(context)) {
        state = JapaneseModelState.UNAVAILABLE
        lastFailureAtMs = nowMs
        return null
      }
      activeRecognizer = recognizer ?: runCatching {
        TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
      }.getOrNull() ?: run {
        state = JapaneseModelState.UNAVAILABLE
        lastFailureAtMs = nowMs
        return null
      }
      recognizer = activeRecognizer
      state = JapaneseModelState.CHECKING
    }

    val installClient = runCatching { ModuleInstall.getClient(context) }.getOrNull()
    if (installClient == null) {
      markUnavailable(clock())
      return null
    }

    installClient.areModulesAvailable(activeRecognizer)
      .addOnSuccessListener { response ->
        if (response.areModulesAvailable()) {
          synchronized(lock) {
            if (!closed) state = JapaneseModelState.READY
          }
          return@addOnSuccessListener
        }
        startDownload(activeRecognizer)
      }
      .addOnFailureListener {
        markUnavailable(clock())
      }
    return null
  }

  private fun startDownload(activeRecognizer: TextRecognizer) {
    val installClient = runCatching { ModuleInstall.getClient(context) }.getOrNull()
    if (installClient == null) {
      markUnavailable(clock())
      return
    }
    val listener = InstallStatusListener { update ->
      when (update.installState) {
        ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED -> {
          synchronized(lock) {
            if (!closed) state = JapaneseModelState.READY
          }
          unregisterListener(installClient)
        }
        ModuleInstallStatusUpdate.InstallState.STATE_FAILED,
        ModuleInstallStatusUpdate.InstallState.STATE_CANCELED,
        -> {
          markUnavailable(clock())
          unregisterListener(installClient)
        }
      }
    }
    synchronized(lock) {
      if (closed) return
      statusListener = listener
      state = JapaneseModelState.DOWNLOADING
    }
    val request = ModuleInstallRequest.newBuilder()
      .addApi(activeRecognizer)
      .setListener(listener)
      .build()
    installClient.installModules(request)
      .addOnSuccessListener { response ->
        if (response.areModulesAlreadyInstalled()) {
          synchronized(lock) {
            if (!closed) state = JapaneseModelState.READY
          }
          unregisterListener(installClient)
        }
      }
      .addOnFailureListener {
        markUnavailable(clock())
        unregisterListener(installClient)
      }
  }

  private fun unregisterListener(installClient: com.google.android.gms.common.moduleinstall.ModuleInstallClient) {
    val listener = synchronized(lock) {
      val current = statusListener
      statusListener = null
      current
    }
    if (listener != null) {
      runCatching { installClient.unregisterListener(listener) }
    }
  }

  private fun markUnavailable(nowMs: Long) {
    synchronized(lock) {
      if (!closed) {
        state = JapaneseModelState.UNAVAILABLE
        lastFailureAtMs = nowMs
      }
    }
  }

  fun processBand(
    input: InputImage,
    band: ScanBand,
    latinRecognizer: TextRecognizer,
    nowMs: Long = clock(),
  ): Task<Text> {
    return when (bandOcrScript(band)) {
      BandOcrScript.LATIN_ONLY -> latinRecognizer.process(input)
      BandOcrScript.JAPANESE_FIRST -> {
        val jaRecognizer = ensureReady(nowMs)
        if (jaRecognizer != null) {
          jaRecognizer.process(input).continueWithTask { task ->
            if (task.isSuccessful) {
              task
            } else {
              markUnavailable(clock())
              latinRecognizer.process(input)
            }
          }
        } else {
          latinRecognizer.process(input)
        }
      }
      BandOcrScript.LATIN_THEN_JAPANESE -> {
        latinRecognizer.process(input).continueWithTask { latinTask ->
          if (latinTask.isSuccessful && latinTask.result?.text?.isNotBlank() == true) {
            latinTask
          } else {
            val jaRecognizer = ensureReady(clock())
            if (jaRecognizer != null) {
              jaRecognizer.process(input).continueWithTask { jaTask ->
                if (jaTask.isSuccessful) {
                  jaTask
                } else {
                  markUnavailable(clock())
                  latinTask
                }
              }
            } else {
              latinTask
            }
          }
        }
      }
    }
  }

  fun close() {
    val toClose = synchronized(lock) {
      closed = true
      state = JapaneseModelState.IDLE
      val current = recognizer
      recognizer = null
      current
    }
    val installClient = runCatching { ModuleInstall.getClient(context) }.getOrNull()
    if (installClient != null) {
      unregisterListener(installClient)
    }
    runCatching { toClose?.close() }
  }
}
