package expo.modules.cardtextreader

import kotlin.math.roundToInt

internal const val ART_HASH_COLS = 9
internal const val ART_HASH_ROWS = 8
private const val ART_HASH_SAMPLES = 4

/**
 * 64-bit difference hash. Bit 0 is the most significant hex digit's top bit: each row of the
 * 9-wide sample emits eight bits, left sample greater than the one to its right.
 * The same bit order lives in `src/features/decks/artHash.ts`.
 */
fun differenceHash(cells: IntArray): String {
  require(cells.size == ART_HASH_COLS * ART_HASH_ROWS)
  var bits = 0L
  var index = 0
  for (row in 0 until ART_HASH_ROWS) {
    val start = row * ART_HASH_COLS
    for (col in 0 until ART_HASH_COLS - 1) {
      if (cells[start + col] > cells[start + col + 1]) {
        bits = bits or (1L shl (63 - index))
      }
      index += 1
    }
  }
  return bits.toULong().toString(16).padStart(16, '0')
}

fun artCellsFromUpright(
  width: Int,
  height: Int,
  lumaAt: (Int, Int) -> Int,
): IntArray {
  val cells = IntArray(ART_HASH_COLS * ART_HASH_ROWS)
  if (width < 2 || height < 2) return cells
  for (row in 0 until ART_HASH_ROWS) {
    for (col in 0 until ART_HASH_COLS) {
      var sum = 0
      for (j in 0 until ART_HASH_SAMPLES) {
        for (i in 0 until ART_HASH_SAMPLES) {
          val u = (col + (i + 0.5f) / ART_HASH_SAMPLES) / ART_HASH_COLS
          val v = (row + (j + 0.5f) / ART_HASH_SAMPLES) / ART_HASH_ROWS
          val x = (u * (width - 1)).roundToInt().coerceIn(0, width - 1)
          val y = (v * (height - 1)).roundToInt().coerceIn(0, height - 1)
          sum += lumaAt(x, y)
        }
      }
      cells[row * ART_HASH_COLS + col] = (sum + ART_HASH_SAMPLES * ART_HASH_SAMPLES / 2) /
        (ART_HASH_SAMPLES * ART_HASH_SAMPLES)
    }
  }
  return cells
}

/** why: CameraX's `rotation` is clockwise, matching `cropRect`, so a hash of the upright card matches a stored render. */
internal fun sensorPoint(
  uprightX: Float,
  uprightY: Float,
  sensorWidth: Int,
  sensorHeight: Int,
  rotation: Int,
): Pair<Float, Float> = when (rotation) {
  90 -> uprightY to (sensorHeight - uprightX)
  180 -> (sensorWidth - uprightX) to (sensorHeight - uprightY)
  270 -> (sensorWidth - uprightY) to uprightX
  else -> uprightX to uprightY
}

fun artHashForCard(
  plane: ByteArray,
  rowStride: Int,
  sensorWidth: Int,
  sensorHeight: Int,
  rotation: Int,
  corners: List<Point>,
  band: ScanBand,
): String? {
  if (corners.size < 4 || plane.isEmpty() || rowStride <= 0 || sensorWidth < 2 || sensorHeight < 2) {
    return null
  }
  val tl = corners[0]
  val tr = corners[1]
  val br = corners[2]
  val bl = corners[3]
  fun at(u: Float, v: Float): Int {
    val cardV = band.top + (band.bottom - band.top) * v
    val top = lerpPoint(tl, tr, u)
    val bottom = lerpPoint(bl, br, u)
    val point = lerpPoint(top, bottom, cardV)
    val (sx, sy) = sensorPoint(point.x, point.y, sensorWidth, sensorHeight, rotation)
    val x = sx.roundToInt().coerceIn(0, sensorWidth - 1)
    val y = sy.roundToInt().coerceIn(0, sensorHeight - 1)
    val index = y * rowStride + x
    if (index < 0 || index >= plane.size) return 0
    return plane[index].toInt() and 0xff
  }
  val cells = IntArray(ART_HASH_COLS * ART_HASH_ROWS)
  for (row in 0 until ART_HASH_ROWS) {
    for (col in 0 until ART_HASH_COLS) {
      var sum = 0
      val samples = ART_HASH_SAMPLES * ART_HASH_SAMPLES
      for (j in 0 until ART_HASH_SAMPLES) {
        for (i in 0 until ART_HASH_SAMPLES) {
          val u = (col + (i + 0.5f) / ART_HASH_SAMPLES) / ART_HASH_COLS
          val v = (row + (j + 0.5f) / ART_HASH_SAMPLES) / ART_HASH_ROWS
          sum += at(u, v)
        }
      }
      cells[row * ART_HASH_COLS + col] = (sum + samples / 2) / samples
    }
  }
  return differenceHash(cells)
}
