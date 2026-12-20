package expo.modules.cardtextreader

import android.content.Context
import android.os.SystemClock
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.common.moduleinstall.InstallStatusListener
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallClient
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.gms.common.moduleinstall.ModuleInstallStatusUpdate
import com.google.android.gms.dynamite.DynamiteModule
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.TaskCompletionSource
import com.google.android.gms.tasks.Tasks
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
  FAILED,
}

internal object JapaneseOcrStatusValue {
  const val NOT_DOWNLOADED = "notDownloaded"
  const val DOWNLOADING = "downloading"
  const val READY = "ready"
  const val UNAVAILABLE = "unavailable"
  const val FAILED = "failed"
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

internal fun isJapaneseOcrModuleInstalled(context: Context): Boolean {
  return runCatching {
    val moduleId = JapaneseTextRecognizerOptions.Builder().build().moduleId
    DynamiteModule.getRemoteVersion(context, moduleId) > 0 ||
      DynamiteModule.getLocalVersion(context, moduleId) > 0
  }.getOrDefault(false)
}

internal fun resolveJapaneseOcrCheckStatus(
  supported: Boolean,
  closed: Boolean,
  currentState: JapaneseModelState,
  moduleInstalled: Boolean,
): String {
  if (!supported || closed) return JapaneseOcrStatusValue.UNAVAILABLE
  return when (currentState) {
    JapaneseModelState.READY -> JapaneseOcrStatusValue.READY
    JapaneseModelState.DOWNLOADING -> JapaneseOcrStatusValue.DOWNLOADING
    JapaneseModelState.FAILED -> JapaneseOcrStatusValue.FAILED
    else -> if (moduleInstalled) JapaneseOcrStatusValue.READY else JapaneseOcrStatusValue.NOT_DOWNLOADED
  }
}

internal class JapaneseOcrController(
  context: Context,
  private val clock: () -> Long = SystemClock::elapsedRealtime,
) {
  companion object {
    private const val RETRY_COOLDOWN_MS = 30_000L

    @Volatile private var sharedInstance: JapaneseOcrController? = null

    fun shared(context: Context): JapaneseOcrController {
      return sharedInstance ?: synchronized(this) {
        sharedInstance ?: JapaneseOcrController(context.applicationContext).also {
          sharedInstance = it
        }
      }
    }
  }

  private val appContext = context.applicationContext
  private val lock = Any()
  @Volatile var state: JapaneseModelState = JapaneseModelState.IDLE
    private set
  private var recognizer: TextRecognizer? = null
  private var lastFailureAtMs = 0L
  private var closed = false
  private var statusListener: InstallStatusListener? = null
  private var activeDownloadTask: TaskCompletionSource<Unit>? = null

  private fun getOrCreateRecognizerLocked(): TextRecognizer? {
    if (closed) return null
    recognizer?.let { return it }
    return runCatching {
      TextRecognition.getClient(JapaneseTextRecognizerOptions.Builder().build())
    }.getOrNull()?.also { recognizer = it }
  }

  /**
   * Checks installed availability without instantiating TextRecognition.getClient(...)
   * (why: MobileVisionBase preloads and triggers a GMS module download on construction).
   */
  fun checkStatus(): Task<String> {
    if (!isJapaneseCardTextSupported(appContext)) {
      synchronized(lock) {
        if (!closed) {
          state = JapaneseModelState.UNAVAILABLE
          lastFailureAtMs = clock()
        }
      }
      return Tasks.forResult(JapaneseOcrStatusValue.UNAVAILABLE)
    }
    synchronized(lock) {
      if (closed) return Tasks.forResult(JapaneseOcrStatusValue.UNAVAILABLE)
      when (state) {
        JapaneseModelState.READY -> return Tasks.forResult(JapaneseOcrStatusValue.READY)
        JapaneseModelState.DOWNLOADING -> return Tasks.forResult(JapaneseOcrStatusValue.DOWNLOADING)
        JapaneseModelState.FAILED -> return Tasks.forResult(JapaneseOcrStatusValue.FAILED)
        else -> Unit
      }
    }

    val installed = isJapaneseOcrModuleInstalled(appContext)
    val status = synchronized(lock) {
      val resolved = resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = closed,
        currentState = state,
        moduleInstalled = installed,
      )
      if (!closed && resolved == JapaneseOcrStatusValue.READY) {
        state = JapaneseModelState.READY
      }
      resolved
    }
    return Tasks.forResult(status)
  }

