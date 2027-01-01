package expo.modules.cardtextreader

import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.tensorflow.lite.Interpreter

private const val CORNERS = 4

internal data class EdgeModelFile(val model: File, val reach: Float, val minScore: Float)

/**
 * Finds the front card's four corners. The model sees a grey picture `reach` times the guide's width,
 * centered on the guide, and answers with each corner's x, then each y, as shares of that picture,
 * then how sure it is that a whole card is there.
 */
internal class CardEdgeModel(private val file: EdgeModelFile) {
  // why: on a Pixel 6a a second thread doubles the time, since a model this small spends it waiting.
  private val interpreter = Interpreter(file.model, Interpreter.Options().setNumThreads(1))
  private val height: Int
  private val width: Int
  private val input: ByteBuffer
  private val pixels: FloatArray
  private val output = Array(1) { FloatArray(CORNERS * 2 + 1) }

  init {
    val shape = interpreter.getInputTensor(0).shape()
    height = shape[1]
    width = shape[2]
    pixels = FloatArray(width * height)
    input = ByteBuffer.allocateDirect(pixels.size * Float.SIZE_BYTES).order(ByteOrder.nativeOrder())
    check(interpreter.getInputTensor(0).numBytes() == input.capacity())
    check(interpreter.getOutputTensor(0).numElements() == output[0].size)
  }

  /** Top left, top right, bottom right, bottom left, in the upright frame's pixels. */
  fun find(luma: Luma, guide: Box): List<Point>? {
    val view = around(guide, file.reach, width, height)
    fill(pixels, luma, view, width, height)
    input.rewind()
    input.asFloatBuffer().put(pixels)
    interpreter.run(input, output)
    val answer = output[0]
    if (!answer.all { it.isFinite() } || answer[CORNERS * 2] < file.minScore) return null
    return (0 until CORNERS).map { corner ->
      Point(view.x + answer[corner] * view.width, view.y + answer[CORNERS + corner] * view.height)
    }
  }

  fun close() = interpreter.close()
}

internal fun around(guide: Box, reach: Float, width: Int, height: Int): Box {
  val across = guide.width * reach
  val down = across * height / width
  return Box(guide.x + (guide.width - across) / 2, guide.y + (guide.height - down) / 2, across, down)
}

/** why: past the frame's edge it repeats the last pixel, as the pictures the model learned from do. */
internal fun fill(pixels: FloatArray, luma: Luma, view: Box, width: Int, height: Int) {
  for (row in 0 until height) {
    for (column in 0 until width) {
      val at = luma.fromFrame(view.x + (column + 0.5f) * view.width / width, view.y + (row + 0.5f) * view.height / height)
      val x = at.x.coerceIn(0f, luma.width - 1f)
      val y = at.y.coerceIn(0f, luma.height - 1f)
      val left = x.toInt().coerceAtMost(luma.width - 2)
      val top = y.toInt().coerceAtMost(luma.height - 2)
      val across = x - left
      val down = y - top
      val i = top * luma.width + left
      val upper = luma.values[i] * (1 - across) + luma.values[i + 1] * across
      val lower = luma.values[i + luma.width] * (1 - across) + luma.values[i + luma.width + 1] * across
      pixels[row * width + column] = upper * (1 - down) + lower * down
    }
  }
}
