package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CardJapaneseOcrTest {
  @Test
  fun recognizesJapaneseLanguageTags() {
    assertTrue(isJapaneseLanguageTag("ja"))
    assertTrue(isJapaneseLanguageTag("ja-JP"))
    assertTrue(isJapaneseLanguageTag("JA_jp"))
    assertTrue(isJapaneseLanguageTag(" ja-jp "))
    assertFalse(isJapaneseLanguageTag("en-US"))
    assertFalse(isJapaneseLanguageTag("zh-Hans"))
    assertFalse(isJapaneseLanguageTag("japen"))
    assertFalse(isJapaneseLanguageTag(""))
  }

  @Test
  fun selectsScriptPerBandWithoutRunningJapaneseOnLatinBands() {
    assertEquals(BandOcrScript.LATIN_ONLY, bandOcrScript(ScanBand(0f, 0.30f)))
    assertEquals(
      BandOcrScript.LATIN_ONLY,
      bandOcrScript(ScanBand(0.78f, 1f, languages = listOf("en-US"))),
    )
    assertEquals(
      BandOcrScript.JAPANESE_FIRST,
      bandOcrScript(ScanBand(0f, 0.30f, languages = listOf("ja-JP", "en-US"))),
    )
    assertEquals(
      BandOcrScript.LATIN_THEN_JAPANESE,
      bandOcrScript(ScanBand(0f, 0.30f, languages = listOf("en-US", "ja-JP"))),
    )
  }

  @Test
  fun parseScanBandsPreservesOptionalLanguagesPerBand() {
    val parsed = parseScanBands(
      listOf(
        mapOf("top" to 0.0, "bottom" to 0.30, "level" to "accurate", "languages" to listOf("ja-JP", "en-US")),
        mapOf("top" to 0.78, "bottom" to 1.0),
      ),
    )
    assertEquals(2, parsed?.size)
    assertEquals(listOf("ja-JP", "en-US"), parsed?.get(0)?.languages)
    assertNull(parsed?.get(1)?.languages)
    assertEquals(BandOcrScript.JAPANESE_FIRST, bandOcrScript(parsed!![0]))
    assertEquals(BandOcrScript.LATIN_ONLY, bandOcrScript(parsed[1]))
  }

  @Test
  fun capabilityReturnsFalseWithoutContext() {
    assertFalse(isJapaneseCardTextSupported(null))
  }

  @Test
  fun resolvesCheckStatusFromAvailabilityAndState() {
    assertEquals(
      JapaneseOcrStatusValue.UNAVAILABLE,
      resolveJapaneseOcrCheckStatus(
        supported = false,
        closed = false,
        currentState = JapaneseModelState.IDLE,
        moduleInstalled = false,
      ),
    )
    assertEquals(
      JapaneseOcrStatusValue.UNAVAILABLE,
      resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = true,
        currentState = JapaneseModelState.READY,
        moduleInstalled = true,
      ),
    )
    assertEquals(
      JapaneseOcrStatusValue.NOT_DOWNLOADED,
      resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = false,
        currentState = JapaneseModelState.IDLE,
        moduleInstalled = false,
      ),
    )
    assertEquals(
      JapaneseOcrStatusValue.READY,
      resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = false,
        currentState = JapaneseModelState.IDLE,
        moduleInstalled = true,
      ),
    )
    assertEquals(
      JapaneseOcrStatusValue.DOWNLOADING,
      resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = false,
        currentState = JapaneseModelState.DOWNLOADING,
        moduleInstalled = false,
      ),
    )
    assertEquals(
      JapaneseOcrStatusValue.FAILED,
      resolveJapaneseOcrCheckStatus(
        supported = true,
        closed = false,
        currentState = JapaneseModelState.FAILED,
        moduleInstalled = false,
      ),
    )
  }
}
