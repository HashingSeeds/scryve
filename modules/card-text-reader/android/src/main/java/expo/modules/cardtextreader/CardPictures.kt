package expo.modules.cardtextreader

import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import kotlin.math.sqrt

internal const val PICTURE_SIZE = 256
private const val ROWS_AT_ONCE = 64

internal data class NearestPicture(val id: String, val score: Double)

/**
 * Every printing's picture as 256 signed bytes, read straight from the file
 * scripts/scan-model/cards.py writes, which describes the layout.
 */
internal class CardPictures private constructor(private val bytes: ByteBuffer) {
  private val count = bytes.getInt(0)
  private val rowCount = bytes.getInt(4)
  private val idsAt = (2 * count + 3) * 4
  private val rowsAt = idsAt + bytes.getInt((count + 2) * 4)
  private val rowLengths = FloatArray(rowCount)
  private val firstIndexes = IntArray(rowCount)

  init {
    val values = ByteArray(PICTURE_SIZE)
    val at = bytes.duplicate()
    at.position(rowsAt)
    for (row in 0 until rowCount) {
      at.get(values)
      rowLengths[row] = sqrt(dot(values, 0, values).toFloat())
    }
    for (index in count - 1 downTo 0) firstIndexes[rowAt(index)] = index
  }

  private fun idStart(index: Int) = idsAt + bytes.getInt((index + 2) * 4)

  private fun rowAt(index: Int) = bytes.getInt((count + 3 + index) * 4)

  private fun rowOf(id: String): Int? {
    val wanted = id.toByteArray()
    var low = 0
    var high = count - 1
    while (low <= high) {
      val middle = (low + high) / 2
      val order = compareId(middle, wanted)
      if (order == 0) return rowAt(middle)
      if (order < 0) low = middle + 1 else high = middle - 1
    }
    return null
  }

  private fun compareId(index: Int, wanted: ByteArray): Int {
    val start = idStart(index)
    val length = idStart(index + 1) - start
    for (i in 0 until minOf(length, wanted.size)) {
      val order = (bytes.get(start + i).toInt() and 0xff) - (wanted[i].toInt() and 0xff)
      if (order != 0) return order
    }
    return length - wanted.size
  }

  private fun score(row: Int, values: ByteArray, from: Int, picture: ByteArray, length: Float): Float {
    val rowLength = rowLengths[row]
    return if (rowLength > 0) dot(values, from, picture) / (rowLength * length) else 0f
  }

  /** why: a more complex loop stops Android from multiplying many bytes at once, and no test notices the slowdown. */
  private fun dot(values: ByteArray, from: Int, picture: ByteArray): Int {
    var sum = 0
    for (i in 0 until PICTURE_SIZE) sum += values[from + i] * picture[i]
    return sum
  }

  private fun lengthOf(picture: ByteArray) =
    sqrt(picture.sumOf { it * it }.toFloat()).coerceAtLeast(Float.MIN_VALUE)

  fun scores(picture: ByteArray, ids: List<String>): List<Double?> {
    val length = lengthOf(picture)
    val values = ByteArray(PICTURE_SIZE)
    val at = bytes.duplicate()
    return ids.map { id ->
      rowOf(id)?.let { row ->
        at.position(rowsAt + row * PICTURE_SIZE)
        at.get(values)
        score(row, values, 0, picture, length).toDouble()
      }
    }
  }

  fun nearest(picture: ByteArray, limit: Int): List<NearestPicture> {
    val length = lengthOf(picture)
    val values = ByteArray(ROWS_AT_ONCE * PICTURE_SIZE)
    val at = bytes.duplicate()
    at.position(rowsAt)
    val rows = IntArray(limit)
    val scores = FloatArray(limit) { Float.NEGATIVE_INFINITY }
    for (row in 0 until rowCount) {
      val from = row % ROWS_AT_ONCE * PICTURE_SIZE
      if (from == 0) at.get(values, 0, minOf(values.size, at.remaining()))
      val score = score(row, values, from, picture, length)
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
    return (0 until minOf(limit, rowCount)).map { place ->
      NearestPicture(idOf(firstIndexes[rows[place]]), scores[place].toDouble())
    }
  }

  private fun idOf(index: Int): String {
    val start = idStart(index)
    return String(ByteArray(idStart(index + 1) - start) { bytes.get(start + it) })
  }

  companion object {
    private var path: String? = null
    private var open: CardPictures? = null

    /** why: the camera and the JS thread open files at the same time, and without the lock one could get the other game's pictures. */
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
      val idsAt = (2L * count + 3) * 4
      if (count <= 0 || bytes.limit() <= idsAt) return null
      val size = idsAt + bytes.getInt((count + 2) * 4) + bytes.getInt(4).toLong() * PICTURE_SIZE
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
