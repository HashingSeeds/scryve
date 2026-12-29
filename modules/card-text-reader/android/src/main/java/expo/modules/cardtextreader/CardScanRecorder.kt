package expo.modules.cardtextreader

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.ExifInterface
import android.media.Image
import android.os.SystemClock
import androidx.camera.core.AspectRatio
import androidx.camera.video.FallbackStrategy
import androidx.camera.video.FileOutputOptions
import androidx.camera.video.Quality
import androidx.camera.video.QualitySelector
import androidx.camera.video.Recorder
import androidx.camera.video.Recording
import androidx.camera.video.VideoCapture
import androidx.camera.video.VideoRecordEvent
import androidx.core.content.ContextCompat
import java.io.File
import java.net.URI
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

private const val RESTART_VIDEO_MS = 2_000L

data class CardCaptureOptions(
  val directory: File,
  val videoBitsPerSecond: Int,
  val videoShortSide: Int,
  val frameEveryMs: Long,
  val frameQuality: Int,
)

internal fun parseCaptureOptions(raw: Map<String, Any>?): CardCaptureOptions? {
  val directory = runCatching { File(URI(raw?.get("directory") as String)) }.getOrNull() ?: return null
  fun number(key: String) = (raw?.get(key) as? Number)?.toDouble()
  return CardCaptureOptions(
    directory,
    videoBitsPerSecond = number("videoBitsPerSecond")?.toInt() ?: 0,
    videoShortSide = number("videoShortSide")?.toInt() ?: 1080,
    frameEveryMs = number("frameEveryMs")?.toLong() ?: 0,
    frameQuality = ((number("frameQuality") ?: 0.95) * 100).toInt().coerceIn(1, 100),
  )
}

/** Where a moment falls in a video whose recording pauses, so paused time is not in the file. */
internal class VideoClock(private val startedAt: Long) {
  private var pausedAt: Long? = null
  private var pausedMs = 0L

  @Synchronized
  fun pause(now: Long) {
    if (pausedAt == null) pausedAt = now
  }

  @Synchronized
  fun resume(now: Long) {
    pausedAt?.let { pausedMs += now - it }
    pausedAt = null
  }

  @Synchronized
  fun position(now: Long) = maxOf(0L, (pausedAt ?: now) - startedAt - pausedMs)
}

/** Saves the camera feed as video and the frames the scanner reads as JPEGs. */
class CardScanRecorder(private val context: Context, private val options: CardCaptureOptions) {
  private val stills = Executors.newSingleThreadExecutor()
  private val savingStill = AtomicBoolean(false)
  private var lastStillAt = 0L
  private val main = ContextCompat.getMainExecutor(context)
  private var recording: Recording? = null
  private var recordingName: String? = null
  private var paused = false
  private var finished = false
  @Volatile private var lastStartAt = 0L
  @Volatile private var video: Pair<String, VideoClock>? = null

  val videoCapture: VideoCapture<Recorder>? = if (options.videoBitsPerSecond <= 0) null else {
    VideoCapture.withOutput(
      Recorder.Builder()
        .setAspectRatio(AspectRatio.RATIO_4_3)
        .setQualitySelector(
          QualitySelector.from(
            if (options.videoShortSide < 1080) Quality.HD else Quality.FHD,
            FallbackStrategy.lowerQualityOrHigherThan(Quality.HD),
          ),
        )
        .setTargetVideoEncodingBitRate(options.videoBitsPerSecond)
        .build(),
    )
  }

  fun start() {
    val capture = videoCapture ?: return
    if (recording != null || finished) return
    lastStartAt = SystemClock.elapsedRealtime()
    val name = "video-${System.currentTimeMillis()}.mp4"
    val part = File(options.directory, "$name.part")
    recordingName = name
    recording = capture.output
      .prepareRecording(context, FileOutputOptions.Builder(part).build())
      .start(main) { event ->
        val now = SystemClock.elapsedRealtime()
        when (event) {
          is VideoRecordEvent.Start -> video = name to VideoClock(now)
          is VideoRecordEvent.Pause -> video?.second?.pause(now)
          is VideoRecordEvent.Resume -> video?.second?.resume(now)
          is VideoRecordEvent.Finalize -> {
            part.renameTo(File(options.directory, name))
            if (recordingName == name) {
              recording = null
              video = null
            }
          }
        }
      }
    if (paused) recording?.pause()
  }

  // why: leaving the app ends the video, so frames arriving with no video running mean it is back.
  private fun resumeVideo(now: Long) {
    if (videoCapture == null || video != null || now - lastStartAt < RESTART_VIDEO_MS) return
    main.execute { runCatching { start() } }
  }

  fun setPaused(paused: Boolean) {
    this.paused = paused
    if (paused) recording?.pause() else recording?.resume()
  }

  /** Says where in the video this read frame is, and saves the frame itself when one is due. */
  @SuppressLint("UnsafeOptInUsageError")
  fun note(image: Image, width: Int, height: Int, rotation: Int, now: Long): Map<String, Any> {
    resumeVideo(now)
    val note = mutableMapOf<String, Any>()
    video?.let { (name, clock) ->
      note["video"] = name
      note["videoMs"] = clock.position(now).toDouble()
    }
    val due = options.frameEveryMs > 0 && now - lastStillAt >= options.frameEveryMs
    if (!due || !savingStill.compareAndSet(false, true)) return note
    lastStillAt = now
    val file = File(options.directory, "frame-${System.currentTimeMillis()}.jpg")
    val part = File(options.directory, "${file.name}.part")
    try {
      val bytes = nv21(image, SensorCrop(0, 0, width, height, 0, 0))
      // why: ML Kit reads the same buffers next, from wherever their position was left.
      image.planes.forEach { it.buffer.rewind() }
      // why: the app packs the folder once no .part is left, so this one counts from the moment it is queued.
      part.createNewFile()
      stills.execute {
        runCatching { saveStill(bytes, width, height, rotation, part, file) }.onFailure { part.delete() }
        savingStill.set(false)
      }
    } catch (_: Exception) {
      part.delete()
      savingStill.set(false)
      return note
    }
    note["frame"] = file.name
    return note
  }

  private fun saveStill(bytes: ByteArray, width: Int, height: Int, rotation: Int, part: File, file: File) {
    part.outputStream().use {
      YuvImage(bytes, ImageFormat.NV21, width, height, null)
        .compressToJpeg(Rect(0, 0, width, height), options.frameQuality, it)
    }
    val orientation = when (rotation) {
      90 -> ExifInterface.ORIENTATION_ROTATE_90
      180 -> ExifInterface.ORIENTATION_ROTATE_180
      270 -> ExifInterface.ORIENTATION_ROTATE_270
      else -> ExifInterface.ORIENTATION_NORMAL
    }
    ExifInterface(part.path).apply {
      setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
      saveAttributes()
    }
    check(part.renameTo(file))
  }

  fun finish() {
    finished = true
    recording?.stop()
    recording = null
    video = null
    stills.shutdown()
  }
}
