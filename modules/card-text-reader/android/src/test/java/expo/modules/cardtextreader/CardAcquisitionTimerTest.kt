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

    val outline1 = timer.recordOutline(c1, atMs = 1_120L, bandCount = 2)
    assertEquals(120L, outline1.firstOutlineMs)
    assertFalse(bandHasNonEmptyText(listOf(mapOf("text" to "   \n"))))
    assertTrue(bandHasNonEmptyText(listOf(mapOf("text" to "Pikachu"))))

    val snap1 = timer.finishFrame(outline1.cycleId, newlyLatchedOutlineMs = outline1.firstOutlineMs, bandCompletedAtMs = listOf(1_180L, null))
    assertNotNull(snap1)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap1!!.startSignal)
    assertEquals(120L, snap1.firstOutlineMs)
    assertEquals(listOf(180L, null), snap1.firstBandOcrMs)

    assertNull(timer.recordOutline(c1, atMs = 1_250L, bandCount = 2).firstOutlineMs)
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandCompletedAtMs = listOf(1_280L, null)))

    val snap2 = timer.finishFrame(c1, newlyLatchedOutlineMs = null, bandCompletedAtMs = listOf(1_320L, 1_360L))
    assertNotNull(snap2)
    assertNull(snap2!!.firstOutlineMs)
    assertEquals(listOf(null, 360L), snap2.firstBandOcrMs)
  }

  @Test
  fun measuresSecondAndThirdCardsAfterCardLostWithoutEmptyTableInflation() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    val o1 = timer.recordOutline(c1, atMs = 1_100L, bandCount = 2)
    timer.finishFrame(o1.cycleId, newlyLatchedOutlineMs = o1.firstOutlineMs, bandCompletedAtMs = listOf(1_150L, 1_200L))

    timer.onCardLost()
    val empty = timer.beginFrame(atMs = 5_000L, sceneChanged = false, bandCount = 2)
    assertNull(timer.finishFrame(empty, newlyLatchedOutlineMs = null, bandCompletedAtMs = emptyList()))

    val c2 = timer.beginFrame(atMs = 9_000L, sceneChanged = false, bandCount = 2)
    val o2 = timer.recordOutline(c2, atMs = 9_020L, bandCount = 2)
    assertNull(o2.firstOutlineMs)
    val snap2 = timer.finishFrame(o2.cycleId, newlyLatchedOutlineMs = o2.firstOutlineMs, bandCompletedAtMs = listOf(9_060L, 9_110L))
    assertNotNull(snap2)
    assertEquals(AcquisitionStartSignal.OUTLINE, snap2!!.startSignal)
    assertNull(snap2.firstOutlineMs)
    assertEquals(listOf(40L, 90L), snap2.firstBandOcrMs)

    val c2Held = timer.beginFrame(atMs = 9_150L, sceneChanged = false, bandCount = 2)
    val o2Held = timer.recordOutline(c2Held, atMs = 9_160L, bandCount = 2)
    assertNull(o2Held.firstOutlineMs)
    assertNull(timer.finishFrame(o2Held.cycleId, newlyLatchedOutlineMs = o2Held.firstOutlineMs, bandCompletedAtMs = listOf(9_180L, 9_190L)))

    timer.onCardLost()
    val c3 = timer.beginFrame(atMs = 12_000L, sceneChanged = false, bandCount = 2)
    val o3 = timer.recordOutline(c3, atMs = 12_010L, bandCount = 2)
    val snap3 = timer.finishFrame(o3.cycleId, newlyLatchedOutlineMs = o3.firstOutlineMs, bandCompletedAtMs = listOf(12_045L, 12_085L))
    assertNotNull(snap3)
    assertEquals(AcquisitionStartSignal.OUTLINE, snap3!!.startSignal)
    assertEquals(listOf(35L, 75L), snap3.firstBandOcrMs)
  }

  @Test
  fun resetsOnSceneChangedAndIgnoresStaleInFlightFrames() {
    val timer = CardAcquisitionTimer()

    val c1 = timer.beginFrame(atMs = 1_000L, sceneChanged = false, bandCount = 2)
    val c2 = timer.beginFrame(atMs = 2_000L, sceneChanged = true, bandCount = 2)

    assertNull(timer.recordOutline(c1, atMs = 2_010L, bandCount = 2).firstOutlineMs)
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandCompletedAtMs = listOf(2_020L, 2_030L)))

    val outline2 = timer.recordOutline(c2, atMs = 2_050L, bandCount = 2)
    val snap = timer.finishFrame(outline2.cycleId, newlyLatchedOutlineMs = outline2.firstOutlineMs, bandCompletedAtMs = listOf(2_070L, 2_095L))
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

    assertNull(timer.recordOutline(c1, atMs = 1_500L, bandCount = 2).firstOutlineMs)
    assertNull(timer.finishFrame(c1, newlyLatchedOutlineMs = 10L, bandCompletedAtMs = listOf(1_510L, 1_520L)))

    val c2 = timer.beginFrame(atMs = 3_000L, sceneChanged = false, bandCount = 1)
    val outline2 = timer.recordOutline(c2, atMs = 3_030L, bandCount = 1)
    val snap = timer.finishFrame(outline2.cycleId, newlyLatchedOutlineMs = outline2.firstOutlineMs, bandCompletedAtMs = listOf(3_075L))
    assertNotNull(snap)
    assertEquals(AcquisitionStartSignal.ACTIVE, snap!!.startSignal)
    assertEquals(30L, snap.firstOutlineMs)
    assertEquals(listOf(75L), snap.firstBandOcrMs)
  }
}
