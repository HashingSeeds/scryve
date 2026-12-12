import { useCallback, useEffect, useRef, useState } from "react"
import { Pressable, type TextStyle, type ViewStyle } from "react-native"
import Constants from "expo-constants"
import { useFrameCallback, useSharedValue, type FrameInfo } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { Text } from "@/components/Text"

import { formatFrameStats, NO_FRAMES, recordFrame, type FrameStats } from "./frameStats"
import { formatPerfProbeLine } from "./perfMetrics"

// why: the dev client variant keeps the probe out of store, preview, and beta bundles even if an EAS environment sets the flag.
export const frameProbeEnabled =
  process.env.EXPO_PUBLIC_FRAME_PROBE === "1" &&
  Constants.expoConfig?.extra?.appVariant === "development"

function readoutLines(ui: FrameStats, js: FrameStats): [string, string, string] {
  return [formatFrameStats("ui", ui), formatFrameStats("js", js), formatPerfProbeLine()]
}

/** why: perf agents read these frame counters for the UI and JS threads, readable from an accessibility snapshot or a screenshot. Tap to reset. Mounted only when frameProbeEnabled; see .agents/skills/verify-perf. */
export function FrameProbe() {
  const insets = useSafeAreaInsets()
  const ui = useSharedValue(NO_FRAMES)
  const js = useRef(NO_FRAMES)
  const [lines, setLines] = useState<[string, string, string]>(() =>
    readoutLines(NO_FRAMES, NO_FRAMES),
  )

  const countUiFrame = useCallback(
    ({ timestamp }: FrameInfo) => {
      "worklet"
      ui.value = recordFrame(ui.value, timestamp)
    },
    [ui],
  )
  useFrameCallback(countUiFrame)

  useEffect(() => {
    let frame = requestAnimationFrame(function tick(now) {
      js.current = recordFrame(js.current, now)
      frame = requestAnimationFrame(tick)
    })
    // why: a slow refresh keeps the probe's own renders out of the JS numbers it reports.
    const refresh = setInterval(() => setLines(readoutLines(ui.value, js.current)), 500)
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(refresh)
    }
  }, [ui])

  const reset = useCallback(() => {
    ui.value = NO_FRAMES
    js.current = NO_FRAMES
    setLines(readoutLines(NO_FRAMES, NO_FRAMES))
  }, [ui])

  const label = `frame-probe ${lines.join(" ")}`
  return (
    <Pressable
      testID="frame-probe"
      accessibilityLabel={label}
      onPress={reset}
      style={[$probe, { top: insets.top, start: insets.left + 4 }]}
    >
      <Text style={$text} numberOfLines={1} allowFontScaling={false} text={lines[0]} />
      <Text style={$text} numberOfLines={1} allowFontScaling={false} text={lines[1]} />
      <Text style={$text} numberOfLines={1} allowFontScaling={false} text={lines[2]} />
    </Pressable>
  )
}

const $probe: ViewStyle = {
  position: "absolute",
  backgroundColor: "rgba(0, 0, 0, 0.7)",
  paddingHorizontal: 4,
  paddingVertical: 2,
}

const $text: TextStyle = {
  color: "#fff",
  fontSize: 10,
  lineHeight: 13,
  fontVariant: ["tabular-nums"],
}
