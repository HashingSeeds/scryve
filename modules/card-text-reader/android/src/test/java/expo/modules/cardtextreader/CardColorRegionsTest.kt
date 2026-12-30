package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Test

class CardColorRegionsTest {
  private val corners = listOf(Point(100f, 100f), Point(200f, 100f), Point(200f, 300f), Point(100f, 300f))
  private val region = mapOf<String, Any>(
    "key" to "leftEdge",
    "left" to -0.1,
    "right" to 0.1,
    "top" to 0.25,
    "bottom" to 0.75,
    "cols" to 2.0,
    "rows" to 1.0,
  )

  @Test
  fun samplesOutsideTheOutline() {
    val cells = colorRegionCells(parseColorRegions(listOf(region)), corners) { x, _, out ->
      out[0] = if (x < 100) 16 else 240
      out[1] = 128
      out[2] = 128
    }
    assertEquals(mapOf("leftEdge" to "108080f08080"), cells)
  }

  @Test
  fun skipsRegionsItCannotSample() {
    val bad = listOf(
      region - "key",
      region + ("left" to 0.2),
      region + ("cols" to 0.0),
      region + ("rows" to 65.0),
      region + ("top" to Double.NaN),
      region + ("right" to 3.0),
    )
    assertEquals(listOf("leftEdge"), parseColorRegions(bad + region).map { it.key })
    val large = region + mapOf("cols" to 64.0, "rows" to 60.0)
    assertEquals(2, parseColorRegions(listOf(large, large, region)).size)
  }
}
