import { useMemo, useState } from "react"
import { View } from "react-native"
import type { ViewStyle } from "react-native"
import { useMutation } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Header, HeaderBack } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { Text } from "@/components/Text"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { useCollectionRevision } from "@/features/collection/collectionStore"
import { collectionEntryCount } from "@/features/collection/collectionView"
import { useToBuyRevision } from "@/features/collection/toBuyStore"
import { tradeUrl } from "@/features/trades/shareTrade"
import {
  copyDetail,
  pickedCents,
  theirPicks,
  yourPicks,
  type Picked,
  type TradePick,
} from "@/features/trades/tradeOffer"
import { TradePockets } from "@/features/trades/TradePockets"
import { formatConjunction, formatCopies, formatCurrency, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"
import { shareLink } from "@/utils/shareLink"

import { api } from "../../convex/_generated/api"

export type TradeView = Extract<
  FunctionReturnType<typeof api.pullLists.resolveSharedLink>,
  { kind: "trade" }
>["trade"]

const NOTHING_PICKED: Picked = {}

function describePicks(picks: readonly TradePick[], picked: Picked) {
  return formatConjunction(
    picks.flatMap((pick) => {
      const count = picked[pick.key] ?? 0
      if (!count) return []
      const detail = joinParts([
        pick.collectorNumber ? `#${pick.collectorNumber}` : "",
        copyDetail(pick),
      ])
      const name = detail ? `${pick.name} (${detail})` : pick.name
      return [count > 1 ? `${formatCopies(count)} ${name}` : name]
    }),
  )
}

export function SharedTradeScreen({ trade, onBack }: { trade: TradeView; onBack: () => void }) {
  return trade.isOwner ? (
    <OwnTrade trade={trade} onBack={onBack} />
  ) : (
    <VisitorTrade trade={trade} onBack={onBack} />
  )
}

function TradeFrame({
  title,
  onBack,
  children,
}: {
  title: string
  onBack: () => void
  children: React.ReactNode
}) {
  const { theme } = useAppTheme()
  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        title={title}
        titleTestID="trade-title"
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      />
      {children}
    </Screen>
  )
}

/** why: each player's own cards are always on the left, so the sides swap between two phones and every total names whose it is. */
function VisitorTrade({ trade, onBack }: { trade: TradeView; onBack: () => void }) {
  const { themed, theme } = useAppTheme()
  const { game, ownerName, wants, cards } = trade
  const collection = useCollectionRevision()
  const toBuy = useToBuyRevision(game as Parameters<typeof useToBuyRevision>[0])
  const hasCollection = useMemo(() => {
    void collection
    return collectionEntryCount([game]) > 0
  }, [collection, game])
  const { version } = useCatalogSync(game, hasCollection)
  const yours = useMemo(() => {
    void collection
    void version
    return yourPicks(game, wants, hasCollection)
  }, [collection, game, hasCollection, version, wants])
  const theirs = useMemo(() => {
    void toBuy
    return theirPicks(game, cards)
  }, [cards, game, toBuy])
  const [side, setSide] = useState<"yours" | "theirs">(cards.length ? "theirs" : "yours")
  const [changed, setChanged] = useState<Picked>({})
  const [notice, setNotice] = useState<string>()
  const [error, setError] = useState<string>()

  // why: suggestions follow the owner's latest offer and the visitor's collection, while anything they tapped stays as they left it.
  const counts = (side: "yours" | "theirs", picks: readonly TradePick[]): Picked =>
    Object.fromEntries(
      picks.map(({ key, quantity, owned, suggested }) => [
        key,
        owned ? Math.min(changed[`${side}:${key}`] ?? suggested, quantity) : 0,
      ]),
    )
  const yourCounts = counts("yours", yours)
  const theirCounts = counts("theirs", theirs)
  const shown = side === "yours" ? yours : theirs
  const giveCents = pickedCents(yours, yourCounts)
  const receiveCents = pickedCents(theirs, theirCounts)
  const gap = formatCurrency(Math.abs(receiveCents - giveCents), "USD")
  const verdict =
    giveCents === receiveCents
      ? translate("decks:collection.tradeEven")
      : giveCents > receiveCents
        ? translate("decks:collection.tradeBehind", { delta: gap })
        : ownerName
          ? translate("decks:tradeOffer.ownerGivesMore", { name: ownerName, delta: gap })
          : translate("decks:tradeOffer.theyGiveMore", { delta: gap })
  const give = describePicks(yours, yourCounts)
  const receive = describePicks(theirs, theirCounts)

  async function sendPicks() {
    setNotice(undefined)
    setError(undefined)
    const url = tradeUrl(trade.token)
    if (!url) return setError(translate("decks:tradeOffer.shareFailed"))
    const message =
      give && receive
        ? translate("decks:tradeOffer.picksMessage", { give, receive, url })
        : receive
          ? translate("decks:tradeOffer.receiveMessage", { receive, url })
          : translate("decks:tradeOffer.giveMessage", { give, url })
    try {
      if ((await shareLink(message, message)) === "copied")
        setNotice(translate("decks:tradeOffer.picksCopied"))
    } catch {
      setError(translate("decks:tradeOffer.shareFailed"))
    }
  }

  return (
    <TradeFrame
      title={
        ownerName
          ? translate("decks:tradeOffer.ownersTrade", { name: ownerName })
          : translate("decks:tradeOffer.sharedTitle")
      }
      onBack={onBack}
    >
      <View style={themed($sides)}>
        <SegmentedControl
          testID="trade-sides"
          segments={[
            {
              id: "yours",
              label: translate(
                hasCollection ? "decks:tradeOffer.yourCards" : "decks:tradeOffer.haveThese",
              ),
            },
            {
              id: "theirs",
              label: ownerName
                ? translate("decks:tradeOffer.ownersBinder", { name: ownerName })
                : translate("decks:tradeOffer.theirBinder"),
            },
          ]}
          selectedId={side}
          onSelect={(id) => setSide(id === "yours" ? "yours" : "theirs")}
        />
      </View>
      <TradePockets
        key={side}
        game={game}
        picks={shown}
        picked={side === "yours" ? yourCounts : theirCounts}
        emptyText={translate(
          side === "yours" ? "decks:tradeOffer.noWants" : "decks:tradeOffer.noCards",
        )}
        onPick={(key, count) => {
          setNotice(undefined)
          setChanged((current) => ({ ...current, [`${side}:${key}`]: count }))
        }}
      />
      <BottomActionBar>
        <View style={$totals}>
          <View style={$half}>
            <Text size="xs" tx="decks:collection.tradeGive" />
            <Text testID="trade-you-give" weight="bold" text={formatCurrency(giveCents, "USD")} />
          </View>
          <View style={$half}>
            <Text
              size="xs"
              numberOfLines={1}
              text={
                ownerName
                  ? translate("decks:tradeOffer.ownerGives", { name: ownerName })
                  : translate("decks:tradeOffer.theyGive")
              }
            />
            <Text
              testID="trade-they-give"
              weight="bold"
              text={formatCurrency(receiveCents, "USD")}
            />
          </View>
        </View>
        <Text
          testID="trade-verdict"
          size="xs"
          weight="medium"
          style={{ color: theme.colors.brandText }}
          text={verdict}
        />
        {error ? <AlertNote text={error} /> : null}
        {notice ? <AlertNote tone="info" text={notice} /> : null}
        <Button
          testID="trade-send-picks"
          preset="primary"
          disabled={!give && !receive}
          text={
            ownerName
              ? translate("decks:tradeOffer.sendTo", { name: ownerName })
              : translate("decks:tradeOffer.sendPicks")
          }
          onPress={() => void sendPicks()}
        />
      </BottomActionBar>
    </TradeFrame>
  )
}

