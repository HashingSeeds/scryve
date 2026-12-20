package expo.modules.cardtextreader

import kotlin.math.cos
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

private const val TABLE = 25f
private const val BORDER = 70f
private const val FRAME = 170f

class CardDetectorTest {
  private val guide = Box(55f, 65f, 130f, 182f)

  @Test
  fun findsACardOnADarkTable() {
    val card = card(60f, 70f, 120f)
    val luma = scene { paintCard(card) }

    assertCorners(card, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun followsASlightlyRotatedCard() {
    val card = rotate(card(60f, 70f, 120f), degrees = 7f)
    val luma = scene { paintCard(card) }

    assertCorners(card, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun picksTheFrontCardOverOnePeekingOutBehindIt() {
    val behind = card(80f, 52f, 120f)
    val front = card(60f, 70f, 120f)
    val luma = scene {
      paintCard(behind)
      paintCard(front)
    }

    assertCorners(front, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun picksTheFrontCardOverTheStackOfSleevesAroundIt() {
    val card = card(58f, 64f, 118f)
    val luma = scene {
      // why: a pile of clear sleeves reads as one wide, pale rectangle around the front card.
      paint(box(48f, 56f, 146f, 176f), 120f)
      paintCard(card)
    }

    assertCorners(card, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun neverPicksTheArtOrTextBoxInsideACard() {
    val card = card(60f, 70f, 120f)
    val luma = scene {
      paintCard(card)
      // why: boxes far bolder than the card's own border, as on a full-art card.
      paint(box(68f, 88f, 104f, 76f), 5f)
      paint(box(68f, 172f, 104f, 54f), 250f)
    }

    assertCorners(card, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun placesCornersInTheRecognizersUprightPixels() {
    // why: the back camera's sensor is landscape, and CameraX asks for a 90° turn to stand it up.
    val sensorWidth = 1280
    val sensorHeight = 960
    val card = card(240f, 280f, 480f)
    val plane = ByteArray(sensorWidth * sensorHeight)
    for (sy in 0 until sensorHeight) {
      for (sx in 0 until sensorWidth) {
        val upright = Point((sensorHeight - 1 - sy).toFloat(), sx.toFloat())
        plane[sy * sensorWidth + sx] = cardShade(card, upright).toInt().toByte()
      }
    }
    val luma = lumaFromPlane(plane, sensorWidth, sensorWidth, sensorHeight, rotation = 90, step = 4)

    assertCorners(card, CardDetector.detect(luma, Box(220f, 260f, 520f, 728f)).card?.corners, tolerance = 6f)
  }

  @Test
  fun findsACardInABinderPocketWithContinuousSeams() {
    val card = card(60f, 70f, 120f)
    val luma = scene {
      paint(box(59f, 0f, 2f, 320f), 90f)
      paint(box(179f, 0f, 2f, 320f), 90f)
      paint(box(0f, 69f, 240f, 2f), 90f)
      paint(box(0f, 237f, 240f, 2f), 90f)
      paint(card, FRAME)
      paint(box(90f, 120f, 60f, 60f), 40f)
    }

    assertCorners(card, CardDetector.detect(luma, guide).card?.corners)
  }

  @Test
  fun rejectsAnEmptyBinderPocket() {
    val luma = scene {
      paint(box(59f, 0f, 2f, 320f), 90f)
      paint(box(179f, 0f, 2f, 320f), 90f)
      paint(box(0f, 69f, 240f, 2f), 90f)
      paint(box(0f, 237f, 240f, 2f), 90f)
    }

    assertNull("empty binder pocket should not be detected", CardDetector.detect(luma, guide).card)
  }

  @Test
  fun rejectsAnEmptyBinderPocketWithGlare() {
    val luma = scene {
      paint(box(59f, 0f, 2f, 320f), 90f)
      paint(box(179f, 0f, 2f, 320f), 90f)
      paint(box(0f, 69f, 240f, 2f), 90f)
      paint(box(0f, 237f, 240f, 2f), 90f)
      paint(box(95f, 130f, 50f, 50f), 200f)
    }

    assertNull("empty binder pocket with glare should not be detected", CardDetector.detect(luma, guide).card)
  }
}

private class Scene(val width: Int, val height: Int) {
  val values = FloatArray(width * height) { TABLE }

  fun paint(quad: List<Point>, shade: Float) {
    for (y in 0 until height) {
      for (x in 0 until width) {
        if (inside(quad, Point(x + 0.5f, y + 0.5f))) values[y * width + x] = shade
      }
    }
  }

  fun paintCard(card: List<Point>) {
    paint(card, BORDER)
    paint(inset(card, 0.1f), FRAME)
  }
}

private fun scene(draw: Scene.() -> Unit): Luma {
  val scene = Scene(240, 320).apply(draw)
  return Luma(scene.width, scene.height, 1, scene.values)
}

private fun cardShade(card: List<Point>, point: Point) = when {
  inside(inset(card, 0.1f), point) -> FRAME
  inside(card, point) -> BORDER
  else -> TABLE
}

private fun box(x: Float, y: Float, width: Float, height: Float) =
  listOf(Point(x, y), Point(x + width, y), Point(x + width, y + height), Point(x, y + height))

private fun card(x: Float, y: Float, width: Float) = box(x, y, width, width * 88f / 63f)

private fun rotate(quad: List<Point>, degrees: Float): List<Point> {
  val radians = Math.toRadians(degrees.toDouble())
  val cx = quad.map { it.x }.average()
  val cy = quad.map { it.y }.average()
  return quad.map {
    Point(
      (cx + (it.x - cx) * cos(radians) - (it.y - cy) * sin(radians)).toFloat(),
      (cy + (it.x - cx) * sin(radians) + (it.y - cy) * cos(radians)).toFloat(),
    )
  }
}

private fun inset(quad: List<Point>, by: Float): List<Point> {
  val cx = quad.map { it.x }.average().toFloat()
  val cy = quad.map { it.y }.average().toFloat()
  return quad.map { Point(cx + (it.x - cx) * (1 - by), cy + (it.y - cy) * (1 - by)) }
}

private fun inside(quad: List<Point>, point: Point) = quad.indices.all { i ->
  val a = quad[i]
  val b = quad[(i + 1) % quad.size]
  (b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) >= 0
}

private fun assertCorners(expected: List<Point>, actual: List<Point>?, tolerance: Float = 2f) {
  assertNotNull("no card found", actual)
  expected.zip(actual!!).forEach { (want, got) ->
    assertEquals("x of $got, wanted $want", want.x, got.x, tolerance)
    assertEquals("y of $got, wanted $want", want.y, got.y, tolerance)
  }
}

class CardCropTest {
  private val corners = listOf(Point(240f, 280f), Point(720f, 280f), Point(720f, 950f), Point(240f, 950f))

  @Test
  fun aCutFromASidewaysSensorMapsBackOntoTheUprightCard() {
    // why: the back camera's 1280x960 sensor frame stands up as 960x1280 after a 90° turn.
    val crop = cropAround(corners, sensorWidth = 1280, sensorHeight = 960, rotation = 90, margin = 0f)
    val uprightRight = crop.uprightX + crop.height
    val uprightBottom = crop.uprightY + crop.width

    assertEquals(0, crop.left % 2)
    assertEquals(0, crop.top % 2)
    assertEquals(240f, crop.uprightX.toFloat(), 2f)
    assertEquals(280f, crop.uprightY.toFloat(), 2f)
    assertEquals(720f, uprightRight.toFloat(), 2f)
    assertEquals(950f, uprightBottom.toFloat(), 2f)
  }

  @Test
  fun anUprightSensorIsCutWhereTheCardIs() {
    val crop = cropAround(corners, sensorWidth = 960, sensorHeight = 1280, rotation = 0, margin = 0f)

    assertEquals(SensorCrop(240, 280, 480, 670, 240, 280), crop)
  }

  @Test
  fun defaultBandsKeepTheTitleAndCollectorCuts() {
    val crops = cropCardBands(corners, sensorWidth = 960, sensorHeight = 1280, rotation = 0, margin = 0f)

    assertEquals(2, crops.size)
    assertEquals(240, crops[0].uprightX)
    assertEquals(280, crops[0].uprightY)
    assertEquals(201f, crops[0].height.toFloat(), 4f)
    assertEquals(803f, crops[1].uprightY.toFloat(), 4f)
    assertEquals(950f, (crops[1].uprightY + crops[1].height).toFloat(), 4f)
  }

  @Test
  fun aMiddleBandIsCutFromTheCard() {
    val crops = cropCardBands(
      corners,
      sensorWidth = 960,
      sensorHeight = 1280,
      rotation = 0,
      margin = 0f,
      bands = listOf(ScanBand(0.60f, 0.74f)),
    )

    assertEquals(1, crops.size)
    assertEquals(280f + 670f * 0.60f, crops[0].uprightY.toFloat(), 3f)
    assertEquals(670f * 0.14f, crops[0].height.toFloat(), 4f)
  }
}

class CardArtHashTest {
  @Test
  fun bitsFollowLeftBrighterThanRight() {
    assertEquals("0000000000000000", differenceHash(IntArray(72)))
    assertEquals(
      "ffffffffffffffff",
      differenceHash(IntArray(72) { 8 - (it % 9) }),
    )
    assertEquals(
      "aaaaaaaaaaaaaaaa",
      differenceHash(IntArray(72) { index -> if ((index % 9) % 2 == 0) 1 else 0 }),
    )
  }

  @Test
  fun anUprightLeftBrightCardMatchesTheStoredHash() {
    val hash = hashCard(rotation = 0)
    assertEquals("0808080808080808", hash)
  }

  @Test
  fun everySensorRotationHashesTheSameUprightCard() {
    val upright = hashCard(rotation = 0, splitRows = true)
    assertEquals(upright, hashCard(rotation = 90, splitRows = true))
    assertEquals(upright, hashCard(rotation = 180, splitRows = true))
    assertEquals(upright, hashCard(rotation = 270, splitRows = true))
  }

  @Test
  fun reversingTheCardVerticallyChangesTheHash() {
    assertNotEquals(
      hashCard(rotation = 0, splitRows = true),
      hashCard(rotation = 0, splitRows = true, flipVertical = true),
    )
  }

  private fun hashCard(rotation: Int, splitRows: Boolean = false, flipVertical: Boolean = false): String {
    val uprightWidth = 960
    val uprightHeight = 1280
    val sideways = rotation == 90 || rotation == 270
    val sensorWidth = if (sideways) uprightHeight else uprightWidth
    val sensorHeight = if (sideways) uprightWidth else uprightHeight
    val stride = sensorWidth
    val plane = ByteArray(stride * sensorHeight)
    val left = 240f
    val right = 720f
    val top = 280f
    val bottom = 950f
    for (uy in top.toInt()..bottom.toInt()) {
      for (ux in left.toInt()..right.toInt()) {
        val u = (ux - left) / (right - left)
        val v = (uy - top) / (bottom - top)
        val topHalf = if (flipVertical) v >= 0.5f else v < 0.5f
        val bright = if (!splitRows || topHalf) u < 5f / 9f else u >= 5f / 9f
        val x: Int
        val y: Int
        when (rotation) {
          90 -> {
            x = uy.coerceIn(0, sensorWidth - 1)
            y = (sensorHeight - ux).coerceIn(0, sensorHeight - 1)
          }
          180 -> {
            x = (sensorWidth - ux).coerceIn(0, sensorWidth - 1)
            y = (sensorHeight - uy).coerceIn(0, sensorHeight - 1)
          }
          270 -> {
            x = (sensorWidth - uy).coerceIn(0, sensorWidth - 1)
            y = ux.coerceIn(0, sensorHeight - 1)
          }
          else -> {
            x = ux.coerceIn(0, sensorWidth - 1)
            y = uy.coerceIn(0, sensorHeight - 1)
          }
        }
        plane[y * stride + x] = if (bright) 255.toByte() else 0
      }
    }
    val corners = listOf(
      Point(left, top),
      Point(right, top),
      Point(right, bottom),
      Point(left, bottom),
    )
    return artHashForCard(
      plane,
      stride,
      sensorWidth,
      sensorHeight,
      rotation,
      corners,
      ScanBand(0f, 1f),
    ) ?: error("hash")
  }
}
