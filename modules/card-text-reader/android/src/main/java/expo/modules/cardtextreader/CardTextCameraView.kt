package expo.modules.cardtextreader

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.util.Range
import android.util.Size
import android.view.View
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.core.UseCase
import androidx.camera.core.UseCaseGroup
import androidx.camera.core.resolutionselector.AspectRatioStrategy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.lifecycle.awaitInstance
import androidx.camera.view.PreviewView
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.nio.ByteBuffer
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

// why: reading text is most of the phone's work, so reads slow down as it heats up.
private fun msBetweenReads(heat: String) = when (heat) {
  "nominal" -> 120L
  "fair" -> 180L
  "serious" -> 280L
  else -> 450L
}
// why: a fast phone would spend the time it saves on more reads and stay as hot. This counts from start to
// start, so a phone whose reads already take longer never waits.
private const val MS_BETWEEN_CARD_READS = 270L
private val ANALYSIS_SIZE = Size(1280, 960)
private const val DETECTION_SHORT_SIDE = 200
private const val READ_MARGIN = 0.04f
private const val DEFAULT_MIN_CARD_SHARE = 0.4f
private const val MAX_DISPLAY_ZOOM = 5.0f
// why: hiding the outline the first frame the card is missed makes it flicker on a steady card,
// but reads slow down when the phone is hot, so a count of misses would leave it up too long.
private const val LOSE_CARD_AFTER_MS = 350L
// why: frames are read at most about 8 a second, so 30 fps only heats the phone.
private val CAMERA_FPS = Range(12, 15)