/** why: owners see their offer as others do, with a way to take it down instead of anything to pick. */
function OwnTrade({ trade, onBack }: { trade: TradeView; onBack: () => void }) {
  const { themed } = useAppTheme()
  const revoke = useMutation(api.tradeOffers.revoke)
  const [side, setSide] = useState<"cards" | "wants">(trade.cards.length ? "cards" : "wants")
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const picks = useMemo<readonly TradePick[]>(
    () =>
      (side === "cards" ? trade.cards : trade.wants).map((card, index) => ({
        ...card,
        key: `${side}-${index}`,
        owned: true,
        suggested: 0,
      })),
    [side, trade],
  )

  async function stopSharing() {
    setBusy(true)
    try {
      await revoke({ token: trade.token })
      onBack()
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:tradeOffer.stopFailed")))
      setConfirming(false)
      setBusy(false)
    }
  }

  return (
    <TradeFrame title={translate("decks:tradeOffer.ownTitle")} onBack={onBack}>
      <View style={themed($sides)}>
        <SegmentedControl
          testID="trade-sides"
          segments={[
            { id: "cards", label: translate("decks:tradeOffer.forTrade") },
            { id: "wants", label: translate("decks:tradeOffer.lookingFor") },
          ]}
          selectedId={side}
          onSelect={(id) => setSide(id === "cards" ? "cards" : "wants")}
        />
      </View>
      <TradePockets
        key={side}
        game={trade.game}
        picks={picks}
        picked={NOTHING_PICKED}
        emptyText={translate("decks:tradeOffer.noCards")}
      />
      <BottomActionBar>
        {error ? <AlertNote text={error} /> : null}
        <Button
          testID="trade-stop-sharing"
          tx="decks:tradeOffer.stopSharing"
          onPress={() => setConfirming(true)}
        />
      </BottomActionBar>
      <ConfirmDialog
        visible={confirming}
        title={translate("decks:tradeOffer.stopTitle")}
        message={translate("decks:tradeOffer.stopBody")}
        confirmText={translate("decks:tradeOffer.stopSharing")}
        destructive
        busy={busy}
        confirmTestID="trade-stop-confirm"
        backdropAccessibilityLabel={translate("common:cancel")}
        onConfirm={() => void stopSharing()}
        onClose={() => setConfirming(false)}
      />
    </TradeFrame>
  )
}

const $screen: ViewStyle = { flex: 1, width: "100%" }
const $sides: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xs,
})
const $totals: ViewStyle = { flexDirection: "row", gap: 12 }
const $half: ViewStyle = { flex: 1 }
