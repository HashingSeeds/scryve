package expo.modules.cardtextreader

import kotlin.math.roundToInt

internal const val FACE_SIGNATURE_COLS = 24
internal const val FACE_SIGNATURE_ROWS = 32

private const val HEX_DIGITS = "0123456789abcdef"

/** Face-signature event fields, or null when disabled so neither hashing nor serialization runs. */
internal fun faceSignaturePayload(enabled: Boolean, compute: () -> String?): Map<String, Any>? {
  if (!enabled) return null
  val signature = compute() ?: return null
  return mapOf(
    "signature" to signature,
    "signatureCols" to FACE_SIGNATURE_COLS,
    "signatureRows" to FACE_SIGNATURE_ROWS,
  )
}

/**
 * Row-major luma bytes of the full detected card quad as lowercase hex, sampled at cell centers
 * in corner order TL, TR, BR, BL. JS owns regions and rotation hypotheses.
 */
fun faceSignatureForCard(
  plane: ByteArray,
  rowStride: Int,
  sensorWidth: Int,
  sensorHeight: Int,
  rotation: Int,
  corners: List<Point>,
): String? {
  if (corners.size < 4 || plane.isEmpty() || rowStride <= 0 || sensorWidth < 2 || sensorHeight < 2) {
    return null
  }
  val tl = corners[0]
  val tr = corners[1]
  val br = corners[2]
  val bl = corners[3]
  fun lumaAt(u: Float, v: Float): Int {
    val top = lerpPoint(tl, tr, u)
    val bottom = lerpPoint(bl, br, u)
    val point = lerpPoint(top, bottom, v)
    val (sx, sy) = sensorPoint(point.x, point.y, sensorWidth, sensorHeight, rotation)
    val x = sx.roundToInt().coerceIn(0, sensorWidth - 1)
    val y = sy.roundToInt().coerceIn(0, sensorHeight - 1)
    val index = y * rowStride + x
    if (index !in plane.indices) return 0
    return plane[index].toInt() and 0xff
  }
  val out = StringBuilder(FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS * 2)
  for (row in 0 until FACE_SIGNATURE_ROWS) {
    val v = (row + 0.5f) / FACE_SIGNATURE_ROWS
    for (col in 0 until FACE_SIGNATURE_COLS) {
      val u = (col + 0.5f) / FACE_SIGNATURE_COLS
      val value = lumaAt(u, v)
      out.append(HEX_DIGITS[value ushr 4])
      out.append(HEX_DIGITS[value and 15])
    }
  }
  return out.toString()
}
