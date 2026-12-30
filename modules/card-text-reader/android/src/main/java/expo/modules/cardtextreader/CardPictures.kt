package expo.modules.cardtextreader

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import kotlin.math.sqrt

internal const val PICTURE_SIZE = 256

internal data class NearestPicture(val id: String, val score: Double)

/**
 * Every printing's picture as 256 signed bytes, read straight from the downloaded file:
 * count, count + 1 id offsets (Int32, little endian), the ids sorted by byte, then the rows.
 */
internal class CardPictures private constructor(private val bytes: ByteBuffer) {
  private val count = bytes.getInt(0)
  private val idsAt = 4 + (count + 1) * 4
  private val rowsAt = idsAt + bytes.getInt(4 + count * 4)

  private fun idStart(row: Int) = idsAt + bytes.getInt(4 + row * 4)

  private fun rowOf(id: String): Int? {
    val wanted = id.toByteArray()
    var low = 0
    var high = count - 1
    while (low <= high) {
      val middle = (low + high) / 2
      val order = compareId(middle, wanted)
      if (order == 0) return middle
      if (order < 0) low = middle + 1 else high = middle - 1
    }
    return null
  }

  private fun compareId(row: Int, wanted: ByteArray): Int {
    val start = idStart(row)
    val length = idStart(row + 1) - start
    for (i in 0 until minOf(length, wanted.size)) {
      val order = (bytes.get(start + i).toInt() and 0xff) - (wanted[i].toInt() and 0xff)
      if (order != 0) return order
    }
    return length - wanted.size
  }

  private fun score(row: Int, picture: ByteArray, length: Float, values: ByteArray, at: ByteBuffer): Float {
    at.position(rowsAt + row * PICTURE_SIZE)
    at.get(values, 0, PICTURE_SIZE)
    var dot = 0
    var squares = 0
    for (i in 0 until PICTURE_SIZE) {
      val value = values[i].toInt()
      dot += value * picture[i]
      squares += value * value
    }
    return if (squares > 0) dot / (sqrt(squares.toFloat()) * length) else 0f
  }

  private fun lengthOf(picture: ByteArray) =
    sqrt(picture.sumOf { it * it }.toFloat()).coerceAtLeast(Float.MIN_VALUE)

  fun scores(picture: ByteArray, ids: List<String>): List<Double?> {
    val length = lengthOf(picture)
    val values = ByteArray(PICTURE_SIZE)
    val at = bytes.duplicate()
    return ids.map { id -> rowOf(id)?.let { score(it, picture, length, values, at).toDouble() } }
  }

  fun nearest(picture: ByteArray, limit: Int): List<NearestPicture> {
    val length = lengthOf(picture)
    val values = ByteArray(PICTURE_SIZE)
    val at = bytes.duplicate()
    val rows = IntArray(limit)
    val scores = FloatArray(limit) { Float.NEGATIVE_INFINITY }
    for (row in 0 until count) {
      val score = score(row, picture, length, values, at)
      if (score <= scores[limit - 1]) continue
      var place = limit - 1
      while (place > 0 && score > scores[place - 1]) {
        scores[place] = scores[place - 1]
        rows[place] = rows[place - 1]
        place -= 1
      }
      scores[place] = score
      rows[place] = row
    }
    return (0 until minOf(limit, count)).map { NearestPicture(idOf(rows[it]), scores[it].toDouble()) }
  }

  private fun idOf(row: Int): String {
    val start = idStart(row)
    return String(ByteArray(idStart(row + 1) - start) { bytes.get(start + it) })
  }

  companion object {
    private var path: String? = null
    private var open: CardPictures? = null

    /** why: the camera and the JS thread both score printings, so they share one mapped file. */
    @Synchronized
    fun at(file: File): CardPictures? {
      if (path != file.path) {
        path = file.path
        open = runCatching { of(map(file)) }.getOrNull()
      }
      return open
    }

    fun of(bytes: ByteBuffer): CardPictures? {
      bytes.order(ByteOrder.LITTLE_ENDIAN)
      if (bytes.limit() < 8) return null
      val count = bytes.getInt(0)
      val idsAt = 4 + (count + 1L) * 4
      if (count <= 0 || bytes.limit() <= idsAt) return null
      val size = idsAt + bytes.getInt(4 + count * 4) + count.toLong() * PICTURE_SIZE
      return if (bytes.limit().toLong() == size) CardPictures(bytes) else null
    }

    private fun map(file: File): ByteBuffer =
      RandomAccessFile(file, "r").use { it.channel.map(FileChannel.MapMode.READ_ONLY, 0, it.length()) }
  }
}

internal fun hex(bytes: ByteArray): String {
  val digits = "0123456789abcdef"
  val out = CharArray(bytes.size * 2)
  for (i in bytes.indices) {
    val value = bytes[i].toInt() and 0xff
    out[i * 2] = digits[value ushr 4]
    out[i * 2 + 1] = digits[value and 15]
  }
  return String(out)
}

/** Reads the bytes `hex` wrote; null when they are not one picture. */
internal fun pictureBytes(hex: String): ByteArray? {
  if (hex.length != PICTURE_SIZE * 2) return null
  return ByteArray(PICTURE_SIZE) {
    val high = Character.digit(hex[it * 2], 16)
    val low = Character.digit(hex[it * 2 + 1], 16)
    if (high < 0 || low < 0) return null
    (high * 16 + low).toByte()
  }
}
