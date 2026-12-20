package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class CardAcquisitionTimerTest {
  @Test
  fun latchesOutlineAndPerBandOcrOncePerActiveCycle() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandHasText = emptyList(), atMs = 1_040L))

    val outline1 = timer.recordOutline(c1, atMs = 1_120L)
    assertEquals(120L, outline1)
    assertFalse(bandHasNonEmptyText(listOf(mapOf("text" to "   \n"))))
    assertTrue(bandHasNonEmptyText(listOf(mapOf("text" to "Pikachu"))))

    val snap1 = timer.finishFrame(c1, newlyLatchedOutlineMs = outline1, bandHasText = listOf(true, false), atMs = 1_180L)
    assertNotNull(snap1)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap1!!.startSignal)
    assertEquals(120L, snap1.firstOutlineMs)
    assertEquals(listOf(180L, null), snap1.firstBandOcrMs)

    assertNull(timer.recordOutline(c1, atMs = 1_250L))
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandHasText = listOf(true, false), atMs = 1_280L))

    val snap2 = timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandHasText = listOf(true, true), atMs = 1_360L)
    assertNotNull(snap2)
    assertNull(snap2!!.firstOutlineMs)
    assertEquals(listOf(null, 360L), snap2.firstBandOcrMs)
  }

  @Test
  fun resetsOnSceneChangedAndIgnoresStaleInFlightFrames() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    val c2 = timer.beginFrame(atMs = 2_000L, sceneChanged = true, bandCount = 2)

    assertNull(timer.recordOutline(c1, atMs = 2_010L))
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandHasText = listOf(true, true), atMs = 2_020L))

    val outline2 = timer.recordOutline(c2, atMs = 2_050L)
    val snap = timer.finishFrame(c2, newlyLatchedOutlineMs = outline2, bandHasText = listOf(true, true), atMs = 2_090L)
    assertNotNull(snap)
    assertEquals(AcquisitionStartSignal.SCENE_CHANGED, snap!!.startSignal)
    assertEquals(50L, snap.firstOutlineMs)
    assertEquals(listOf(90L, 90L), snap.firstBandOcrMs)
  }

  @Test
  fun resetClearsActiveCycleAndPreventsStaleSamples() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    timer.reset()

    assertNull(timer.recordOutline(c1, atMs = 1_500L))
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandHasText = listOf(true, true), atMs = 1_510L))

    val c2 = timer.beginFrame(atMs = 3_000L, sceneChanged = false, bandCount = 1)
    val outline2 = timer.recordOutline(c2, atMs = 3_030L)
    val snap = timer.finishFrame(c2, newlyLatchedOutlineMs = outline2, bandHasText = listOf(true), atMs = 3_075L)
    assertNotNull(snap)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap!!.startSignal)
    assertEquals(30L, snap.firstOutlineMs)
    assertEquals(listOf(75L), snap.firstBandOcrMs)
  }
}
