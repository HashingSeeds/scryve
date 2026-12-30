package expo.modules.cardtextreader

import org.junit.Assert.assertEquals
import org.junit.Test

class VideoClockTest {
  @Test
  fun leavesPausedTimeOutOfTheVideoPosition() {
    val clock = VideoClock(startedAt = 1_000)
    assertEquals(500, clock.position(1_500))
    clock.pause(2_000)
    assertEquals(1_000, clock.position(9_000))
    clock.resume(10_000)
    assertEquals(1_250, clock.position(10_250))
  }
}