class CardTextCameraView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onText by EventDispatcher()
  private val onCapabilities by EventDispatcher()
  private val previewView = PreviewView(context).apply {
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }
  private val outline = CardOutline(context)
  private val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
  private val japaneseOcr = JapaneseOcrController.shared(context)
  private val analysisExecutor = Executors.newSingleThreadExecutor()
  private val matchingExecutor = Executors.newSingleThreadExecutor()
  private var matcherFiles: ScanModelFiles? = null
  private var matcher: CardMatcher? = null
  private var edgeModelFile: EdgeModelFile? = null
  private var edgeModel: CardEdgeModel? = null
  private val motionGate = CardMotionGate()
  private val acquisitionTimer = CardAcquisitionTimer()
  private var lastAcceptedToken = 0
  private var cameraProvider: ProcessCameraProvider? = null
  private var camera: Camera? = null
  private var useCases: UseCaseGroup? = null
  private var lastLookAt = 0L
  private var lastReadAt = 0L
  private var lastCardReadAt = 0L
  @Volatile private var reading = false
  private var released = false
  private var plane = ByteArray(0)
  private var planeRowStride = 0
  private val detectorScratch = CardDetectorScratch()
  private var bandBuffers = arrayOfNulls<ByteArray>(MAX_SCAN_BANDS)
  private var lastCardAt = 0L
  private var showingCard = false
  private var pendingSceneChanged = false
  private var pendingSceneChangedForTimer = false
  private var focusedGuide = false
  private var torchCurrentlyOn = false
  private var captureOptions: CardCaptureOptions? = null
  @Volatile private var recorder: CardScanRecorder? = null

  @Volatile var active = false
    set(value) {
      if (field != value) appContext.mainQueue.launch { recorder?.setPaused(!value) }
      field = value
      if (!value) {
        acquisitionTimer.reset()
      }
    }
  @Volatile var torchEnabled = false
  @Volatile var explicitTorchLevel: Double? = null
  @Volatile var zoomRatio = 1.0f
  @Volatile var minCardShare = DEFAULT_MIN_CARD_SHARE
  @Volatile var foilMatcher = FoilStarMatcher.DEFAULT
  @Volatile var bulkMode = false
  @Volatile var readsPicture = true
  @Volatile var readEveryMs = 0L
  @Volatile private var sameCard: SameCardReference? = null
  @Volatile private var matcherReady = false
  @Volatile private var colorColumns = 0
  @Volatile private var colorRows = 0
  @Volatile var cardAspect = CARD_ASPECT
  @Volatile var configuredOcrBands: List<ScanBand> = DEFAULT_SCAN_BANDS
  @Volatile var artBand: ScanBand? = null
  @Volatile var faceSignatures = true
  @Volatile var energySymbols = false
  @Volatile private var colorRegions: List<ColorRegion> = emptyList()

  /** why: in view points, as React Native lays it out, not pixels. */
  @Volatile var guide: Box? = null

  init {
    // why: React Native never lays out native children, and PreviewView adds its drawing
    // surface only after the camera binds, so without this the preview stays black.
    previewView.setOnHierarchyChangeListener(object : OnHierarchyChangeListener {
      override fun onChildViewRemoved(parent: View?, child: View?) = Unit
      override fun onChildViewAdded(parent: View?, child: View?) = layOutPreview()
    })
    addView(previewView, 0)
    addView(outline, 1)
    appContext.mainQueue.launch { bind(ProcessCameraProvider.awaitInstance(context)) }
  }

  fun setGuideBox(box: Box?) {
    guide = box
    if (!focusedGuide && box != null) {
      appContext.mainQueue.launch { applyFocusPoint() }
    }
  }

  private fun applyFocusPoint() {
    val activeCamera = camera ?: return
    val currentGuide = guide ?: return
    if (released || width <= 0 || height <= 0) return
    val density = resources.displayMetrics.density
    val cx = (currentGuide.x + currentGuide.width / 2f) * density
    val cy = (currentGuide.y + currentGuide.height / 2f) * density
    val point = previewView.meteringPointFactory.createPoint(cx, cy)
    // why: seed AF/AE on the card guide box then auto-cancel so continuous autofocus keeps tracking as a stack shrinks.
    val action = FocusMeteringAction.Builder(
      point,
      FocusMeteringAction.FLAG_AF or FocusMeteringAction.FLAG_AE,
    )
      .setAutoCancelDuration(2, TimeUnit.SECONDS)
      .build()
    focusedGuide = true
    activeCamera.cameraControl.startFocusAndMetering(action)
  }

  fun setTorch(on: Boolean) {
    torchEnabled = on
    appContext.mainQueue.launch { applyTorch() }
  }

  fun setTorchLevel(level: Double?) {
    explicitTorchLevel = level
    appContext.mainQueue.launch { applyTorch() }
  }

  fun setZoom(zoom: Double) {
    if (!zoom.isFinite()) return
    zoomRatio = zoom.toFloat()
    appContext.mainQueue.launch { applyZoom() }
  }

  fun setFoilLanguages(languages: List<String>?) {
    foilMatcher = FoilStarMatcher.fromLanguages(languages)
  }

  fun setMinCardShare(share: Double?) {
    minCardShare = if (share != null && share.isFinite()) {
      share.toFloat().coerceIn(0.05f, 0.9f)
    } else {
      DEFAULT_MIN_CARD_SHARE
    }
  }

  fun setCardAspect(aspect: Double?) {
    cardAspect = if (aspect != null && aspect.isFinite() && aspect in 0.5..1.0) {
      aspect.toFloat()
    } else {
      CARD_ASPECT
    }
  }

  fun setOcrBands(raw: List<Map<String, Any>>?) {
    configuredOcrBands = parseScanBands(raw) ?: DEFAULT_SCAN_BANDS
    acquisitionTimer.reset()
  }

  fun setArtBand(raw: Map<String, Double>?) {
    artBand = if (raw == null) null else parseScanBands(listOf(raw))?.singleOrNull()
  }

  internal fun setScanModel(files: ScanModelFiles?) {
    if (released) return
    matchingExecutor.execute {
      if (files == matcherFiles) return@execute
      matcherFiles = files
      matcher?.close()
      matcher = files?.let { runCatching { CardMatcher(it, context.codeCacheDir) }.getOrNull() }
      matcherReady = matcher != null
      colorColumns = files?.colorColumns ?: 0
      colorRows = files?.colorRows ?: 0
    }
  }

  /** why: the model belongs to the analysis thread, which is the only one that runs it. */
  internal fun setEdgeModel(file: EdgeModelFile?) {
    if (released) return
    analysisExecutor.execute {
      if (file == edgeModelFile) return@execute
      edgeModelFile = file
      edgeModel?.close()
      edgeModel = file?.let { runCatching { CardEdgeModel(it) }.getOrNull() }
    }
  }

  fun setSameCard(raw: Map<String, Any>?) {
    sameCard = parseSameCardReference(raw)
  }

  fun setCapture(raw: Map<String, Any>?) {
    val options = parseCaptureOptions(raw)
    if (options == captureOptions) return
    captureOptions = options
    appContext.mainQueue.launch {
      recorder?.finish()
      recorder = options?.let { CardScanRecorder(context, it) }
      if (recorder?.videoCapture != null) cameraProvider?.let(::bind)
    }
  }

  fun setColorRegions(raw: List<Map<String, Any>>?) {
    colorRegions = parseColorRegions(raw)
  }

  private fun applyZoom() {
    val activeCamera = camera ?: return
    if (released) return
    val state = activeCamera.cameraInfo.zoomState.value
    val minZ = (state?.minZoomRatio ?: 1f).coerceAtLeast(0.5f)
    val maxZ = minOf(state?.maxZoomRatio ?: 1f, MAX_DISPLAY_ZOOM)
    val clamped = zoomRatio.coerceIn(minZ, maxOf(minZ, maxZ))
    activeCamera.cameraControl.setZoomRatio(clamped)
  }

  private fun applyTorch() {
    val activeCamera = camera ?: return
    val requested = explicitTorchLevel ?: if (torchEnabled) 1.0 else 0.0
    val level = if (released) 0.0 else requested
    if (level <= 0.001) {
      torchCurrentlyOn = false
      activeCamera.cameraControl.enableTorch(false)
      return
    }
    if (activeCamera.cameraInfo.isTorchStrengthSupported) {
      val maxLevel = activeCamera.cameraInfo.maxTorchStrengthLevel
      if (maxLevel > 1) {
        val strength = (level * maxLevel).roundToInt().coerceIn(1, maxLevel)
        activeCamera.cameraControl.setTorchStrengthLevel(strength)
      }
    }
    if (!torchCurrentlyOn) {
      torchCurrentlyOn = true
      activeCamera.cameraControl.enableTorch(true)
    }
  }

  private fun emitCapabilities(activeCamera: Camera) {
    val state = activeCamera.cameraInfo.zoomState.value
    val minZ = ((state?.minZoomRatio ?: 1f).coerceAtLeast(0.5f) * 100f).roundToInt() / 100.0
    val maxZ = (minOf(state?.maxZoomRatio ?: 1f, MAX_DISPLAY_ZOOM) * 100f).roundToInt() / 100.0
    val presets = mutableListOf(1.0)
    if (maxZ >= 2.0) presets += 2.0
    if (maxZ >= 3.0) presets += 3.0
    val hasTorch = activeCamera.cameraInfo.hasFlashUnit()
    val torchLevels = when {
      !hasTorch -> 0
      activeCamera.cameraInfo.isTorchStrengthSupported && activeCamera.cameraInfo.maxTorchStrengthLevel > 1 ->
        activeCamera.cameraInfo.maxTorchStrengthLevel
      else -> 1
    }
    onCapabilities(
      mapOf(
        "minZoom" to minZ,
        "maxZoom" to maxZ,
        "zoomPresets" to presets,
        "hasTorch" to hasTorch,
        "torchLevels" to torchLevels,
        "nativeScan" to 2,
      ),
    )
  }

  fun setScanMode(mode: String) {
    bulkMode = mode == "bulk"
  }

  fun setAcceptedToken(token: Int) {
    if (token > lastAcceptedToken) {
      lastAcceptedToken = token
      acquisitionTimer.reset()
    }
    motionGate.onAccepted(token)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    measureChild(previewView, widthMeasureSpec, heightMeasureSpec)
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    layOutPreview()
  }

  private fun layOutPreview() {
    previewView.measure(
      MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY),
    )
    previewView.layout(0, 0, width, height)
    outline.layout(0, 0, width, height)
  }

  private fun bind(provider: ProcessCameraProvider) {
    if (released) return
    val activity = appContext.currentActivity as? AppCompatActivity ?: return
    // why: preview and analysis share one aspect ratio, so the frame drawn over the preview
    // maps onto the analyzed image with a single cover scale in JS.
    val fourByThree = AspectRatioStrategy.RATIO_4_3_FALLBACK_AUTO_STRATEGY
    val preview = Preview.Builder()
      .setResolutionSelector(ResolutionSelector.Builder().setAspectRatioStrategy(fourByThree).build())
      .setTargetFrameRate(CAMERA_FPS)
      .build()
      .also { it.surfaceProvider = previewView.surfaceProvider }
    val analysis = ImageAnalysis.Builder()
      .setResolutionSelector(
        ResolutionSelector.Builder()
          .setAspectRatioStrategy(fourByThree)
          .setResolutionStrategy(
            ResolutionStrategy(ANALYSIS_SIZE, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
          )
          .build(),
      )
      .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
      .build()
      .also { it.setAnalyzer(analysisExecutor, ::analyze) }
    fun bindGroup(video: UseCase?): Camera {
      val group = UseCaseGroup.Builder().addUseCase(preview).addUseCase(analysis)
        .apply { video?.let(::addUseCase) }
        .build()
      provider.unbindAll()
      useCases = group
      return provider.bindToLifecycle(activity, CameraSelector.DEFAULT_BACK_CAMERA, group)
    }
    val video = recorder?.videoCapture
    // why: a phone that can't run preview, reading and video together still scans, without video.
    val withVideo = video?.let { runCatching { bindGroup(it) }.getOrNull() }
    val bound = withVideo ?: bindGroup(null)
    camera = bound
    cameraProvider = provider
    if (withVideo != null) {
      recorder?.setPaused(!active)
      runCatching { recorder?.start() }
    }
    applyZoom()
    applyTorch()
    emitCapabilities(bound)
    applyFocusPoint()
  }

  private fun heat(): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "nominal"
    val power = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return "nominal"
    return when (power.currentThermalStatus) {
      PowerManager.THERMAL_STATUS_NONE -> "nominal"
      PowerManager.THERMAL_STATUS_LIGHT -> "fair"
      PowerManager.THERMAL_STATUS_MODERATE -> "serious"
      else -> "critical"
    }
  }

  private fun serializeLines(
    text: Text?,
    shiftX: Int,
    shiftY: Int,
    rotation: Int,
    foilBytes: ByteArray? = null,
    foilRowStride: Int = 0,
    foilWidth: Int = 0,
    foilHeight: Int = 0,
    isCroppedBand: Boolean = false,
    matcher: FoilStarMatcher = foilMatcher,
  ): List<Map<String, Any>> {
    if (text == null) return emptyList()
    return text.textBlocks.flatMap { block -> block.lines }.mapNotNull { line ->
      val box = line.boundingBox ?: return@mapNotNull null
      val item = mutableMapOf<String, Any>(
        "text" to line.text,
        "x" to box.left + shiftX,
        "y" to box.top + shiftY,
        "width" to box.width(),
        "height" to box.height(),
        // why: ML Kit reports angles against the sensor but boxes against the upright frame.
        "angle" to uprightAngle(line.angle + rotation),
        "confidence" to line.confidence,
      )
      if (
        foilBytes != null &&
          detectFoilStarInLine(
            line,
            foilBytes,
            foilRowStride,
            foilWidth,
            foilHeight,
            rotation,
            isCroppedBand,
            matcher,
          )
      ) {
        item["foilStar"] = true
      }
      item
    }
  }

  @androidx.annotation.OptIn(ExperimentalGetImage::class)
  private fun analyze(frame: ImageProxy) {
    val image = frame.image
    val now = SystemClock.elapsedRealtime()
    val heat = heat()
    if (!active && showingCard) lose(notifyTimer = false)
    if (!active || image == null || now - lastLookAt < msBetweenReads(heat)) {
      frame.close()
      return
    }
    val readDue = !reading &&
      now - lastReadAt >= readEveryMs &&
      now - lastCardReadAt >= MS_BETWEEN_CARD_READS
    if (!readDue && (edgeModel == null || !showingCard)) {
      frame.close()
      return
    }
    lastLookAt = now
    val rotation = frame.imageInfo.rotationDegrees
    val sideways = rotation == 90 || rotation == 270
    val width = if (sideways) frame.height else frame.width
    val height = if (sideways) frame.width else frame.height
    val luma = extractLuma(frame, rotation)
    // why: a read takes most of a second on an older phone, and an outline that waits for it trails
    // a card or phone that moves, so only the outline keeps up in between.
    if (!readDue) {
      findCard(luma, width, height)
      frame.close()
      return
    }
    lastReadAt = now
    val gate = motionGate.evaluate(luma, bulkMode)
    if (gate.sceneChanged) {
      pendingSceneChanged = true
      pendingSceneChangedForTimer = true
    }
    if (!gate.shouldRead) {
      frame.close()
      return
    }
    val capture = runCatching {
      recorder?.note(image, frame.width, frame.height, rotation, now)
    }.getOrNull()
    val bands = configuredOcrBands
    val watch = if (matcherReady) sameCard else null
    val includePicture = readsPicture || watch != null
    val colorsOnly = !includePicture
    val sceneChangedForTimer = pendingSceneChangedForTimer
    pendingSceneChangedForTimer = false
    val cycleId = acquisitionTimer.beginFrame(
      atMs = now,
      sceneChanged = sceneChangedForTimer,
      bandCount = bands.size,
    )
    val detection = findCard(luma, width, height)
    val card = detection.card
    val outlineRecord = if (card != null) {
      acquisitionTimer.recordOutline(cycleId, SystemClock.elapsedRealtime(), bands.size)
    } else {
      OutlineRecord(cycleId, null)
    }
    val effectiveCycleId = outlineRecord.cycleId
    val newlyLatchedOutlineMs = outlineRecord.firstOutlineMs
    if (card != null) {
      val detectionFields = mapOf(
        "rectangles" to detection.rectangles.map(::describe),
        "thermal" to heat,
      )
      val cardPixels = runCatching {
        readCardPixels(image, frame.width, frame.height, rotation)
      }.getOrNull()
      val artBytes = cardPixels?.let { (_, pixels) ->
        sameCardArtThumbnail(card.corners, pixels)
      }
      var precomputedMatch: Map<String, Any>? = null
      if (watch != null && artBytes != null) {
        val similarity = artSimilarity(watch.art, artBytes)
        if (similarity != null && similarity >= SAME_CARD_ART_SAME) {
          val colors = if (colorColumns > 0 && colorRows > 0) {
            cardPixels?.let { (_, pixels) -> hex(sameCardColors(card.corners, colorColumns, colorRows, pixels)) }
          } else {
            null
          }
          emitSameCard(width, height, card, detectionFields, colors, now, capture)
          frame.close()
          return
        }
        if (similarity != null && similarity > SAME_CARD_ART_DIFFERENT) {
          val fields = runCatching {
            matchingExecutor.submit(Callable {
              matcher?.read(
                image,
                frame.width,
                frame.height,
                rotation,
                card.corners,
                colorsOnly = false,
                includeNearest = false,
              )
            }).get()
          }.getOrNull()
          val pictureHex = fields?.get("picture") as? String
          val picture = pictureHex?.let { pictureBytes(it) }
          val score = if (picture != null) sameCardPictureSimilarity(watch.picture, picture) else null
          if (score != null && score >= SAME_CARD_PICTURE_SAME) {
            val colors = (fields?.get("colors") as? String) ?: if (colorColumns > 0 && colorRows > 0) {
              cardPixels?.let { (_, pixels) -> hex(sameCardColors(card.corners, colorColumns, colorRows, pixels)) }
            } else {
              null
            }
            emitSameCard(width, height, card, detectionFields, colors, now, capture)
            frame.close()
            return
          }
          precomputedMatch = fields
        }
      }
      val crops = cropCardBands(card.corners, frame.width, frame.height, rotation, READ_MARGIN, bands)
      val bandCompletedAt = java.util.concurrent.atomic.AtomicLongArray(crops.size)
      val jobs = crops.mapIndexed { index, crop ->
        val bytes = nv21(image, crop, bandBuffers.getOrNull(index)).also { bandBuffers[index] = it }
        val input = InputImage.fromByteBuffer(
          ByteBuffer.wrap(bytes, 0, crop.width * crop.height * 3 / 2),
          crop.width,
          crop.height,
          rotation,
          InputImage.IMAGE_FORMAT_NV21,
        )
        val task = japaneseOcr.processBand(input, bands[index], recognizer, now)
        task.addOnSuccessListener(analysisExecutor) { text ->
          if (text.text.isNotBlank()) {
            bandCompletedAt.compareAndSet(index, 0L, SystemClock.elapsedRealtime())
          }
        }
        Triple(crop, bytes, task)
      }
      val artHash = artBand?.let { band ->
        artHashForCard(
          plane,
          planeRowStride,
          frame.width,
          frame.height,
          rotation,
          card.corners,
          band,
        )
      }
      val faceSignatureFields = faceSignaturePayload(faceSignatures) {
        faceSignatureForCard(
          plane,
          planeRowStride,
          frame.width,
          frame.height,
          rotation,
          card.corners,
        )
      }
      val energy = if (energySymbols) {
        cardPixels?.let { (luma, pixels) -> energySample(card.corners, luma, pixels) }
      } else {
        null
      }
      val regions = colorRegions
      val regionColors = if (regions.isEmpty()) {
        null
      } else {
        cardPixels?.let { (_, pixels) -> colorRegionCells(regions, card.corners, pixels) }
      }
      // why: reading goes on from copies, so letting the frame go early lets the outline follow the card.
      val open = AtomicBoolean(true)
      val closeFrame = { if (open.getAndSet(false)) frame.close() }
      reading = true
      lastCardReadAt = now
      // why: leaving the scanner can shut the executor down first, and a throw here would leave the frame open.
      val matching: Task<Map<String, Any>?> = precomputedMatch?.let { fields ->
        runCatching {
          Tasks.call(matchingExecutor) {
            val full = fields.toMutableMap()
            val picture = (full["picture"] as? String)?.let { pictureBytes(it) }
            if (picture != null) matcher?.nearest(picture)?.let { full["nearest"] = it }
            full as Map<String, Any>?
          }
        }.getOrElse { Tasks.forResult(fields) }
      } ?: runCatching {
        Tasks.call(matchingExecutor) {
          matcher?.read(
            image,
            frame.width,
            frame.height,
            rotation,
            card.corners,
            colorsOnly,
            includeNearest = true,
            onCopied = closeFrame,
          )
        }
      }.getOrElse { Tasks.forResult(null) }
      Tasks.whenAllComplete(jobs.map { it.third } + matching)
        .addOnCompleteListener {
          try {
            if (!active) return@addOnCompleteListener
            val bandLines = jobs.mapIndexed { index, (crop, bytes, task) ->
              val text = if (task.isSuccessful) task.result else null
              val last = index == jobs.lastIndex
              serializeLines(
                text,
                crop.uprightX,
                crop.uprightY,
                rotation,
                foilBytes = if (last) bytes else null,
                foilRowStride = if (last) crop.width else 0,
                foilWidth = if (last) crop.width else 0,
                foilHeight = if (last) crop.height else 0,
                isCroppedBand = last,
              )
            }
            val finishedAt = SystemClock.elapsedRealtime()
            val photo = mutableMapOf<String, Any>(
              "width" to width,
              "height" to height,
              "lines" to (bandLines.firstOrNull() ?: emptyList()),
              "bottomLines" to if (bandLines.size > 1) bandLines.drop(1).flatten() else emptyList(),
              "bandLines" to bandLines,
              "nativeScan" to 2,
              "processingMs" to (finishedAt - now).toDouble(),
              "detection" to mapOf("rectangles" to detection.rectangles.map(::describe), "thermal" to heat),
              "cardCorners" to card.corners.map { mapOf("x" to it.x, "y" to it.y) },
            )
            val acquisition = acquisitionTimer.finishFrame(
              cycleId = effectiveCycleId,
              newlyLatchedOutlineMs = newlyLatchedOutlineMs,
              bandCompletedAtMs = bandLines.mapIndexed { index, lines ->
                if (!bandHasNonEmptyText(lines)) {
                  null
                } else {
                  val recorded = bandCompletedAt.get(index)
                  if (recorded > 0L) recorded else finishedAt
                }
              },
            )
            if (acquisition != null) photo["acquisition"] = acquisition.toPayload()
            if (artHash != null) photo["artHash"] = artHash
            if (artBytes != null) photo["art"] = hex(artBytes)
            if (faceSignatureFields != null) photo.putAll(faceSignatureFields)
            if (energy != null) photo["energy"] = energy
            if (matching.isSuccessful) matching.result?.let(photo::putAll)
            if (capture != null) photo["capture"] = capture
            if (regionColors != null) photo["regionColors"] = regionColors
            if (pendingSceneChanged) {
              photo["sceneChanged"] = true
              pendingSceneChanged = false
            }
            onText(photo)
          } finally {
            closeFrame()
            reading = false
          }
        }
    } else {
      val yPlane = frame.planes[0]
      val yRowStride = yPlane.rowStride
      val frameW = frame.width
      val frameH = frame.height
      val input = InputImage.fromMediaImage(image, rotation)
      recognizer.process(input)
        .addOnSuccessListener { text ->
          if (!active) return@addOnSuccessListener
          val photo = mutableMapOf<String, Any>(
            "width" to width,
            "height" to height,
            "lines" to serializeLines(
              text,
              0,
              0,
              rotation,
              foilBytes = plane,
              foilRowStride = yRowStride,
              foilWidth = frameW,
              foilHeight = frameH,
              isCroppedBand = false,
            ),
            "bottomLines" to emptyList<Map<String, Any>>(),
            "nativeScan" to 2,
            "processingMs" to (SystemClock.elapsedRealtime() - now).toDouble(),
            "detection" to mapOf("rectangles" to detection.rectangles.map(::describe), "thermal" to heat),
          )
          if (capture != null) photo["capture"] = capture
          if (pendingSceneChanged) {
            photo["sceneChanged"] = true
            pendingSceneChanged = false
          }
          onText(photo)
        }
        .addOnCompleteListener { frame.close() }
    }
  }

  private fun emitSameCard(
    width: Int,
    height: Int,
    card: Rectangle,
    detectionFields: Map<String, Any>,
    colorsHex: String?,
    now: Long,
    capture: Map<String, Any>?,
  ) {
    val photo = mutableMapOf<String, Any>(
      "width" to width,
      "height" to height,
      "lines" to emptyList<Map<String, Any>>(),
      "bottomLines" to emptyList<Map<String, Any>>(),
      "nativeScan" to 2,
      "sameCard" to true,
      "processingMs" to (SystemClock.elapsedRealtime() - now).toDouble(),
      "detection" to detectionFields,
      "cardCorners" to card.corners.map { mapOf("x" to it.x, "y" to it.y) },
    )
    if (colorsHex != null) photo["colors"] = colorsHex
    if (capture != null) photo["capture"] = capture
    appContext.mainQueue.launch { onText(photo) }
  }

  // why: these read the luma copy and the frame's own chroma planes, so they must run before the frame closes.
  private fun readCardPixels(
    image: android.media.Image,
    sensorWidth: Int,
    sensorHeight: Int,
    rotation: Int,
  ): Pair<EnergyLuma, EnergyPixels>? {
    if (
      image.planes.size < 3 ||
      sensorWidth < 2 ||
      sensorHeight < 2 ||
      plane.isEmpty() ||
      planeRowStride <= 0
    ) {
      return null
    }
    val lumaPlane = plane
    val lumaStride = planeRowStride
    val lumaSize = lumaPlane.size
    val u = image.planes[1]
    val v = image.planes[2]
    val uBuffer = u.buffer
    val vBuffer = v.buffer
    val uRowStride = u.rowStride
    val uPixelStride = u.pixelStride
    val vRowStride = v.rowStride
    val vPixelStride = v.pixelStride
    val uLimit = uBuffer.limit()
    val vLimit = vBuffer.limit()
    val maxX = sensorWidth - 1
    val maxY = sensorHeight - 1
    fun sensorX(ux: Double, uy: Double): Int {
      val sx = when (rotation) {
        90 -> uy
        180 -> sensorWidth - ux
        270 -> sensorWidth - uy
        else -> ux
      }
      return sx.toFloat().roundToInt().coerceIn(0, maxX)
    }
    fun sensorY(ux: Double, uy: Double): Int {
      val sy = when (rotation) {
        90 -> sensorHeight - ux
        180 -> sensorHeight - uy
        270 -> ux
        else -> uy
      }
      return sy.toFloat().roundToInt().coerceIn(0, maxY)
    }
    return Pair(
      EnergyLuma { x, y ->
        val px = sensorX(x, y)
        val py = sensorY(x, y)
        val lumaIndex = py * lumaStride + px
        if (lumaIndex in 0 until lumaSize) lumaPlane[lumaIndex].toInt() and 0xff else 0
      },
      EnergyPixels { x, y, out ->
        val px = sensorX(x, y)
        val py = sensorY(x, y)
        val lumaIndex = py * lumaStride + px
        out[0] = if (lumaIndex in 0 until lumaSize) lumaPlane[lumaIndex].toInt() and 0xff else 0
        val cx = px ushr 1
        val cy = py ushr 1
        val uIndex = cy * uRowStride + cx * uPixelStride
        val vIndex = cy * vRowStride + cx * vPixelStride
        out[1] = if (uIndex in 0 until uLimit) uBuffer.get(uIndex).toInt() and 0xff else 128
        out[2] = if (vIndex in 0 until vLimit) vBuffer.get(vIndex).toInt() and 0xff else 128
      },
    )
  }

  private fun extractLuma(frame: ImageProxy, rotation: Int): Luma {
    val y = frame.planes[0]
    val buffer = y.buffer.duplicate().apply { rewind() }
    if (plane.size < buffer.remaining()) plane = ByteArray(buffer.remaining())
    buffer.get(plane, 0, buffer.remaining())
    planeRowStride = y.rowStride
    val step = maxOf(1, minOf(frame.width, frame.height) / DETECTION_SHORT_SIDE)
    return lumaFromPlane(plane, y.rowStride, frame.width, frame.height, rotation, step, detectorScratch)
  }

  private fun findCard(luma: Luma, width: Int, height: Int): CardDetection {
    val cover = cover(width, height)
    val guide = guide?.let { guide -> cover?.toFrame(guide, resources.displayMetrics.density) }
    val model = edgeModel
    val detection = if (model != null && guide != null && guide.width > 0) {
      model.find(luma, guide)?.let { CardDetector.judge(it, guide, minCardShare, cardAspect) }
        ?: CardDetection(null, emptyList())
    } else {
      CardDetector.detect(luma, guide, detectorScratch, minCardShare, cardAspect)
    }
    val card = detection.card
    if (card != null && cover != null) {
      lastCardAt = SystemClock.elapsedRealtime()
      showingCard = true
      outline.show(card.corners.map(cover::toView))
    } else if (showingCard && SystemClock.elapsedRealtime() - lastCardAt >= LOSE_CARD_AFTER_MS) {
      lose()
    }
    return detection
  }

  private fun lose(notifyTimer: Boolean = true) {
    showingCard = false
    if (notifyTimer) acquisitionTimer.onCardLost()
    outline.show(null)
  }

  /** why: matches PreviewView's FILL_CENTER, so the outline lands on the card in the preview. */
  private fun cover(frameWidth: Int, frameHeight: Int): Cover? {
    if (width == 0 || height == 0) return null
    val scale = maxOf(width.toFloat() / frameWidth, height.toFloat() / frameHeight)
    return Cover(scale, (width - frameWidth * scale) / 2, (height - frameHeight * scale) / 2)
  }

  fun release() {
    released = true
    active = false
    torchEnabled = false
    explicitTorchLevel = null
    torchCurrentlyOn = false
    pendingSceneChanged = false
    pendingSceneChangedForTimer = false
    motionGate.reset()
    acquisitionTimer.reset()
    recorder?.finish()
    recorder = null
    camera?.cameraControl?.enableTorch(false)
    camera = null
    useCases?.let { group -> cameraProvider?.unbind(*group.useCases.toTypedArray()) }
    recognizer.close()
    analysisExecutor.execute {
      edgeModel?.close()
      edgeModel = null
    }
    analysisExecutor.shutdown()
    matchingExecutor.execute {
      matcher?.close()
      matcher = null
    }
    matchingExecutor.shutdown()
  }
}

