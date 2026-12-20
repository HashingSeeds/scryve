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

/** Writes full-range BT.601 Y, Cb, Cr of the upright pixel at (x, y) into `out`. */
internal fun interface EnergyPixels {
  fun at(x: Double, y: Double, out: IntArray)
}

/** Box-averaged cells of one grid, `channels` bytes per cell (1 = luma, 3 = Y Cb Cr), as hex. */
internal fun energyGridHex(grid: EnergyGrid, channels: Int, corners: List<Point>, pixels: EnergyPixels): String {
  val tl = corners[0]
  val tr = corners[1]
  val br = corners[2]
  val bl = corners[3]
  fun lerp(a: Double, b: Double, t: Double) = a + (b - a) * t
  val steps = grid.subsamples
  val samples = steps * steps
  val pixel = IntArray(3)
  val sum = IntArray(3)
  val out = StringBuilder(grid.cols * grid.rows * channels * 2)
  for (row in 0 until grid.rows) {
    for (col in 0 until grid.cols) {
      sum.fill(0)
      for (j in 0 until steps) {
        val v = grid.top + (grid.bottom - grid.top) * (row + (j + 0.5) / steps) / grid.rows
        for (i in 0 until steps) {
          val u = grid.left + (grid.right - grid.left) * (col + (i + 0.5) / steps) / grid.cols
          val topX = lerp(tl.x.toDouble(), tr.x.toDouble(), u)
          val topY = lerp(tl.y.toDouble(), tr.y.toDouble(), u)
          val bottomX = lerp(bl.x.toDouble(), br.x.toDouble(), u)
          val bottomY = lerp(bl.y.toDouble(), br.y.toDouble(), u)
          pixels.at(lerp(topX, bottomX, v), lerp(topY, bottomY, v), pixel)
          for (channel in 0 until 3) sum[channel] += pixel[channel]
        }
      }
      for (channel in 0 until channels) {
        val value = ((sum[channel] + samples / 2) / samples).coerceIn(0, 255)
        out.append(ENERGY_HEX[value ushr 4])
        out.append(ENERGY_HEX[value and 15])
      }
    }
  }
  return out.toString()
}

/** Samples the regions src/features/decks/energySymbol.ts reads to name a Basic Energy's type. */
internal fun energySample(corners: List<Point>, pixels: EnergyPixels): Map<String, String>? {
  if (corners.size < 4) return null
  return mapOf(
    "center" to energyGridHex(ENERGY_CENTER_GRID, 1, corners, pixels),
    "body" to energyGridHex(ENERGY_BODY_GRID, 3, corners, pixels),
    "lower" to energyGridHex(ENERGY_LOWER_GRID, 1, corners, pixels),
  )
}
