package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class CardEdgeModelTest {
  private val guide = Box(168f, 300f, 624f, 872f)

  @Test
  fun centersTheModelsPictureOnTheGuide() {
    val view = around(guide, reach = 1.5f, width = 160, height = 224)

    assertEquals(12f, view.x, 0.01f)
    assertEquals(80.8f, view.y, 0.01f)
    assertEquals(936f, view.width, 0.01f)
    assertEquals(1310.4f, view.height, 0.01f)
  }

  @Test
  fun readsTheFrameWhereTheModelLooksAndRepeatsItsEdge() {
    // why: brightness equal to the frame's own x makes a shifted or stretched picture show up as wrong numbers.
    val luma = Luma(240, 320, 4, FloatArray(240 * 320) { ((it % 240) + 0.5f) * 4 })
    val pixels = FloatArray(160 * 224)

    fill(pixels, luma, Box(-160f, 0f, 1600f, 2240f), 160, 224)

    assertEquals(2f, pixels[0], 0.01f)
    assertEquals(645f, pixels[80 * 1 + 160 * 50], 0.01f)
    assertEquals(958f, pixels[159], 0.01f)
  }

  @Test
  fun appliesTheSameRulesToTheModelsCorners() {
    val card = listOf(Point(180f, 320f), Point(780f, 320f), Point(780f, 1158f), Point(180f, 1158f))
    val squat = listOf(Point(180f, 320f), Point(780f, 320f), Point(780f, 920f), Point(180f, 920f))

    assertNotNull(CardDetector.judge(card, guide, 0.4f, CARD_ASPECT).card)
    assertNull(CardDetector.judge(squat, guide, 0.4f, CARD_ASPECT).card)
  }
}
