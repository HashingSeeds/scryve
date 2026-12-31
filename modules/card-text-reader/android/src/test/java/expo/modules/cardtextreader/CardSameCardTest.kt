package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CardSameCardTest {
  private val corners = listOf(
    Point(0f, 0f),
    Point(160f, 0f),
    Point(160f, 240f),
    Point(0f, 240f),
  )

  @Test fun `art thumbnail samples a constant color across the grid`() {
    val pixels = EnergyPixels { _, _, out ->
      out[0] = 100
      out[1] = 128
      out[2] = 128
    }
    val thumb = sameCardArtThumbnail(corners, pixels)
    assertEquals(SAME_CARD_ART_COLUMNS * SAME_CARD_ART_ROWS * 3, thumb.size)
    assertEquals(100, thumb[0].toInt() and 0xff)
    assertEquals(100, thumb[thumb.size - 1].toInt() and 0xff)
  }

  @Test fun `art similarity removes each channel's mean and ignores lighting offset`() {
    val a = ByteArray([20, 30, 40, 60, 50, 40, 20, 30, 40].map { it.toByte() }.toByteArray())
    val b = ByteArray(a.size) { (a[it].toInt() + 25).toByte() }
    assertEquals(1.0, artSimilarity(a, b)!!, 1e-6)
    val flat = ByteArray(a.size) { 80 }
    assertEquals(0.0, artSimilarity(a, flat)!!, 1e-6)
    assertNull(artSimilarity(a, ByteArray(4)))
  }

  @Test fun `picture similarity compares signed fingerprint bytes`() {
    val a = ByteArray(PICTURE_SIZE) { (it - 128).toByte() }
    val b = ByteArray(PICTURE_SIZE) { (-(it - 128)).toByte() }
    assertEquals(1.0, sameCardPictureSimilarity(a, a)!!, 1e-6)
    assertEquals(-1.0, sameCardPictureSimilarity(a, b)!!, 1e-6)
    assertNull(sameCardPictureSimilarity(a, ByteArray(4)))
  }

  @Test fun `a same-card reference needs one picture and one art thumbnail`() {
    val picture = ByteArray(PICTURE_SIZE) { it.toByte() }
    val art = ByteArray(SAME_CARD_ART_COLUMNS * SAME_CARD_ART_ROWS * 3) { it.toByte() }
    val parsed = parseSameCardReference(mapOf("picture" to hex(picture), "art" to hex(art)))
    assertNotNull(parsed)
    assertEquals(picture.toList(), parsed!!.picture.toList())
    assertEquals(art.toList(), parsed.art.toList())
    assertNull(parseSameCardReference(mapOf("picture" to hex(picture))))
    assertNull(parseSameCardReference(mapOf("picture" to hex(picture), "art" to "00")))
  }
}
