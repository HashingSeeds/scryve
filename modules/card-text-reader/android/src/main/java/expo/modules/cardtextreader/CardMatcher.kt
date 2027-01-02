package expo.modules.cardtextreader

import android.media.Image
import android.os.SystemClock
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.FutureTask
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlin.time.measureTimedValue
import org.tensorflow.lite.Interpreter
import org.tensorflow.lite.nnapi.NnApiDelegate

internal const val MATCH_WIDTH = 320
internal const val MATCH_HEIGHT = 448
private const val NEAREST_COUNT = 8
// why: on real cards a Pixel 6a's chip stays above 0.9999 of the CPU, and two different cards reach 0.94.
private const val MIN_CHIP_AGREEMENT = 0.999

internal data class ScanModelFiles(
  val model: File,
  val cards: File,
  val colorColumns: Int,
  val colorRows: Int,
)

/** The picture model on the phone's AI chip when it gets a delegate, which it then owns, or else on the CPU. */
private class PictureModel(file: File, val chip: NnApiDelegate? = null) {
  private val interpreter = try {
    Interpreter(file, Interpreter.Options().setNumThreads(2).apply { chip?.let(::addDelegate) })
  } catch (error: Exception) {
    chip?.close()
    throw error
  }
  private val input = ByteBuffer.allocateDirect(MATCH_WIDTH * MATCH_HEIGHT * 3 * Float.SIZE_BYTES)
    .order(ByteOrder.nativeOrder())
  private val output = Array(1) { FloatArray(PICTURE_SIZE) }

  init {
    check(interpreter.getInputTensor(0).numBytes() == input.capacity())
    check(interpreter.getOutputTensor(0).numElements() == PICTURE_SIZE)
  }

  fun run(pixels: FloatArray): FloatArray {
    input.rewind()
    input.asFloatBuffer().put(pixels)
    interpreter.run(input, output)
    check(chip?.hasErrors() != true)
    return output[0]
  }

  fun close() {
    interpreter.close()
    chip?.close()
  }
}

/** why: a phone's chip driver can fail, answer wrong or be slower than the CPU, so a test picture goes through both first. */
private fun openOnChip(file: File, cache: File): PictureModel? {
  val options = NnApiDelegate.Options()
    .setUseNnapiCpu(false)
    .setAllowFp16(true)
    .setExecutionPreference(NnApiDelegate.Options.EXECUTION_PREFERENCE_SUSTAINED_SPEED)
    // why: preparing the model for the chip takes over a second, and reopening the prepared one doesn't.
    .setCacheDir(cache.path)
    .setModelToken(file.name)
  val chip = runCatching { PictureModel(file, NnApiDelegate(options)) }.getOrNull() ?: return null
  val isBetter = runCatching {
    val blocks = FloatArray(MATCH_WIDTH * MATCH_HEIGHT * 3) {
      val column = it / 3 % MATCH_WIDTH / 32
      val row = it / 3 / MATCH_WIDTH / 32
      ((column * 37 + row * 91 + it % 3 * 53) * 31 % 256).toFloat()
    }
    val cpu = PictureModel(file)
    try {
      val onChip = measureTimedValue { chip.run(blocks) }
      val onCpu = measureTimedValue { cpu.run(blocks) }
      onChip.duration < onCpu.duration && cosine(onChip.value, onCpu.value) >= MIN_CHIP_AGREEMENT
    } finally {
      cpu.close()
    }
  }.getOrDefault(false)
  if (isBetter) return chip
  chip.close()
  return null
}

private fun cosine(a: FloatArray, b: FloatArray): Double {
  fun dot(x: FloatArray, y: FloatArray) = x.indices.sumOf { x[it].toDouble() * y[it] }
  return dot(a, b) / sqrt(dot(a, a) * dot(b, b))
}

/** Turns the outlined card into numbers that sit near its catalog picture's numbers. */
internal class CardMatcher(private val files: ScanModelFiles, chipCache: File) {
  private var model = PictureModel(files.model)
  // why: the first time takes about two seconds, so the CPU reads cards until the chip is ready.
  private var openingChip: FutureTask<PictureModel?>? =
    FutureTask { openOnChip(files.model, chipCache) }.also { Thread(it, "scan-chip").start() }
  private val pixels = FloatArray(MATCH_WIDTH * MATCH_HEIGHT * 3)

  init {
    CardPictures.at(files.cards)
  }

  /**
   * why: reads the frame's own planes, so the frame must stay open until `onCopied`, and a new camera
   * binding can't swap them. The model takes far longer than the copy, and only needs the copy.
   */
  fun read(
    image: Image,
    sensorWidth: Int,
    sensorHeight: Int,
    rotation: Int,
    corners: List<Point>,
    colorsOnly: Boolean,
    includeNearest: Boolean,
    onCopied: () -> Unit = {},
  ): Map<String, Any>? {
    val samplesColors = files.colorColumns > 0 && files.colorRows > 0
    if (colorsOnly && !samplesColors) return null
    val startedAt = SystemClock.elapsedRealtime()
    val y = image.planes[0]
    val u = image.planes[1]
    val v = image.planes[2]
    val yBuffer = y.buffer
    val uBuffer = u.buffer
    val vBuffer = v.buffer
    val yRow = y.rowStride
    val uRow = u.rowStride
    val vRow = v.rowStride
    val uStep = u.pixelStride
    val vStep = v.pixelStride
    straightenCard(
      corners,
      sensorWidth,
      sensorHeight,
      rotation,
      pixels,
      lumaAt = { x, y -> yBuffer.get(y * yRow + x).toInt() and 0xff },
      blueAt = { x, y -> uBuffer.get((y shr 1) * uRow + (x shr 1) * uStep).toInt() and 0xff },
      redAt = { x, y -> vBuffer.get((y shr 1) * vRow + (x shr 1) * vStep).toInt() and 0xff },
    )
    onCopied()
    val fields = mutableMapOf<String, Any>()
    if (samplesColors) fields["colors"] = hex(colorGrid(pixels, files.colorColumns, files.colorRows))
    if (colorsOnly) return fields
    val numbers = runModel()
    val largest = numbers.maxOf { abs(it) }
    if (!largest.isFinite() || largest <= 0f) return null
    val picture = ByteArray(PICTURE_SIZE) { (numbers[it] / largest * 127).roundToInt().toByte() }
    fields["picture"] = hex(picture)
    if (includeNearest) {
      nearest(picture)?.let { fields["nearest"] = it }
    }
    fields["pictureMs"] = (SystemClock.elapsedRealtime() - startedAt).toDouble()
    return fields
  }