  /**
   * Explicitly downloads the Japanese OCR model (or deduplicates an in-flight download).
   * Resolves only when ready; rejects on failure or unavailability.
   */
  fun downloadModel(): Task<Unit> {
    if (!isJapaneseCardTextSupported(appContext)) {
      synchronized(lock) {
        if (!closed) {
          state = JapaneseModelState.UNAVAILABLE
          lastFailureAtMs = clock()
        }
      }
      return Tasks.forException(IllegalStateException("Google Play Services unavailable for Japanese OCR"))
    }

    val activeRecognizer: TextRecognizer
    val completion: TaskCompletionSource<Unit>
    synchronized(lock) {
      if (closed) {
        return Tasks.forException(IllegalStateException("Japanese OCR controller is closed"))
      }
      if (state == JapaneseModelState.READY && getOrCreateRecognizerLocked() != null) {
        return Tasks.forResult(Unit)
      }
      activeDownloadTask?.let { return it.task }
      activeRecognizer = getOrCreateRecognizerLocked()
        ?: return Tasks.forException(IllegalStateException("Unable to initialize Japanese OCR recognizer"))
      completion = TaskCompletionSource()
      activeDownloadTask = completion
      state = JapaneseModelState.DOWNLOADING
    }

    val installClient = runCatching { ModuleInstall.getClient(appContext) }.getOrNull()
    if (installClient == null) {
      failDownload(IllegalStateException("ModuleInstallClient unavailable"), isUnavailable = true)
      return completion.task
    }

    installClient.areModulesAvailable(activeRecognizer)
      .addOnSuccessListener { response ->
        if (response.areModulesAvailable()) {
          completeDownload(installClient)
        } else {
          startDownload(installClient, activeRecognizer)
        }
      }
      .addOnFailureListener { error ->
        failDownload(error, isUnavailable = false)
      }

    return completion.task
  }

  private fun ensureReadyForFrame(nowMs: Long): TextRecognizer? {
    synchronized(lock) {
      if (closed) return null
      if (state == JapaneseModelState.READY) return getOrCreateRecognizerLocked()
      if (state == JapaneseModelState.CHECKING || state == JapaneseModelState.DOWNLOADING) {
        return null
      }
      if (
        (state == JapaneseModelState.UNAVAILABLE || state == JapaneseModelState.FAILED) &&
          nowMs - lastFailureAtMs < RETRY_COOLDOWN_MS
      ) {
        return null
      }
    }
    // Trigger deduplicated availability check / download in background; frame falls back to Latin until READY.
    downloadModel()
    return null
  }

  private fun startDownload(installClient: ModuleInstallClient, activeRecognizer: TextRecognizer) {
    val listener = InstallStatusListener { update ->
      when (update.installState) {
        ModuleInstallStatusUpdate.InstallState.STATE_COMPLETED -> {
          completeDownload(installClient)
        }
        ModuleInstallStatusUpdate.InstallState.STATE_FAILED -> {
          unregisterListener(installClient)
          failDownload(IllegalStateException("Japanese OCR model download failed"), isUnavailable = false)
        }
        ModuleInstallStatusUpdate.InstallState.STATE_CANCELED -> {
          unregisterListener(installClient)
          failDownload(IllegalStateException("Japanese OCR model download canceled"), isUnavailable = false)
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
          completeDownload(installClient)
        }
      }
      .addOnFailureListener { error ->
        unregisterListener(installClient)
        failDownload(error, isUnavailable = false)
      }
  }

  private fun completeDownload(installClient: ModuleInstallClient) {
    unregisterListener(installClient)
    val pending = synchronized(lock) {
      if (!closed) state = JapaneseModelState.READY
      val current = activeDownloadTask
      activeDownloadTask = null
      current
    }
    pending?.trySetResult(Unit)
  }

  private fun failDownload(error: Exception, isUnavailable: Boolean) {
    val pending = synchronized(lock) {
      if (!closed) {
        state = if (isUnavailable) JapaneseModelState.UNAVAILABLE else JapaneseModelState.FAILED
        lastFailureAtMs = clock()
      }
      val current = activeDownloadTask
      activeDownloadTask = null
      current
    }
    pending?.trySetException(error)
  }

  private fun unregisterListener(installClient: ModuleInstallClient) {
    val listener = synchronized(lock) {
      val current = statusListener
      statusListener = null
      current
    }
    if (listener != null) {
      runCatching { installClient.unregisterListener(listener) }
    }
  }

  private fun markFailed(nowMs: Long) {
    synchronized(lock) {
      if (!closed) {
        state = JapaneseModelState.FAILED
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
        val jaRecognizer = ensureReadyForFrame(nowMs)
        if (jaRecognizer != null) {
          jaRecognizer.process(input).continueWithTask { task ->
            if (task.isSuccessful) {
              task
            } else {
              markFailed(clock())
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
            val jaRecognizer = ensureReadyForFrame(nowMs)
            if (jaRecognizer != null) {
              jaRecognizer.process(input).continueWithTask { jaTask ->
                if (jaTask.isSuccessful) {
                  jaTask
                } else {
                  markFailed(clock())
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
    val (toClose, pending) = synchronized(lock) {
      closed = true
      state = JapaneseModelState.IDLE
      val current = recognizer
      recognizer = null
      val task = activeDownloadTask
      activeDownloadTask = null
      current to task
    }
    val installClient = runCatching { ModuleInstall.getClient(appContext) }.getOrNull()
    if (installClient != null) {
      unregisterListener(installClient)
    }
    pending?.trySetException(IllegalStateException("Japanese OCR controller closed"))
    runCatching { toClose?.close() }
  }
}
