package expo.modules.cardtextreader

import java.security.MessageDigest
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class CardEnergySampleTest {
  private val corners = listOf(Point(40f, 30f), Point(360f, 50f), Point(350f, 500f), Point(30f, 480f))
  private val lumaPattern = EnergyLuma { x, y ->
    val px = x.roundToInt()
    val py = y.roundToInt()
    (px * 7 + py * 3) % 256
  }
  private val colorPattern = EnergyPixels { x, y, out ->
    val px = x.roundToInt()
    val py = y.roundToInt()
    out[0] = (px * 7 + py * 3) % 256
    out[1] = (px + 2 * py) % 256
    out[2] = (3 * px + py) % 256
  }

  @Test
  fun matchesTheIosSampler() {
    var lumaCalls = 0
    var colorCalls = 0
    val sample = energySample(
      corners,
      luma = { x, y ->
        lumaCalls += 1
        lumaPattern.at(x, y)
      },
      pixels = { x, y, out ->
        colorCalls += 1
        colorPattern.at(x, y, out)
      },
    )!!
    assertEquals(800, sample.getValue("center").length)
    assertEquals(1152, sample.getValue("body").length)
    assertEquals(2048, sample.getValue("lower").length)
    assertEquals(19_216, lumaCalls)
    assertEquals(1_728, colorCalls)
    val joined = sample.getValue("center") + sample.getValue("body") + sample.getValue("lower")
    val digest = MessageDigest.getInstance("SHA-256").digest(joined.toByteArray())
      .joinToString("") { "%02x".format(it) }
    // Printed by ios/CardEnergySample.swift for the same corners and pattern.
    assertEquals("d958b9d62153ba71060139793ca6ea182bb0a826c96f75eb0795a4ec1dfd12e4", digest)
  }

  @Test
  fun needsFourCorners() {
    assertNull(energySample(corners.take(3), lumaPattern, colorPattern))
  }
}