  fun nearest(picture: ByteArray): List<Map<String, Any>>? =
    CardPictures.at(files.cards)
      ?.nearest(picture, NEAREST_COUNT)
      ?.map { mapOf("id" to it.id, "score" to it.score) }

  private fun runModel(): FloatArray {
    if (openingChip?.isDone == true) {
      openingChip?.get()?.let {
        model.close()
        model = it
      }
      openingChip = null
    }
    return try {
      model.run(pixels)
    } catch (error: Exception) {
      if (model.chip == null) throw error
      model.close()
      model = PictureModel(files.model)
      model.run(pixels)
    }
  }

  fun close() {
    model.close()
    // why: the chip may still be opening, and waiting here would hold up the next game's cards.
    openingChip?.let { Thread { it.get()?.close() }.start() }
  }
}

/** The card in a coarse grid of red, green and blue, for watching how its shine moves. */
internal fun colorGrid(pixels: FloatArray, columns: Int, rows: Int): ByteArray {
  val grid = ByteArray(columns * rows * 3)
  var at = 0
  for (row in 0 until rows) {
    val ys = row * MATCH_HEIGHT / rows until (row + 1) * MATCH_HEIGHT / rows
    for (column in 0 until columns) {
      val xs = column * MATCH_WIDTH / columns until (column + 1) * MATCH_WIDTH / columns
      for (channel in 0 until 3) {
        var sum = 0f
        for (y in ys) for (x in xs) sum += pixels[(y * MATCH_WIDTH + x) * 3 + channel]
        grid[at++] = (sum / (ys.count() * xs.count())).toInt().coerceIn(0, 255).toByte()
      }
    }
  }
  return grid
}

/**
 * Fills `pixels` with the card pulled straight, as rows of red, green and blue from 0 to 255.
 * The three lookups give one sensor pixel's full-range BT.601 values.
 */
internal inline fun straightenCard(
  corners: List<Point>,
  sensorWidth: Int,
  sensorHeight: Int,
  rotation: Int,
  pixels: FloatArray,
  lumaAt: (Int, Int) -> Int,
  blueAt: (Int, Int) -> Int,
  redAt: (Int, Int) -> Int,
) {
  // Maps the unit square onto the card's corners in perspective: top left, top right, bottom right, bottom left.
  val (p0, p1, p2, p3) = corners
  val dx1 = p1.x - p2.x
  val dx2 = p3.x - p2.x
  val sx = p0.x - p1.x + p2.x - p3.x
  val dy1 = p1.y - p2.y
  val dy2 = p3.y - p2.y
  val sy = p0.y - p1.y + p2.y - p3.y
  val det = dx1 * dy2 - dx2 * dy1
  val g = (sx * dy2 - dx2 * sy) / det
  val h = (dx1 * sy - sx * dy1) / det
  val a = p1.x - p0.x + g * p1.x
  val b = p3.x - p0.x + h * p3.x
  val d = p1.y - p0.y + g * p1.y
  val e = p3.y - p0.y + h * p3.y
  var at = 0
  for (row in 0 until MATCH_HEIGHT) {
    for (column in 0 until MATCH_WIDTH) {
      var light = 0
      var x = 0
      var y = 0
      for (sample in 0 until SAMPLES) {
        val s = (column + 0.25f + 0.5f * (sample and 1)) / MATCH_WIDTH
        val t = (row + 0.25f + 0.5f * (sample shr 1)) / MATCH_HEIGHT
        val w = g * s + h * t + 1f
        val ux = (a * s + b * t + p0.x) / w
        val uy = (d * s + e * t + p0.y) / w
        val px = when (rotation) {
          90 -> uy
          180 -> sensorWidth - ux
          270 -> sensorWidth - uy
          else -> ux
        }
        val py = when (rotation) {
          90 -> sensorHeight - ux
          180 -> sensorHeight - uy
          270 -> ux
          else -> uy
        }
        x = px.toInt().coerceIn(0, sensorWidth - 1)
        y = py.toInt().coerceIn(0, sensorHeight - 1)
        light += lumaAt(x, y)
      }
      val luma = light.toFloat() / SAMPLES
      val blue = blueAt(x, y) - 128f
      val red = redAt(x, y) - 128f
      pixels[at++] = (luma + 1.402f * red).coerceIn(0f, 255f)
      pixels[at++] = (luma - 0.344136f * blue - 0.714136f * red).coerceIn(0f, 255f)
      pixels[at++] = (luma + 1.772f * blue).coerceIn(0f, 255f)
    }
  }
}

internal const val SAMPLES = 4
