package expo.modules.cardtextreader

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CardMatcherTest {
  private fun picture(vararg values: Int) = ByteArray(PICTURE_SIZE) { values.getOrElse(it) { 0 }.toByte() }

  private fun cards(vararg rows: Pair<String, ByteArray>): ByteBuffer {
    val ids = rows.map { it.first.toByteArray() }
    val file = ByteBuffer.allocate((2 * rows.size + 3) * 4 + ids.sumOf { it.size } + rows.size * PICTURE_SIZE)
      .order(ByteOrder.LITTLE_ENDIAN)
    repeat(2) { file.putInt(rows.size) }
    ids.runningFold(0) { at, id -> at + id.size }.forEach(file::putInt)
    rows.indices.reversed().forEach(file::putInt)
    ids.forEach(file::put)
    rows.reversed().forEach { file.put(it.second) }
    return file.rewind() as ByteBuffer
  }

  @Test fun `finds the closest cards whatever their length`() {
    val file = CardPictures.of(cards("a" to picture(1, 1), "b-10" to picture(-100, 0), "b-2" to picture(50, 0)))!!
    assertEquals(listOf("b-2", "a"), file.nearest(picture(120, 0), 2).map { it.id })
    val scores = file.scores(picture(120, 0), listOf("b-10", "missing", "b-2"))
    assertEquals(-1.0, scores[0]!!, 1e-6)
    assertNull(scores[1])
    assertEquals(1.0, scores[2]!!, 1e-6)
  }

  @Test fun `printings that share a picture score alike and name one of themselves`() {
    val pictures = listOf(picture(100, 0), picture(0, 100))
    val ids = listOf("a", "b", "c")
    val file = ByteBuffer.allocate((2 * ids.size + 3) * 4 + ids.size + pictures.size * PICTURE_SIZE)
      .order(ByteOrder.LITTLE_ENDIAN)
    listOf(3, 2, 0, 1, 2, 3, 0, 1, 1).forEach(file::putInt)
    ids.forEach { file.put(it.toByteArray()) }
    pictures.forEach(file::put)
    val cards = CardPictures.of(file.rewind() as ByteBuffer)!!
    assertEquals(listOf(0.0, 1.0, 1.0), cards.scores(picture(0, 50), ids))
    assertEquals(listOf("b", "a"), cards.nearest(picture(0, 50), 8).map { it.id })
  }

  @Test fun `searches every row of a long file`() {
    val rows = (100 until 200).map { it.toString() to picture(it - 100, 50) }.toTypedArray()
    val nearest = CardPictures.of(cards(*rows))!!.nearest(picture(100, 0), 100)
    assertEquals(rows.map { it.first }.reversed(), nearest.map { it.id })
  }

  @Test fun `refuses a file that was cut short`() {
    val file = cards("a" to picture(1))
    file.limit(file.limit() - 1)
    assertNull(CardPictures.of(file))
  }

  @Test fun `a picture survives its trip through hex`() {
    val bytes = ByteArray(PICTURE_SIZE) { (it - 128).toByte() }
    assertEquals(bytes.toList(), pictureBytes(hex(bytes))!!.toList())
    assertNull(pictureBytes("00"))
  }

  @Test fun `straightens a card on a sideways sensor`() {
    // The sensor sees the card turned: its left half is dark on the upright card.
    val pixels = FloatArray(MATCH_WIDTH * MATCH_HEIGHT * 3)
    val corners = listOf(Point(100f, 100f), Point(500f, 100f), Point(500f, 660f), Point(100f, 660f))
    straightenCard(
      corners,
      960,
      720,
      90,
      pixels,
      lumaAt = { _, sensorY -> if (720 - sensorY < 300) 20 else 220 },
      blueAt = { _, _ -> 128 },
      redAt = { _, _ -> 128 },
    )
    val middle = MATCH_HEIGHT / 2 * MATCH_WIDTH
    assertEquals(20f, pixels[(middle + 10) * 3], 1f)
    assertEquals(220f, pixels[(middle + MATCH_WIDTH - 10) * 3], 1f)
    val grid = colorGrid(pixels, 2, 1)
    assertEquals(20f, (grid[0].toInt() and 0xff).toFloat(), 2f)
    assertEquals(220f, (grid[3].toInt() and 0xff).toFloat(), 2f)
  }
}
