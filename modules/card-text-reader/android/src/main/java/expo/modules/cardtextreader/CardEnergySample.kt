package expo.modules.cardtextreader

/** A card-relative grid: `cols` x `rows` cells over u `left..right`, v `top..bottom` (v from the card top). */
internal data class EnergyGrid(
  val left: Double,
  val right: Double,
  val top: Double,
  val bottom: Double,
  val cols: Int,
  val rows: Int,
  val subsamples: Int,
)

internal val ENERGY_CENTER_GRID = EnergyGrid(0.22, 0.78, 0.28, 0.72, 20, 20, 5)
internal val ENERGY_BODY_GRID = EnergyGrid(0.14, 0.86, 0.20, 0.82, 12, 16, 3)
internal val ENERGY_LOWER_GRID = EnergyGrid(0.14, 0.86, 0.68, 0.86, 64, 16, 3)

private const val ENERGY_HEX = "0123456789abcdef"

/** Full-range BT.601 luma of the upright pixel at (x, y). */
internal fun interface EnergyLuma {
  fun at(x: Double, y: Double): Int
}

/** Writes full-range BT.601 Y, Cb, Cr of the upright pixel at (x, y) into `out`. */
internal fun interface EnergyPixels {
  fun at(x: Double, y: Double, out: IntArray)
}

private fun appendHexByte(out: StringBuilder, total: Int, samples: Int) {
  val value = ((total + samples / 2) / samples).coerceIn(0, 255)
  out.append(ENERGY_HEX[value ushr 4])
  out.append(ENERGY_HEX[value and 15])
}

/** Box-averaged luma cells of one grid as hex (1 byte per cell). */
internal fun energyLumaGridHex(grid: EnergyGrid, corners: List<Point>, luma: EnergyLuma): String {
  val tlX = corners[0].x.toDouble()
  val tlY = corners[0].y.toDouble()
  val trX = corners[1].x.toDouble()
  val trY = corners[1].y.toDouble()
  val brX = corners[2].x.toDouble()
  val brY = corners[2].y.toDouble()
  val blX = corners[3].x.toDouble()
  val blY = corners[3].y.toDouble()
  val steps = grid.subsamples
  val samples = steps * steps
  val out = StringBuilder(grid.cols * grid.rows * 2)
  for (row in 0 until grid.rows) {
    for (col in 0 until grid.cols) {
      var sumY = 0
      for (j in 0 until steps) {
        val v = grid.top + (grid.bottom - grid.top) * (row + (j + 0.5) / steps) / grid.rows
        for (i in 0 until steps) {
          val u = grid.left + (grid.right - grid.left) * (col + (i + 0.5) / steps) / grid.cols
          val topX = tlX + (trX - tlX) * u
          val topY = tlY + (trY - tlY) * u
          val bottomX = blX + (brX - blX) * u
          val bottomY = blY + (brY - blY) * u
          sumY += luma.at(topX + (bottomX - topX) * v, topY + (bottomY - topY) * v)
        }
      }
      appendHexByte(out, sumY, samples)
    }
  }
  return out.toString()
}

/** Box-averaged YCbCr cells of one grid as hex (3 bytes per cell). */
internal fun energyColorGridHex(grid: EnergyGrid, corners: List<Point>, pixels: EnergyPixels): String {
  val tlX = corners[0].x.toDouble()
  val tlY = corners[0].y.toDouble()
  val trX = corners[1].x.toDouble()
  val trY = corners[1].y.toDouble()
  val brX = corners[2].x.toDouble()
  val brY = corners[2].y.toDouble()
  val blX = corners[3].x.toDouble()
  val blY = corners[3].y.toDouble()
  val steps = grid.subsamples
  val samples = steps * steps
  val pixel = IntArray(3)
  val out = StringBuilder(grid.cols * grid.rows * 6)
  for (row in 0 until grid.rows) {
    for (col in 0 until grid.cols) {
      var sumY = 0
      var sumCb = 0
      var sumCr = 0
      for (j in 0 until steps) {
        val v = grid.top + (grid.bottom - grid.top) * (row + (j + 0.5) / steps) / grid.rows
        for (i in 0 until steps) {
          val u = grid.left + (grid.right - grid.left) * (col + (i + 0.5) / steps) / grid.cols
          val topX = tlX + (trX - tlX) * u
          val topY = tlY + (trY - tlY) * u
          val bottomX = blX + (brX - blX) * u
          val bottomY = blY + (brY - blY) * u
          pixels.at(topX + (bottomX - topX) * v, topY + (bottomY - topY) * v, pixel)
          sumY += pixel[0]
          sumCb += pixel[1]
          sumCr += pixel[2]
        }
      }
      appendHexByte(out, sumY, samples)
      appendHexByte(out, sumCb, samples)
      appendHexByte(out, sumCr, samples)
    }
  }
  return out.toString()
}

/** Samples the regions src/features/decks/energySymbol.ts reads to name a Basic Energy's type. */
internal fun energySample(
  corners: List<Point>,
  luma: EnergyLuma,
  pixels: EnergyPixels,
): Map<String, String>? {
  if (corners.size < 4) return null
  return mapOf(
    "center" to energyLumaGridHex(ENERGY_CENTER_GRID, corners, luma),
    "body" to energyColorGridHex(ENERGY_BODY_GRID, corners, pixels),
    "lower" to energyLumaGridHex(ENERGY_LOWER_GRID, corners, luma),
  )
}
