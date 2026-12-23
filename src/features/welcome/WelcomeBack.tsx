import { useEffect, useMemo } from "react"
import type { ViewStyle } from "react-native"
import { ActivityIndicator, View } from "react-native"
import { useQuery } from "convex/react"

import { Icon, type IconTypes } from "@/components/Icon"
import { ScryveMark } from "@/components/ScryveMark"
import { Text } from "@/components/Text"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import { useCollectionRevision } from "@/features/collection/collectionStore"
import { collectionTotals } from "@/features/collection/collectionView"
import {
  ConnectedProfileProvider,
  useConnectedProfile,
} from "@/features/connected/useConnectedProfile"
import type { NewestDeck } from "@/features/game/welcomeSettings"
import type { TxKeyPath } from "@/i18n"
import { formatNumber, formatOrMore } from "@/i18n/format"
import { MARK_SIZE, WelcomeButton, WelcomeFrame } from "@/screens/WelcomeFrame"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { api } from "../../../convex/_generated/api"

export interface WelcomeBackProps {
  ownerId: string
  onEmpty: () => void
  onContinue: (newestDeck?: NewestDeck) => void
}

/** why: shown until the counts arrive, or without them when the account can't be reached, so a returning player is never stuck here. */
export function WelcomeBack({ ownerId, onEmpty, onContinue }: WelcomeBackProps) {
  return (
    <ConvexQueryBoundary
      resetKey={ownerId}
      fallback={() => <Returning rows={[]} onContinue={() => onContinue()} />}
    >
      <ConnectedProfileProvider key={ownerId}>
        <AccountSummary onEmpty={onEmpty} onContinue={onContinue} />
      </ConnectedProfileProvider>
    </ConvexQueryBoundary>
  )
}

const RECENT_GAMES = { paginationOpts: { numItems: 25, cursor: null }, compact: true }

function AccountSummary({ onEmpty, onContinue }: Omit<WelcomeBackProps, "ownerId">) {
  const profile = useConnectedProfile()
  const ready = profile.status === "ready"
  const mine = useQuery(api.decks.listMine, ready ? { compact: true } : "skip")
  const games = useQuery(api.history.entries, ready ? RECENT_GAMES : "skip")
  const events = useQuery(api.events.mine, ready ? {} : "skip")
  const revision = useCollectionRevision()
  const cards = useMemo(() => {
    void revision
    return collectionTotals(COLLECTION_GAMES).reduce((sum, place) => sum + place.cards, 0)
  }, [revision])

  const loaded = mine && games && events
  const empty = Boolean(
    loaded && !mine.decks.length && !games.page.length && !events.length && !cards,
  )
  useEffect(() => {
    if (empty) onEmpty()
  }, [empty, onEmpty])

  if (!loaded && (ready || profile.status === "loading")) return <Loading />
  if (empty) return <Loading />

  const rows: readonly SummaryRow[] = loaded
    ? [
        {
          icon: "decks",
          tx: "common:appNavigation.decks",
          count: mine.decks.length,
        },
        {
          icon: "history",
          tx: "play:welcome.games",
          count: games.page.length,
          more: !games.isDone,
        },
        { icon: "cards", tx: "common:appNavigation.cards", count: cards },
        { icon: "events", tx: "common:appNavigation.events", count: events.length },
      ]
    : []
  return <Returning rows={rows} onContinue={() => onContinue(mine?.decks[0])} />
}

interface SummaryRow {
  icon: IconTypes
  tx: TxKeyPath
  count: number
  more?: boolean
}

function Returning({ rows, onContinue }: { rows: readonly SummaryRow[]; onContinue: () => void }) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  return (
    <WelcomeFrame
      top={<ScryveMark size={MARK_SIZE} />}
      headingTx="play:welcome.back"
      footer={
        <WelcomeButton
          testID="welcome-back-continue"
          tx="play:welcome.continue"
          onPress={onContinue}
        />
      }
    >
      <View>
        {rows
          .filter((row) => row.count > 0)
          .map(({ icon, tx, count, more }) => (
            <View key={icon} accessible style={themed($row)}>
              <Icon icon={icon} size={22} color={colors.textDim} />
              <Text tx={tx} weight="medium" style={$label} />
              <Text text={more ? formatOrMore(count) : formatNumber(count)} tone="dim" />
            </View>
          ))}
      </View>
    </WelcomeFrame>
  )
}

function Loading() {
  const {
    theme: { colors },
  } = useAppTheme()
  return (
    <View testID="welcome-back-loading" style={[$loading, { backgroundColor: colors.background }]}>
      <ScryveMark size={MARK_SIZE} />
      <ActivityIndicator color={colors.tint} />
    </View>
  )
}

const $loading: ViewStyle = { flex: 1, alignItems: "center", justifyContent: "center", gap: 24 }
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 48,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $label: ViewStyle = { flex: 1 }
