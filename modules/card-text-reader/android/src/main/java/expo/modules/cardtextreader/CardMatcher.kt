package expo.modules.cardtextreader

import android.media.Image
import android.os.SystemClock
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.roundToInt
import org.tensorflow.lite.Interpreter

internal const val MATCH_WIDTH = 320
internal const val MATCH_HEIGHT = 448
private const val NEAREST_COUNT = 8

internal data class ScanModelFiles(
  val model: File,
  val cards: File,
  val colorColumns: Int,
  val colorRows: Int,
)

/** Turns the outlined card into numbers that sit near its catalog picture's numbers. */
internal class CardMatcher(private val files: ScanModelFiles) {
  private val interpreter = Interpreter(files.model, Interpreter.Options().setNumThreads(2))
  private val pixels = FloatArray(MATCH_WIDTH * MATCH_HEIGHT * 3)
  private val input =
    ByteBuffer.allocateDirect(pixels.size * Float.SIZE_BYTES).order(ByteOrder.nativeOrder())
  private val output = Array(1) { FloatArray(PICTURE_SIZE) }
  private var matchedAt = 0L

  init {
    check(interpreter.getInputTensor(0).numBytes() == input.capacity())
    check(interpreter.getOutputTensor(0).numElements() == PICTURE_SIZE)
    CardPictures.at(files.cards)
  }

  /**
   * why: reads the luma copy and the frame's own chroma planes, so it must finish before the frame closes.
   * Within `restMs` of the last picture, it only samples colors, which keeps the phone cooler.
   */
  fun read(
    image: Image,
    luma: ByteArray,
    lumaStride: Int,
    sensorWidth: Int,
    sensorHeight: Int,
    rotation: Int,
    corners: List<Point>,
    restMs: Long,
  ): Map<String, Any>? {
    val startedAt = SystemClock.elapsedRealtime()
    val resting = startedAt - matchedAt < restMs
    val samplesColors = files.colorColumns > 0 && files.colorRows > 0
    if (resting && !samplesColors) return null
    val u = image.planes[1]
    val v = image.planes[2]
    val uBuffer = u.buffer
    val vBuffer = v.buffer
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
      lumaAt = { x, y -> luma[y * lumaStride + x].toInt() and 0xff },
      blueAt = { x, y -> uBuffer.get((y shr 1) * uRow + (x shr 1) * uStep).toInt() and 0xff },
      redAt = { x, y -> vBuffer.get((y shr 1) * vRow + (x shr 1) * vStep).toInt() and 0xff },
    )
    val fields = mutableMapOf<String, Any>()
    if (samplesColors) fields["colors"] = hex(colorGrid(pixels, files.colorColumns, files.colorRows))
    if (resting) return fields
    input.rewind()
    input.asFloatBuffer().put(pixels)
    interpreter.run(input, output)
    val largest = output[0].maxOf { abs(it) }
    if (!largest.isFinite() || largest <= 0f) return null
    val picture = ByteArray(PICTURE_SIZE) { (output[0][it] / largest * 127).roundToInt().toByte() }
    matchedAt = startedAt
    fields["picture"] = hex(picture)
    CardPictures.at(files.cards)?.let { cards ->
      fields["nearest"] =
        cards.nearest(picture, NEAREST_COUNT).map { mapOf("id" to it.id, "score" to it.score) }
    }
    fields["pictureMs"] = (SystemClock.elapsedRealtime() - startedAt).toDouble()
    return fields
  }

  fun close() = interpreter.close()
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
      // why: the card is about twice this size in the frame, so four samples a pixel stand in for the average.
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
      // why: the sensor keeps color at half the detail of light, so one sample a pixel saves time at little cost.
      val blue = blueAt(x, y) - 128f
      val red = redAt(x, y) - 128f
      pixels[at++] = (luma + 1.402f * red).coerceIn(0f, 255f)
      pixels[at++] = (luma - 0.344136f * blue - 0.714136f * red).coerceIn(0f, 255f)
      pixels[at++] = (luma + 1.772f * blue).coerceIn(0f, 255f)
    }
  }
}

internal const val SAMPLES = 4
