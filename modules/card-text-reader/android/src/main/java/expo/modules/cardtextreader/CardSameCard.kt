package expo.modules.cardtextreader

import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

internal const val SAME_CARD_ART_COLUMNS = 16
internal const val SAME_CARD_ART_ROWS = 12
// why: same as CardSameCard.swift. Same-card pairs in clear stills scored at least 0.68 and different cards at most 0.66 on the art thumbnail.
internal const val SAME_CARD_ART_SAME = 0.82
internal const val SAME_CARD_ART_DIFFERENT = 0.30
internal const val SAME_CARD_PICTURE_SAME = 0.50

internal data class SameCardReference(val picture: ByteArray, val art: ByteArray)

internal fun parseSameCardReference(raw: Map<String, Any>?): SameCardReference? {
  val pictureHex = raw?.get("picture") as? String ?: return null
  val artHex = raw["art"] as? String ?: return null
  val picture = pictureBytes(pictureHex) ?: return null
  val art = sameCardBytes(artHex) ?: return null
  return SameCardReference(picture, art)
}

private fun sameCardBytes(hex: String): ByteArray? {
  if (hex.length != SAME_CARD_ART_COLUMNS * SAME_CARD_ART_ROWS * 3 * 2) return null
  val out = ByteArray(hex.length / 2)
  for (i in out.indices) {
    val high = Character.digit(hex[i * 2], 16)
    val low = Character.digit(hex[i * 2 + 1], 16)
    if (high < 0 || low < 0) return null
    out[i] = (high * 16 + low).toByte()
  }
  return out
}

private fun sameCardRgbGrid(
  corners: List<Point>,
  columns: Int,
  rows: Int,
  left: Double,
  right: Double,
  top: Double,
  bottom: Double,
  subsamples: Int,
  pixels: EnergyPixels,
): ByteArray {
  val tl = corners[0]
  val tr = corners[1]
  val br = corners[2]
  val bl = corners[3]
  val steps = maxOf(1, subsamples)
  val samples = (steps * steps).toDouble()
  val pixel = IntArray(3)
  val out = ByteArray(columns * rows * 3)
  var at = 0
  for (row in 0 until rows) {
    for (col in 0 until columns) {
      var red = 0.0
      var green = 0.0
      var blue = 0.0
      for (j in 0 until steps) {
        val v = top + (bottom - top) * (row + (j + 0.5) / steps) / rows
        for (i in 0 until steps) {
          val u = left + (right - left) * (col + (i + 0.5) / steps) / columns
          val topX = tl.x + (tr.x - tl.x) * u
          val topY = tl.y + (tr.y - tl.y) * u
          val bottomX = bl.x + (br.x - bl.x) * u
          val bottomY = bl.y + (br.y - bl.y) * u
          pixels.at(topX + (bottomX - topX) * v, topY + (bottomY - topY) * v, pixel)
          val y = pixel[0].toDouble()
          val cb = pixel[1].toDouble() - 128.0
          val cr = pixel[2].toDouble() - 128.0
          red += (y + 1.402 * cr).coerceIn(0.0, 255.0)
          green += (y - 0.344136 * cb - 0.714136 * cr).coerceIn(0.0, 255.0)
          blue += (y + 1.772 * cb).coerceIn(0.0, 255.0)
        }
      }
      out[at++] = (red / samples).roundToInt().coerceIn(0, 255).toByte()
      out[at++] = (green / samples).roundToInt().coerceIn(0, 255).toByte()
      out[at++] = (blue / samples).roundToInt().coerceIn(0, 255).toByte()
    }
  }
  return out
}

/** 16x12 color thumbnail of the card's art box, in the same card-relative place as the recorded tests. */
internal fun sameCardArtThumbnail(corners: List<Point>, pixels: EnergyPixels): ByteArray =
  sameCardRgbGrid(
    corners,
    SAME_CARD_ART_COLUMNS,
    SAME_CARD_ART_ROWS,
    25.0 / 320.0,
    295.0 / 320.0,
    50.0 / 448.0,
    245.0 / 448.0,
    3,
    pixels,
  )

/** Color grid for watching foil shine on a settled card, over the whole card. */
internal fun sameCardColors(corners: List<Point>, columns: Int, rows: Int, pixels: EnergyPixels): ByteArray =
  sameCardRgbGrid(corners, columns, rows, 0.0, 1.0, 0.0, 1.0, 2, pixels)

/** Cosine similarity of the two art thumbnails after removing each channel's mean. */
internal fun artSimilarity(a: ByteArray, b: ByteArray): Double? {
  if (a.size != b.size || a.isEmpty() || a.size % 3 != 0) return null
  val cells = a.size / 3
  val meansA = DoubleArray(3)
  val meansB = DoubleArray(3)
  for (cell in 0 until cells) {
    for (channel in 0 until 3) {
      meansA[channel] += (a[cell * 3 + channel].toInt() and 0xff).toDouble()
      meansB[channel] += (b[cell * 3 + channel].toInt() and 0xff).toDouble()
    }
  }
  for (channel in 0 until 3) {
    meansA[channel] /= cells
    meansB[channel] /= cells
  }
  var dot = 0.0
  var normA = 0.0
  var normB = 0.0
  for (cell in 0 until cells) {
    for (channel in 0 until 3) {
      val x = (a[cell * 3 + channel].toInt() and 0xff) - meansA[channel]
      val y = (b[cell * 3 + channel].toInt() and 0xff) - meansB[channel]
      dot += x * y
      normA += x * x
      normB += y * y
    }
  }
  val scale = sqrt(normA * normB)
  return if (scale > 0) dot / scale else 0.0
}

internal fun sameCardPictureSimilarity(a: ByteArray, b: ByteArray): Double? {
  if (a.size != b.size || a.isEmpty()) return null
  var dot = 0.0
  var normA = 0.0
  var normB = 0.0
  for (i in a.indices) {
    val x = a[i].toDouble()
    val y = b[i].toDouble()
    dot += x * y
    normA += x * x
    normB += y * y
  }
  val scale = sqrt(normA * normB)
  return if (scale > 0) dot / scale else 0.0
}
