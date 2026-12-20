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
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandCompletedAtMs = emptyList()))

    val outline1 = timer.recordOutline(c1, atMs = 1_120L)
    assertEquals(120L, outline1)
    assertFalse(bandHasNonEmptyText(listOf(mapOf("text" to "   \n"))))
    assertTrue(bandHasNonEmptyText(listOf(mapOf("text" to "Pikachu"))))

    val snap1 = timer.finishFrame(c1, newlyLatchedOutlineMs = outline1, bandCompletedAtMs = listOf(1_180L, null))
    assertNotNull(snap1)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap1!!.startSignal)
    assertEquals(120L, snap1.firstOutlineMs)
    assertEquals(listOf(180L, null), snap1.firstBandOcrMs)

    assertNull(timer.recordOutline(c1, atMs = 1_250L))
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandCompletedAtMs = listOf(1_280L, null)))

    val snap2 = timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandCompletedAtMs = listOf(1_320L, 1_360L))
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
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandCompletedAtMs = listOf(2_020L, 2_030L)))

    val outline2 = timer.recordOutline(c2, atMs = 2_050L)
    val snap = timer.finishFrame(c2, newlyLatchedOutlineMs = outline2, bandCompletedAtMs = listOf(2_070L, 2_095L))
    assertNotNull(snap)
    assertEquals(AcquisitionStartSignal.SCENE_CHANGED, snap!!.startSignal)
    assertEquals(50L, snap.firstOutlineMs)
    assertEquals(listOf(70L, 95L), snap.firstBandOcrMs)
  }

  @Test
  fun resetClearsActiveCycleAndPreventsStaleSamples() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    timer.reset()

    assertNull(timer.recordOutline(c1, atMs = 1_500L))
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandCompletedAtMs = listOf(1_510L, 1_520L)))

    val c2 = timer.beginFrame(atMs = 3_000L, sceneChanged = false, bandCount = 1)
    val outline2 = timer.recordOutline(c2, atMs = 3_030L)
    val snap = timer.finishFrame(c2, newlyLatchedOutlineMs = outline2, bandCompletedAtMs = listOf(3_075L))
    assertNotNull(snap)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap!!.startSignal)
    assertEquals(30L, snap.firstOutlineMs)
    assertEquals(listOf(75L), snap.firstBandOcrMs)
  }
}
