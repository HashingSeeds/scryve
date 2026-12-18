package expo.modules.cardtextreader

import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

private const val TEST_WIDTH = 200
private const val TEST_HEIGHT = 300
private const val TEST_STRIDE = 220
private const val SENSOR_STRIDE = 320

private fun decodeHex(hex: String): ByteArray {
  val out = ByteArray(hex.length / 2)
  for (i in out.indices) {
    val hi = Character.digit(hex[i * 2], 16)
    val lo = Character.digit(hex[i * 2 + 1], 16)
    out[i] = ((hi shl 4) or lo).toByte()
  }
  return out
}

private fun shade(x: Int, y: Int) = ((x * 7 + y * 3) % 256).toByte()

class CardFaceSignatureTest {
  @Test
  fun samplesCellCentersInRowMajorHexAcrossTheQuad() {
    val plane = ByteArray(TEST_STRIDE * TEST_HEIGHT)
    for (y in 0 until TEST_HEIGHT) {
      for (x in 0 until TEST_WIDTH) plane[y * TEST_STRIDE + x] = shade(x, y)
    }
    val corners = listOf(
      Point(20f, 40f),
      Point(180f, 40f),
      Point(180f, 260f),
      Point(20f, 260f),
    )

    val hex = faceSignatureForCard(
      plane,
      TEST_STRIDE,
      TEST_WIDTH,
      TEST_HEIGHT,
      rotation = 0,
      corners = corners,
    )

    assertNotNull(hex)
    assertEquals(FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS * 2, hex!!.length)
    val bytes = decodeHex(hex)
    assertEquals(FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS, bytes.size)
    val sampleRows = listOf(0, 1, FACE_SIGNATURE_ROWS - 1)
    val sampleCols = listOf(0, FACE_SIGNATURE_COLS - 1)
    for (row in sampleRows) {
      for (col in sampleCols) {
        val u = (col + 0.5f) / FACE_SIGNATURE_COLS
        val v = (row + 0.5f) / FACE_SIGNATURE_ROWS
        val x = (20f + 160f * u).roundToInt()
        val y = (40f + 220f * v).roundToInt()
        assertEquals(shade(x, y), bytes[row * FACE_SIGNATURE_COLS + col])
      }
    }
  }

  @Test
  fun uprightSamplesMatchTheSameGridFromASidewaysSensor() {
    val upright = ByteArray(TEST_WIDTH * TEST_HEIGHT)
    for (y in 0 until TEST_HEIGHT) {
      for (x in 0 until TEST_WIDTH) upright[y * TEST_WIDTH + x] = shade(x, y)
    }
    val sensor = ByteArray(SENSOR_STRIDE * TEST_WIDTH)
    for (y in 0 until TEST_HEIGHT) {
      for (x in 1 until TEST_WIDTH) {
        val sensorX = y
        val sensorY = TEST_WIDTH - x
        sensor[sensorY * SENSOR_STRIDE + sensorX] = shade(x, y)
      }
    }
    val corners = listOf(
      Point(20f, 40f),
      Point(180f, 40f),
      Point(180f, 260f),
      Point(20f, 260f),
    )

    val uprightSignature = faceSignatureForCard(
      upright,
      TEST_WIDTH,
      TEST_WIDTH,
      TEST_HEIGHT,
      rotation = 0,
      corners = corners,
    )
    val rotatedSignature = faceSignatureForCard(
      sensor,
      SENSOR_STRIDE,
      sensorWidth = TEST_HEIGHT,
      sensorHeight = TEST_WIDTH,
      rotation = 90,
      corners = corners,
    )

    assertEquals(uprightSignature, rotatedSignature)
  }

  @Test
  fun skipsBothHashingAndSerializationWhenDisabled() {
    var calls = 0
    val fields = faceSignaturePayload(enabled = false) {
      calls += 1
      "00"
    }

    assertNull(fields)
    assertEquals(0, calls)
  }

  @Test
  fun serializesTheSignatureBytesAndGridWhenEnabled() {
    val fields = faceSignaturePayload(enabled = true) { "abcd" }

    assertEquals(
      mapOf(
        "signature" to "abcd",
        "signatureCols" to FACE_SIGNATURE_COLS,
        "signatureRows" to FACE_SIGNATURE_ROWS,
      ),
      fields,
    )
  }

  @Test
  fun omitsSignatureFieldsWhenACardHasNoSignature() {
    var calls = 0
    val fields = faceSignaturePayload(enabled = true) {
      calls += 1
      null
    }

    assertNull(fields)
    assertEquals(1, calls)
  }
}

class ScanBandParsingTest {
  @Test
  fun clampsBeyondTheBandCapAndParsesOptionalCostFields() {
    val raw = List(MAX_SCAN_BANDS + 3) {
      mapOf<String, Any>(
        "top" to 0.1,
        "bottom" to 0.2,
        "level" to "fast",
        "fallback" to true,
      )
    }

    val bands = parseScanBands(raw)

    assertNotNull(bands)
    assertEquals(MAX_SCAN_BANDS, bands!!.size)
    assertEquals(ScanLevel.Fast, bands.first().level)
    assertEquals(true, bands.first().fallback)
  }
}