private fun uprightAngle(degrees: Float) = ((degrees + 540f) % 360f) - 180f

private fun describe(rectangle: Rectangle): Map<String, Any> {
  val description = mapOf("aspect" to rectangle.aspect.toDouble(), "share" to rectangle.share.toDouble())
  return rectangle.rejected?.let { description + ("rejected" to it.label) } ?: description
}

private class Cover(val scale: Float, val dx: Float, val dy: Float) {
  fun toView(point: Point) = Point(point.x * scale + dx, point.y * scale + dy)

  fun toFrame(box: Box, density: Float) =
    Box((box.x * density - dx) / scale, (box.y * density - dy) / scale, box.width * density / scale, box.height * density / scale)
}

private class CardOutline(context: Context) : View(context) {
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    color = Color.rgb(52, 199, 89)
    strokeWidth = 3 * resources.displayMetrics.density
    strokeJoin = Paint.Join.ROUND
  }
  private var path: Path? = null

  fun show(corners: List<Point>?) {
    path = corners?.let { points ->
      Path().apply {
        moveTo(points[0].x, points[0].y)
        for (index in 1 until points.size) lineTo(points[index].x, points[index].y)
        close()
      }
    }
    postInvalidate()
  }

  override fun onDraw(canvas: Canvas) {
    path?.let { canvas.drawPath(it, paint) }
  }
}
