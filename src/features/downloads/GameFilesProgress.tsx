import { useEffect, useRef, useState } from "react"
import { TouchableOpacity, View, type TextStyle, type ViewStyle } from "react-native"
import { useNetworkState } from "expo-network"

import { Text } from "@/components/Text"
import type { TxKeyPath } from "@/i18n"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { spacing } from "@/theme/spacing"

import { downloadedShare, type GameFiles } from "./gameFiles"

const READY_MS = 2_000
const HIT_SLOP = { top: 8, bottom: 8 }

type GameFilesProgressProps = {
  files: GameFiles
  game: string
  copy: Record<"downloading" | "needsWifi" | "ready", TxKeyPath>
  colors: { text: string; dim: string; track: string }
  style: ViewStyle
}

export function GameFilesProgress({ files, game, copy, colors, style }: GameFilesProgressProps) {
  const { theme } = useAppTheme()
  const connected = useNetworkState().isConnected !== false
  const installed = Boolean(files.useInstalled()?.games[game])
  const latest = files.useDownload()
  const download =
    !installed && latest.step !== "idle" && latest.games.includes(game) ? latest : undefined
  const step = download?.step
  const unmeasured = !installed && !download && latest.step !== "downloading"
  const sawDownload = useRef(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    if (connected && unmeasured) void files.measureWaiting(game)
  }, [connected, files, game, unmeasured])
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
      <View testID="game-files-ready" style={[$strip, style]}>
        <Text size="xs" style={[$text, { color: colors.text }]} tx={copy.ready} />
      </View>
    )
  }
  if (!download) return null
  if (download.step === "downloading") {
    const share = downloadedShare(download)
    return (
      <View
        testID="game-files-progress"
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={translate(copy.downloading, { share })}
        style={[$strip, style]}
      >
        <Text
          size="xs"
          style={[$text, { color: colors.text }]}
          tx={copy.downloading}
          txOptions={{ share }}
        />
        <View style={[$track, { backgroundColor: colors.track }]}>
          <View style={[$done, { width: `${share * 100}%`, backgroundColor: theme.colors.tint }]} />
        </View>
      </View>
    )
  }
  const paused = download.step === "paused"
  return (
    <TouchableOpacity
      testID={paused ? "game-files-use-mobile-data" : "game-files-retry"}
      accessibilityRole="button"
      hitSlop={HIT_SLOP}
      style={[$strip, style]}
      onPress={() => files.downloadOnce()}
    >
      <Text
        size="xs"
        style={[$text, { color: colors.dim }]}
        tx={paused ? copy.needsWifi : "decks:cardScan.matching.failed"}
      />
      {paused ? (
        <Text
          size="xs"
          weight="semiBold"
          style={[$text, { color: colors.text }]}
          tx="decks:cardScan.matching.useMobileData"
          txOptions={{ megabytes: Math.ceil(download.total / 1e6) }}
        />
      ) : (
        <Text
          size="xs"
          weight="semiBold"
          style={[$text, { color: colors.text }]}
          tx="common:retry"
        />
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
  paddingHorizontal: spacing.sm,
  paddingVertical: 5,
}
const $text: TextStyle = { textAlign: "center" }
const $track: ViewStyle = {
  position: "absolute",
  start: 0,
  end: 0,
  bottom: 0,
  height: 2,
}
const $done: ViewStyle = { height: "100%" }
