import { useEffect, useRef, useState } from "react"
import { TouchableOpacity, View, type TextStyle, type ViewStyle } from "react-native"
import { useNetworkState } from "expo-network"

import { Text } from "@/components/Text"
import { downloadedShare } from "@/features/downloads/gameFiles"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import { spacing } from "@/theme/spacing"

import { CAMERA_BACKING, CAMERA_HAIRLINE, ON_CAMERA, ON_CAMERA_DIM } from "./ScanControls"
import { scanModelFiles } from "./scanModel"

const READY_MS = 2_000
const HIT_SLOP = { top: 8, bottom: 8 }

export function ScanModelDownload({ game }: { game: string }) {
  const { theme } = useAppTheme()
  const connected = useNetworkState().isConnected !== false
  const installed = Boolean(scanModelFiles.useInstalled()?.games[game])
  const latest = scanModelFiles.useDownload()
  const download =
    !installed && latest.step !== "idle" && latest.games.includes(game) ? latest : undefined
  const step = download?.step
  const unmeasured = !installed && !download && latest.step !== "downloading"
  const sawDownload = useRef(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (connected && unmeasured) void scanModelFiles.measureWaiting(game)
  }, [connected, game, unmeasured])
  useEffect(() => {
    if (step === "downloading") sawDownload.current = true
    if (!installed || !sawDownload.current) return
    sawDownload.current = false
    setReady(true)
  }, [installed, step])
  useEffect(() => {
    if (!ready) return
    const timer = setTimeout(() => setReady(false), READY_MS)
    return () => clearTimeout(timer)
  }, [ready])

  if (ready) {
    return (
      <View testID="scan-model-ready" style={$strip}>
        <Text size="xs" style={$text} tx="decks:cardScan.matching.ready" />
      </View>
    )
  }
  if (!download) return null
  if (download.step === "downloading") {
    const share = downloadedShare(download)
    return (
      <View
        testID="scan-model-progress"
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={translate("decks:cardScan.matching.downloading", { share })}
        style={$strip}
      >
        <Text
          size="xs"
          style={$text}
          tx="decks:cardScan.matching.downloading"
          txOptions={{ share }}
        />
        <View style={$track}>
          <View style={[$done, { width: `${share * 100}%`, backgroundColor: theme.colors.tint }]} />
        </View>
      </View>
    )
  }
  const paused = download.step === "paused"
  return (
    <TouchableOpacity
      testID={paused ? "scan-model-use-mobile-data" : "scan-model-retry"}
      accessibilityRole="button"
      hitSlop={HIT_SLOP}
      style={$strip}
      onPress={() => (paused ? scanModelFiles.downloadOnce() : scanModelFiles.sync())}
    >
      <Text
        size="xs"
        style={[$text, $dim]}
        tx={paused ? "decks:cardScan.matching.needsWifi" : "decks:cardScan.matching.failed"}
      />
      {paused ? (
        <Text
          size="xs"
          weight="semiBold"
          style={$text}
          tx="decks:cardScan.matching.useMobileData"
          txOptions={{ megabytes: Math.ceil(download.total / 1e6) }}
        />
      ) : (
        <Text size="xs" weight="semiBold" style={$text} tx="common:retry" />
      )}
    </TouchableOpacity>
  )
}

const $strip: ViewStyle = {
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "center",
  columnGap: spacing.xs,
  marginHorizontal: spacing.sm,
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
  borderRadius: radius.sm,
  overflow: "hidden",
  backgroundColor: CAMERA_BACKING,
}
const $text: TextStyle = { color: ON_CAMERA, textAlign: "center" }
const $dim: TextStyle = { color: ON_CAMERA_DIM }
const $track: ViewStyle = {
  position: "absolute",
  start: 0,
  end: 0,
  bottom: 0,
  height: 2,
  backgroundColor: CAMERA_HAIRLINE,
}
const $done: ViewStyle = { height: "100%" }
