import { useEffect, useMemo, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ActivityIndicator, ScrollView, TouchableOpacity, View } from "react-native"
import { useConvexConnectionState, useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"
import Svg, { Path } from "react-native-svg"

import { Button } from "@/components/Button"
import { colorLabel, identityLabel } from "@/components/CardFocusDialog"
import { CardSymbolText } from "@/components/CardSymbolText"
import { $dialogActions, $dialogButton, DialogCard } from "@/components/DialogCard"
import { FilterButton, FilterGroup, FilterPill } from "@/components/FilterPill"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { List } from "@/components/List"
import { NUMBER_LANE_WIDTH, TrailingNumber } from "@/components/NumberLane"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { SelectField } from "@/components/SelectField"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import {
  COLOR_MATCHES,
  matchesColors,
  SEARCH_COLORS,
  toggleColor,
  type ColorMatch,
} from "@/features/decks/colorMatch"
import { cardSection, type DeckCard } from "@/features/decks/deckCards"
import { cardCountLabel, honestRate } from "@/features/decks/deckCopy"
import { deckCoverFromCards, DeckCoverThumb } from "@/features/decks/DeckCoverThumb"
import { ALL_FORMATS, DEFAULT_COLOR_MATCH, useDeckFilters } from "@/features/decks/deckFilters"
import { DeckHomeGlyph } from "@/features/decks/DeckHomeGlyph"
import { DeckCount } from "@/features/decks/DeckLimit"
import { isDeckSyncEnabled, useDeckSync, type MineDeck } from "@/features/decks/decksSync"
import { useDeckMetadataWrites } from "@/features/decks/decksSyncWrites"
import { allRecord, keyStatsRecord, type DeckStatsRecord } from "@/features/decks/deckStatLines"
import { deviceDeckSyncReadiness } from "@/features/decks/deviceDeckSyncReadiness"
import { guestDeckLocalId, guestDeckRouteId, useGuestDecks } from "@/features/decks/guestDeck"
import { useLocalDeckLeftovers, useLocalDeckSyncing } from "@/features/decks/localDeckSync"
import type { OpenDeckActionId } from "@/features/decks/OpenDeckAction"
import { useRecentDecks } from "@/features/decks/recentDecks"
import { useLocalDeckSyncAction } from "@/features/decks/useLocalDeckSyncAction"
import { loadedMagicCards } from "@/features/decks/useMagicCards"
import { formatName, gameName } from "@/features/game/playSystems"
import { isSystemVisible } from "@/features/game/systemVisibility"
import type { BackAction } from "@/features/game/useBackToBoard"
import type { TxKeyPath } from "@/i18n"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"
import { DECK_GAME_LIST, deckFormats, DEFAULT_DECK_GAME } from "../../convex/lib/deckGames"
import { hasCommandZone, tracksResults } from "../../convex/lib/systems"

type ShelfDeck = {
  _id: string
  name: string
  format: string
  game?: string
  coverImageUrl?: string
  coverCardId?: string
  versionCount?: number
  storedVersionCount?: number
  cardQuantity?: number
  lastPlayedAt?: number
  favoritedAt?: number
  updatedAt?: number
  record?: DeckStatsRecord
  keyRecord?: DeckStatsRecord
} & Partial<Pick<MineDeck, "identityColors" | "commanderNames">>

export type DeckSelection = {
  reviewChanges?: boolean
  deckId: string
  name: string
  game: string
  format: string
  cardQuantity?: number
  openAction?: OpenDeckActionId
}

type DeckCollection = "all" | "favorites" | "recent"

const EMPTY_DECK_RECORD: DeckStatsRecord = {
  games: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  unknown: 0,
}

const ALL_SYSTEMS = "all"
const COLLECTIONS = [
  { id: "all", labelTx: "decks:shelf.collectionAll" },
  { id: "favorites", labelTx: "decks:shelf.collectionFavorites" },
  { id: "recent", labelTx: "decks:shelf.collectionRecent" },
] as const
const EMPTY_COLLECTION = {
  all: { titleTx: "decks:shelf.noDecks", detailTx: "decks:shelf.noDecksDetail" },
  favorites: { titleTx: "decks:shelf.noFavorites", detailTx: "decks:shelf.noFavoritesDetail" },
  recent: { titleTx: "decks:shelf.noRecent", detailTx: "decks:shelf.noRecentDetail" },
} as const satisfies Record<DeckCollection, unknown>

function deckSubtitle(deck: ShelfDeck, game: string, showGame: boolean) {
  const cards = deck.cardQuantity
    ? cardCountLabel(deck.cardQuantity)
    : translate("decks:shelf.emptyList")
  const gameLabel = gameName(game)
  const versions =
    deck.versionCount && deck.versionCount > 1
      ? translate("decks:shelf.versionCount", { count: deck.versionCount })
      : null
  return joinParts([showGame ? gameLabel : null, formatName(game, deck.format), cards, versions])
}

const MAGIC_COLORS = ["W", "U", "B", "R", "G"] as const

function localMagicIdentity(format: string, cards: readonly DeckCard[]) {
  const dataset = loadedMagicCards()
  if (!dataset || cards.length === 0) return undefined
  const commanders = hasCommandZone(DEFAULT_DECK_GAME, format)
    ? cards.filter((card) => cardSection(card) === "commander")
    : []
  const lookup = (card: DeckCard) => dataset.byName.get(card.name)?.colorIdentity
  const known = (card: DeckCard) => lookup(card) !== undefined || card.commanderColor !== undefined
  if (!commanders.every(known)) return undefined
  const sources = commanders.length
    ? commanders
    : cards.filter((card) => cardSection(card) !== "sideboard" && known(card))
  if (!sources.length) return undefined
  const colors = new Set(
    sources.flatMap((card) => [...(lookup(card) ?? ""), ...(card.commanderColor ?? "")]),
  )
  return MAGIC_COLORS.filter((color) => colors.has(color))
}

function matchesSearch(deck: ShelfDeck, search: string) {
  const term = search.trim().toLocaleLowerCase()
  if (!term) return true
  const game = deck.game ?? DEFAULT_DECK_GAME
  const gameLabel = gameName(game)
  return [deck.name, gameLabel, formatName(game, deck.format), ...(deck.commanderNames ?? [])].some(
    (value) => value.toLocaleLowerCase().includes(term),
  )
}

function DeckRow({
  deck,
  showGame,
  needsReview,
  favoriteSlot,
  onSync,
  syncDisabled,
  syncNote,
  syncAccessibilityNote,
  onPress,
  onToggleFavorite,
}: {
  deck: ShelfDeck
  showGame: boolean
  needsReview?: boolean
  /** why: device decks can't be favorites, but in a list with account decks their lane icon still lines up. */
  favoriteSlot?: boolean
  onSync?: () => void
  syncDisabled?: boolean
  syncNote?: string
  syncAccessibilityNote?: string
  onPress: (reviewChanges?: boolean) => void
  onToggleFavorite?: () => void
}) {
  const { theme, themed } = useAppTheme()
  const game = deck.game ?? DEFAULT_DECK_GAME
  const localId = guestDeckLocalId(String(deck._id))
  const local = localId !== undefined
  const syncing = useLocalDeckSyncing(localId ?? "")
  const favorite = deck.favoritedAt !== undefined
  const allResults =
    deck.keyRecord ??
    deck.record ??
    (!local && deck.versionCount !== undefined ? EMPTY_DECK_RECORD : undefined)
  const rate = tracksResults(game) && allResults ? honestRate(allRecord(allResults)) : undefined
  const identity = game === DEFAULT_DECK_GAME ? deck.identityColors : undefined

  return (
    <View testID={`deck-card-${deck._id}`} style={themed($row)}>
      <TouchableOpacity
        style={themed($openButton)}
        accessibilityRole="button"
        accessibilityLabel={[
          local
            ? translate("decks:stats.onDeviceLabel", { name: deck.name })
            : needsReview
              ? translate("decks:shelf.needsReview", { name: deck.name })
              : translate("decks:shelf.inAccountLabel", { name: deck.name }),
          identity ? identityLabel(identity) : undefined,
          syncNote ?? syncAccessibilityNote,
        ]
          .filter(Boolean)
          .join(". ")}
        activeOpacity={0.75}
        onPress={() => onPress()}
      >
        <DeckCoverThumb
          game={game}
          source={deck.coverImageUrl}
          cardId={deck.coverCardId}
          label={deck.name}
          testID={`deck-cover-${deck._id}`}
        />
        <View style={themed($rowCopy)}>
          <View style={themed($nameLine)}>
            <Text weight="medium" numberOfLines={1} text={deck.name} style={$name} />
            {identity ? (
              <CardSymbolText
                testID={`deck-colors-${deck._id}`}
                game={DEFAULT_DECK_GAME}
                size="xs"
                text={(identity.length ? identity : ["C"]).map((color) => `{${color}}`).join("")}
              />
            ) : null}
          </View>
          <Text
            size="meta"
            numberOfLines={1}
            tone="dim"
            text={deckSubtitle(deck, game, showGame)}
          />
          {syncNote ? <Text size="meta" tone="dim" text={syncNote} /> : null}
        </View>
        <View testID={`deck-record-lane-${deck._id}`} style={$recordLane}>
          {rate ? (
            <TrailingNumber
              weight="medium"
              tone={rate.games ? undefined : "dim"}
              value={rate.text}
            />
          ) : null}
          {rate && !rate.tooFew ? (
            <TrailingNumber
              size="meta"
              tone="dim"
              value={translate("decks:stats.ofGames", { count: rate.games })}
            />
          ) : null}
        </View>
        {onSync ? null : (
          <View testID={`deck-home-lane-${deck._id}`} style={$homeLane}>
            <DeckHomeGlyph home={local ? "device" : "account"} />
          </View>
        )}
      </TouchableOpacity>
      {onSync ? (
        <TouchableOpacity
          testID={`deck-home-lane-${deck._id}`}
          accessibilityRole="button"
          accessibilityLabel={translate("decks:stats.syncDeckLabel", { name: deck.name })}
          hitSlop={8}
          disabled={syncing || syncDisabled}
          onPress={onSync}
          style={[themed($syncHomeLane), !syncing && syncDisabled ? $syncDisabled : undefined]}
        >
          {syncing ? <ActivityIndicator size="small" /> : <DeckHomeGlyph home="device" />}
        </TouchableOpacity>
      ) : null}
      {needsReview ? (
        <TouchableOpacity
          testID={`deck-needs-review-${deck._id}`}
          accessibilityRole="button"
          accessibilityLabel={translate("decks:shelf.reviewChanges", { name: deck.name })}
          style={themed($favoriteButton)}
          onPress={() => onPress(true)}
        >
          <Text text="!" size="xs" weight="bold" style={themed($reviewIndicator)} />
        </TouchableOpacity>
      ) : null}
      {onToggleFavorite ? (
        <TouchableOpacity
          testID={`favorite-deck-${deck._id}`}
          accessibilityRole="button"
          accessibilityLabel={
            favorite
              ? translate("decks:shelf.removeFavorite", { name: deck.name })
              : translate("decks:shelf.addFavorite", { name: deck.name })
          }
          hitSlop={8}
          style={themed($favoriteButton)}
          onPress={onToggleFavorite}
        >
          <StarIcon
            selected={favorite}
            color={favorite ? theme.colors.tint : theme.colors.textDim}
          />
        </TouchableOpacity>
      ) : favoriteSlot ? (
        <View style={themed($favoriteButton)} />
      ) : null}
    </View>
  )
}

function DeviceDeckRow({
  deck,
  showGame,
  pending,
  pickable,
  offline,
  accessReady,
  accessMessage,
  capacity,
  versionPremium,
  busy,
  onSync,
  onPress,
}: {
  deck: ShelfDeck
  showGame: boolean
  pending: boolean
  pickable: boolean
  offline: boolean
  accessReady: boolean
  accessMessage?: string
  capacity?: { canCreate: boolean }
  versionPremium?: boolean
  busy: boolean
  onSync: () => void
  onPress: () => void
}) {
  const readiness = pending
    ? deviceDeckSyncReadiness({
        offline,
        access: { ready: accessReady, message: accessMessage },
        capacity,
        versions:
          versionPremium !== undefined && deck.storedVersionCount !== undefined
            ? { count: deck.storedVersionCount, premium: versionPremium }
            : undefined,
      })
    : undefined
  const reason = readiness?.reason
  const showSync = pending && !pickable && reason !== "auth" && reason !== "offline"
  return (
    <DeckRow
      deck={deck}
      showGame={showGame}
      favoriteSlot
      onSync={
        showSync ? () => (!readiness || reason === "accountFull" ? onSync() : undefined) : undefined
      }
      syncDisabled={busy || reason === "versionLimit"}
      syncNote={reason === "versionLimit" ? readiness?.message : undefined}
      syncAccessibilityNote={reason === "accountFull" ? readiness?.message : undefined}
      onPress={onPress}
    />
  )
}

function StarIcon({ selected, color }: { selected: boolean; color: string }) {
  return (
    <Svg
      width={24}
      height={24}
      viewBox="0 0 24 24"
      {...decorativeSvgProps({ accessibilityElementsHidden: true })}
    >
      <Path
        d="m12 2.6 2.86 5.8 6.4.93-4.63 4.51 1.09 6.38L12 17.2l-5.72 3.02 1.09-6.38-4.63-4.51 6.4-.93L12 2.6Z"
        fill={selected ? color : "none"}
        stroke={color}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
    </Svg>
  )
}

function DeckShelfSkeleton() {
  const { themed } = useAppTheme()
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={translate("decks:shelf.loading")}>
      {Array.from({ length: 4 }).map((_, index) => (
        <View key={index} testID="deck-skeleton-row" style={themed($row)}>
          <View testID="deck-skeleton-cover" style={themed($skeletonCover)} />
          <View style={themed($skeletonContent)}>
            <View style={themed($rowCopy)}>
              <View style={themed($skeletonName)} />
              <View style={themed($skeletonSubtitle)} />
            </View>
          </View>
        </View>
      ))}
    </View>
  )
}

function DeckShelfUnavailable({ retry }: { retry: () => void }) {
  const { themed } = useAppTheme()
  return (
    <View testID="decks-unavailable" style={themed($empty)}>
      <Text preset="subheading" tx="decks:shelf.unavailable" />
      <Text size="sm" tone="dim" tx="decks:shelf.loadFailed" />
      <Button testID="retry-decks" tx="common:retry" onPress={retry} />
    </View>
  )
}

function selectLocalDeck(row: ShelfDeck, onSelect: (deck: DeckSelection) => void) {
  onSelect({
    deckId: row._id,
    name: row.name,
    game: row.game ?? DEFAULT_DECK_GAME,
    format: row.format,
    cardQuantity: row.cardQuantity,
  })
}

type KeyTotals = FunctionReturnType<typeof api.deckStats.totalsByKey>

type OwnerTotals = { ownerId: string; rows: KeyTotals }

function KeyTotalsQuery({
  ownerId,
  deckKeys,
  onTotals,
}: {
  ownerId: string
  deckKeys: string[]
  onTotals: (totals: OwnerTotals) => void
}) {
  const rows = useQuery(api.deckStats.totalsByKey, deckKeys.length > 0 ? { deckKeys } : "skip")
  useEffect(() => {
    if (rows) onTotals({ ownerId, rows })
  }, [rows, ownerId, onTotals])
  return null
}

function LocalDeckList({
  rows,
  showGame,
  onSelect,
  footer,
}: {
  rows: ShelfDeck[]
  showGame: boolean
  onSelect: (deck: DeckSelection) => void
  footer: ReactNode
}) {
  const { themed } = useAppTheme()
  return (
    <List
      testID="local-decks-list"
      style={$flex1}
      data={rows}
      extraData={showGame}
      keyExtractor={(row) => String(row._id)}
      estimatedItemSize={DECK_ROW_HEIGHT}
      contentContainerStyle={themed($listContent)}
      showsVerticalScrollIndicator={false}
      keyboardDismissMode="on-drag"
      renderItem={({ item: row }) => (
        <DeckRow deck={row} showGame={showGame} onPress={() => selectLocalDeck(row, onSelect)} />
      )}
      ListFooterComponent={<>{footer}</>}
    />
  )
}

function DeckShelf({
  system,
  format,
  colors,
  colorMatch,
  search,
  collection,
  recentDeckIds,
  clearVisibleFilters,
  onSelect,
  access,
  localRows,
  hasLocalDecks,
  pickableIds,
}: {
  localRows: ShelfDeck[]
  hasLocalDecks: boolean
  system: string
  format: string
  colors: readonly string[]
  colorMatch: ColorMatch
  search: string
  collection: DeckCollection
  recentDeckIds: string[]
  clearVisibleFilters: () => void
  onSelect: (deck: DeckSelection) => void
  access?: CloudAccess
  pickableIds?: ReadonlySet<string>
}) {
  const { theme, themed } = useAppTheme()
  const syncEnabled = useMemo(() => isDeckSyncEnabled(), [])
  const onlineMine = useQuery(
    api.decks.listMine,
    access && !access.ready ? "skip" : { compact: true },
  )
  const synced = useDeckSync(syncEnabled, access?.ownerId, access?.ready ?? false, onlineMine)
  const leftovers = useLocalDeckLeftovers(synced, access?.ownerId, access?.ready ?? false)
  const serverKeys = useMemo(
    () =>
      new Set(
        synced.metadata
          .filter((deck) => !deck.deleted)
          .flatMap((deck) => (deck.deckKey === undefined ? [] : [deck.deckKey])),
      ),
    [synced.metadata],
  )
  const pendingDecks = useUnsyncedDecks(serverKeys)
  const pendingIds = useMemo(
    () => new Set(pendingDecks.map((deck) => deck.localId)),
    [pendingDecks],
  )
  const deviceRows = localRows.filter(
    (row) => !leftovers.localIds.has(guestDeckLocalId(String(row._id)) ?? ""),
  )
  const writes = useDeckMetadataWrites(syncEnabled, access?.ownerId, access?.ready ?? false)
  const failedDeckIds = useMemo(
    () => new Set(writes.failures.map((failure) => String(failure.action.deckId))),
    [writes.failures],
  )
  const localDecks = useMemo(() => {
    const metadata = new Map(writes.metadata.map((deck) => [String(deck.deckId), deck]))
    return synced.decks
      .filter((deck) => !metadata.get(deck._id)?.deleted)
      .map((deck) => {
        const local = metadata.get(deck._id)
        return local
          ? { ...deck, name: local.name, format: local.format, updatedAt: local.updatedAt }
          : deck
      })
      .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
  }, [synced.decks, writes.metadata])
  const authRejectedWithoutCache =
    Boolean(access && !access.ready && access.kind === "signIn") && synced.decks.length === 0
  const mine = syncEnabled
    ? synced.loading && synced.decks.length === 0 && !authRejectedWithoutCache
      ? undefined
      : { decks: localDecks }
    : onlineMine
  const needsVersionEntitlement = pendingDecks.some((deck) => Boolean(deck.versions?.length))
  const entitlements = useQuery(
    api.entitlements.current,
    access?.ready && needsVersionEntitlement ? {} : "skip",
  )
  const versionPremium = entitlements === undefined ? undefined : entitlements.deckVersions === true
  const capacity = onlineMine?.capacity ? { canCreate: onlineMine.capacity.canCreate } : undefined
  const setFavorite = useMutation(api.decks.setFavorite)
  const [favoriteError, setFavoriteError] = useState<string>()
  const shelfSync = useLocalDeckSyncAction({ access })
  const { clearError: clearShelfSyncError } = shelfSync
  // why: offline sync queues the mutation and freezes the deck's editing until reconnection.
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const [syncOverlayHeight, setSyncOverlayHeight] = useState(0)
  // why: a stale "full" error is noise once there is nothing left to sync.
  useEffect(() => {
    if (pendingDecks.length === 0) clearShelfSyncError()
  }, [pendingDecks.length, clearShelfSyncError])
  function syncFromShelf(deck: ShelfDeck) {
    const localId = guestDeckLocalId(String(deck._id))
    if (localId) shelfSync.sync(localId)
  }
  const collectionDecks = useMemo(() => {
    const decks = mine?.decks ?? []
    if (collection === "favorites")
      return decks
        .filter((deck) => deck.favoritedAt !== undefined)
        .sort((left, right) => (right.favoritedAt ?? 0) - (left.favoritedAt ?? 0))
    if (collection === "recent") {
      const byId = new Map(decks.map((deck) => [String(deck._id), deck]))
      return recentDeckIds.flatMap((deckId) => {
        const deck = byId.get(deckId)
        return deck ? [deck] : []
      })
    }
    return decks
  }, [collection, mine?.decks, recentDeckIds])
  const visibleDecks = useMemo(
    () =>
      collectionDecks
        .filter((deck) => system === ALL_SYSTEMS || (deck.game ?? DEFAULT_DECK_GAME) === system)
        .filter((deck) => format === ALL_FORMATS || deck.format === format)
        .filter((deck) => matchesColors(deck.identityColors?.join(""), colors, colorMatch))
        .filter((deck) => matchesSearch(deck, search))
        .filter((deck) => !pickableIds || pickableIds.has(String(deck._id))),
    [collectionDecks, colorMatch, colors, format, pickableIds, search, system],
  )
  const rows = (() => {
    const merged = [
      ...visibleDecks.map((deck) => ({ home: "account" as const, deck })),
      ...deviceRows.map((deck) => ({ home: "device" as const, deck })),
    ]
    if (collection === "favorites") return merged
    const rank = (deck: ShelfDeck) =>
      collection === "recent" ? -recentDeckIds.indexOf(String(deck._id)) : (deck.updatedAt ?? 0)
    return merged.sort((left, right) => rank(right.deck) - rank(left.deck))
  })()
  const filtered = (collectionDecks.length > 0 || hasLocalDecks) && rows.length === 0
  const { titleTx, detailTx } = EMPTY_COLLECTION[collection]

  async function toggleFavorite(deck: ShelfDeck) {
    try {
      setFavoriteError(undefined)
      await setFavorite({
        deckId: deck._id as Id<"decks">,
        favorite: deck.favoritedAt === undefined,
      })
    } catch {
      setFavoriteError(translate("decks:shelf.favoriteFailed"))
    }
  }

  const emptyShelf =
    syncEnabled && synced.unavailable && synced.decks.length === 0 ? (
      <View style={themed($empty)}>
        <Text tx="decks:shelf.reconnect" />
        <Button tx="common:tryAgain" onPress={() => void synced.retry()} />
      </View>
    ) : !mine ? (
      <DeckShelfSkeleton />
    ) : rows.length ? null : (
      <View style={themed($empty)}>
        <Text preset="subheading" tx={filtered ? "decks:shelf.nothingMatches" : titleTx} />
        <Text size="sm" tone="dim" tx={filtered ? "decks:shelf.tryAnotherSearch" : detailTx} />
        {filtered ? <Button tx="decks:shelf.clearSearch" onPress={clearVisibleFilters} /> : null}
      </View>
    )

  const showsSyncOverlay = !pickableIds && Boolean(shelfSync.error)
  const listContentStyle = showsSyncOverlay
    ? [
        themed($listContent),
        {
          paddingBottom:
            (syncOverlayHeight > 0 ? syncOverlayHeight : SYNC_OVERLAY_MIN_CLEARANCE) +
            theme.spacing.md,
        },
      ]
    : themed($listContent)

  return (
    <View style={$flex1}>
      <List
        testID="decks-list"
        style={$flex1}
        data={rows}
        extraData={{
          showGame: system === ALL_SYSTEMS,
          failedDeckIds,
          pendingIds,
          pickable: Boolean(pickableIds),
          syncing: shelfSync.busy,
          offline,
          accessReady: Boolean(access?.ready && access.ownerId),
          accessMessage: access?.message,
          canCreate: capacity?.canCreate,
          versionPremium,
        }}
        keyExtractor={(row) => String(row.deck._id)}
        getItemType={(row) => row.home}
        estimatedItemSize={DECK_ROW_HEIGHT}
        contentContainerStyle={listContentStyle}
        showsVerticalScrollIndicator={false}
        keyboardDismissMode="on-drag"
        ListFooterComponent={
          <View style={themed($shelfFooter)}>
            {capacity?.canCreate === false && pendingDecks.length > 0 && !pickableIds ? (
              <Text
                testID="deck-account-full-note"
                size="meta"
                tone="dim"
                text={translate("connected:seats.accountFull")}
              />
            ) : null}
            <DeckCount access={access} detailed capacity={onlineMine?.capacity ?? null} />
          </View>
        }
        ListHeaderComponent={
          <View>
            {leftovers.error ? (
              <View>
                <Text tx="decks:localSync.failed" />
                <Button tx="common:retry" onPress={leftovers.retry} />
              </View>
            ) : null}
            {favoriteError ? (
              <Text size="xs" style={themed($errorText)} text={favoriteError} />
            ) : null}
            {writes.capacityBlocked && writes.failures[0] && !pickableIds ? (
              <View>
                <Text tx="decks:saveStatus.paused" />
                <Button
                  tx="decks:shelf.reviewSavedEdit"
                  onPress={() => {
                    const { deckId, name, game, format } = writes.failures[0].action
                    onSelect({ deckId, name, game, format, reviewChanges: true })
                  }}
                />
              </View>
            ) : null}
            {emptyShelf}
          </View>
        }
        renderItem={({ item: row }) =>
          row.home === "device" ? (
            <DeviceDeckRow
              deck={row.deck}
              showGame={system === ALL_SYSTEMS}
              pending={pendingIds.has(guestDeckLocalId(String(row.deck._id)) ?? "")}
              pickable={Boolean(pickableIds)}
              offline={offline}
              accessReady={Boolean(access?.ready && access.ownerId)}
              accessMessage={access?.message}
              capacity={capacity}
              versionPremium={versionPremium}
              busy={shelfSync.busy}
              onSync={() => void syncFromShelf(row.deck)}
              onPress={() => selectLocalDeck(row.deck, onSelect)}
            />
          ) : (
            <DeckRow
              deck={row.deck}
              showGame={system === ALL_SYSTEMS}
              needsReview={failedDeckIds.has(String(row.deck._id))}
              onToggleFavorite={() => void toggleFavorite(row.deck)}
              onPress={(reviewChanges) => {
                onSelect({
                  ...(reviewChanges ? { reviewChanges } : {}),
                  deckId: row.deck._id,
                  name: row.deck.name,
                  game: row.deck.game ?? DEFAULT_DECK_GAME,
                  format: row.deck.format,
                  cardQuantity: row.deck.cardQuantity,
                })
              }}
            />
          )
        }
      />
      {showsSyncOverlay ? (
        <View
          testID="local-deck-sync-overlay"
          style={themed($syncOverlay)}
          onLayout={(event) => {
            const height = Math.ceil(event.nativeEvent.layout.height)
            setSyncOverlayHeight((current) => (current === height ? current : height))
          }}
        >
          {shelfSync.error ? (
            <Text
              accessibilityRole="alert"
              size="sm"
              style={themed($errorText)}
              text={shelfSync.error}
            />
          ) : null}
        </View>
      ) : null}
      {shelfSync.dialogs}
    </View>
  )
}

export function DecksScreen({
  back,
  initialSystem,
  onSelect,
  onAddDeck,
  onSystemChange,
  unavailableMessage,
  access,
  headerNotice,
  pickableIds,
  titleTx = "decks:shelf.title",
  headerRight,
}: {
  back: BackAction
  initialSystem?: string
  onSelect: (deck: DeckSelection) => void
  onAddDeck: () => void
  onSystemChange?: (system: string) => void
  unavailableMessage?: string
  access?: CloudAccess
  headerNotice?: ReactNode
  pickableIds?: ReadonlySet<string>
  titleTx?: TxKeyPath
  headerRight?: ReactNode
}) {
  const { theme, themed } = useAppTheme()
  const { format, setGame, setFormat, colors, setColors, colorMatch, setColorMatch } =
    useDeckFilters()
  const { deckIds: recentDeckIds } = useRecentDecks()
  const guestDecks = useGuestDecks()
  const guestDeckKeysKey = [...new Set(guestDecks.map((guest) => guest.deckKey ?? guest.localId))]
    .sort()
    .join("\0")
  const guestDeckKeys = useMemo(
    () => (guestDeckKeysKey ? guestDeckKeysKey.split("\0") : []),
    [guestDeckKeysKey],
  )
  const [totals, setTotals] = useState<OwnerTotals>()
  const ownRows =
    access?.ready && totals && totals.ownerId === access.ownerId ? totals.rows : undefined
  const keyTotals = useMemo(
    () => new Map((ownRows ?? []).map((row) => [row.deckKey, keyStatsRecord(row)])),
    [ownRows],
  )
  const [collection, setCollection] = useState<DeckCollection>("all")
  const [system, setSystem] = useState(
    DECK_GAME_LIST.find((game) => game.id === initialSystem)?.id ?? ALL_SYSTEMS,
  )
  useEffect(() => {
    if (initialSystem && DECK_GAME_LIST.some((game) => game.id === initialSystem)) {
      setSystem(initialSystem)
      setGame(initialSystem, ALL_FORMATS)
    }
  }, [initialSystem, setGame])
  useEffect(() => onSystemChange?.(system), [onSystemChange, system])
  const [search, setSearch] = useState("")
  const [filtersOpen, setFiltersOpen] = useState(false)

  const formatChips = useMemo(() => {
    if (system === ALL_SYSTEMS) return []
    const known = deckFormats(system).map((candidate) => ({
      id: candidate.id,
      label: formatName(system, candidate.id),
    }))
    return [{ id: ALL_FORMATS, label: translate("decks:shelf.allFormats") }, ...known]
  }, [system])
  const systemOptions = [
    { id: ALL_SYSTEMS, label: translate("decks:shelf.allSystems") },
    ...DECK_GAME_LIST.filter((game) => isSystemVisible(game.id)).map((game) => ({
      id: game.id,
      label: gameName(game.id),
    })),
  ]
  const activeFormat = system === ALL_SYSTEMS ? ALL_FORMATS : format
  const showsColors = system === ALL_SYSTEMS || system === DEFAULT_DECK_GAME
  const activeColors = showsColors ? colors : []
  const filterCount =
    Number(system !== ALL_SYSTEMS) + Number(activeFormat !== ALL_FORMATS) + activeColors.length
  const guestRows: ShelfDeck[] = guestDecks.map((guest) => {
    const game = guest.deck.game ?? DEFAULT_DECK_GAME
    const cover = deckCoverFromCards(game, guest.deck.format, guest.deck.cards)
    const identityColors =
      game === DEFAULT_DECK_GAME
        ? localMagicIdentity(guest.deck.format, guest.deck.cards)
        : undefined
    return {
      _id: guestDeckRouteId(guest.localId),
      updatedAt: guest.updatedAt,
      name: guest.deck.name,
      game,
      format: guest.deck.format,
      coverImageUrl: cover?.source,
      coverCardId: cover?.cardId,
      ...(identityColors ? { identityColors } : {}),
      cardQuantity: guest.deck.cards.reduce((total, card) => total + card.quantity, 0),
      ...(guest.versions ? { storedVersionCount: guest.versions.length } : {}),
      keyRecord: keyTotals.get(guest.deckKey ?? guest.localId),
    }
  })
  const collectionGuestRows = guestRows.filter(
    (guestRow) =>
      collection !== "favorites" &&
      (collection !== "recent" || recentDeckIds.includes(guestRow._id)),
  )
  const visibleGuestRows = collectionGuestRows.filter(
    (guestRow) =>
      (system === ALL_SYSTEMS || guestRow.game === system) &&
      (activeFormat === ALL_FORMATS || guestRow.format === activeFormat) &&
      matchesColors(guestRow.identityColors?.join(""), activeColors, colorMatch) &&
      matchesSearch(guestRow, search) &&
      (!pickableIds || pickableIds.has(guestRow._id)),
  )
  const guestOnly = Boolean(
    unavailableMessage ||
    (access && !access.loading && !access.ready && !access.signedIn && !access.ownerId),
  )

  function chooseSystem(next: string) {
    setSystem(next)
    if (next !== ALL_SYSTEMS) {
      setGame(next, ALL_FORMATS)
    }
  }

  function clearFilters() {
    setSystem(ALL_SYSTEMS)
    setFormat(ALL_FORMATS)
    setColors([])
    setColorMatch(DEFAULT_COLOR_MATCH)
  }

  function clearVisibleFilters() {
    clearFilters()
    setSearch("")
  }

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={[]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={themed($screen)}
    >
      <Header
        titleTx={titleTx}
        LeftActionComponent={<HeaderBack testID="decks-back" {...back} />}
        backgroundColor={theme.colors.surface}
        RightActionComponent={
          <View style={$headerRight}>
            <HeaderIcon
              testID="decks-add-deck"
              icon="plus"
              label={translate("decks:shelf.addDeck")}
              onPress={onAddDeck}
            />
            {headerRight}
          </View>
        }
      />
      <View style={themed($content)}>
        <Tabs
          testID="collection-filter"
          tabs={COLLECTIONS.map(({ id, labelTx }) => ({ id, label: translate(labelTx) }))}
          selectedId={collection}
          onSelect={setCollection}
        />
        <View style={themed($searchRow)}>
          <TextField
            testID="deck-search-input"
            placeholderTx="decks:shelf.search"
            value={search}
            maxLength={80}
            autoCorrect={false}
            clearable
            containerStyle={$flex1}
            onChangeText={setSearch}
          />
          <FilterButton
            testID="deck-filters-button"
            count={filterCount}
            onPress={() => setFiltersOpen(true)}
          />
        </View>
        {headerNotice &&
        (guestOnly || !access || access.ready || (isDeckSyncEnabled() && Boolean(access.ownerId)))
          ? headerNotice
          : null}
        {guestOnly ? (
          <LocalDeckList
            rows={visibleGuestRows}
            showGame={system === ALL_SYSTEMS}
            onSelect={onSelect}
            footer={
              visibleGuestRows.length ? null : (
                <View style={themed($empty)}>
                  <Text
                    preset="subheading"
                    tx={
                      collectionGuestRows.length
                        ? "decks:shelf.nothingMatches"
                        : EMPTY_COLLECTION[collection].titleTx
                    }
                  />
                  <Text
                    size="sm"
                    tx={
                      collectionGuestRows.length
                        ? "decks:shelf.tryAnotherSearch"
                        : collection === "all"
                          ? "decks:shelf.guestEmpty"
                          : EMPTY_COLLECTION[collection].detailTx
                    }
                  />
                  {collectionGuestRows.length ? (
                    <Button tx="decks:shelf.clearSearch" onPress={clearVisibleFilters} />
                  ) : null}
                </View>
              )
            }
          />
        ) : access && !access.ready && !(isDeckSyncEnabled() && access.ownerId) ? (
          <LocalDeckList
            rows={visibleGuestRows}
            showGame={system === ALL_SYSTEMS}
            onSelect={onSelect}
            footer={
              access.loading ? (
                <DeckShelfSkeleton />
              ) : (
                <View style={themed($empty)}>
                  <Text text={access.message ?? translate("decks:shelf.unavailable")} />
                  <Button
                    text={access.actionLabel ?? translate("common:tryAgain")}
                    onPress={access.request}
                  />
                </View>
              )
            }
          />
        ) : unavailableMessage ? (
          <LocalDeckList
            rows={visibleGuestRows}
            showGame={system === ALL_SYSTEMS}
            onSelect={onSelect}
            footer={
              <View testID="decks-offline-state" style={themed($empty)}>
                <Text preset="subheading" tx="decks:shelf.unavailable" />
                <Text size="sm" tone="dim" text={unavailableMessage} />
              </View>
            }
          />
        ) : (
          <ConvexQueryBoundary
            resetKey={`${collection}:${system}:${activeFormat}`}
            fallback={({ retry }) => (
              <LocalDeckList
                rows={visibleGuestRows}
                showGame={system === ALL_SYSTEMS}
                onSelect={onSelect}
                footer={<DeckShelfUnavailable retry={retry} />}
              />
            )}
          >
            <DeckShelf
              system={system}
              format={activeFormat}
              colors={activeColors}
              colorMatch={colorMatch}
              search={search}
              collection={collection}
              recentDeckIds={recentDeckIds}
              clearVisibleFilters={clearVisibleFilters}
              onSelect={onSelect}
              access={access}
              localRows={visibleGuestRows}
              hasLocalDecks={collectionGuestRows.length > 0}
              pickableIds={pickableIds}
            />
          </ConvexQueryBoundary>
        )}
      </View>
      {access?.ready && access.ownerId && guestDeckKeys.length > 0 ? (
        <ConvexQueryBoundary key={access.ownerId} fallback={() => null}>
          <KeyTotalsQuery ownerId={access.ownerId} deckKeys={guestDeckKeys} onTotals={setTotals} />
        </ConvexQueryBoundary>
      ) : null}
      <DialogCard
        visible={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        dialogTestID="deck-filters-dialog"
        dialogAccessibilityRole="alert"
        backdropAccessibilityLabel={translate("decks:shelf.dismissFilters")}
        style={$filtersDialog}
      >
        <Text preset="subheading" tx="decks:filters.label" />
        <ScrollView
          testID="deck-filters-scroll"
          style={themed([$sheetScroll, $filtersScroll])}
          contentContainerStyle={themed([$sheetScrollContent, $dialogBody])}
        >
          <SelectField
            testID="system-filter"
            label={translate("decks:shelf.system")}
            field="system"
            options={systemOptions}
            value={system}
            onSelect={(next) => chooseSystem(next ?? ALL_SYSTEMS)}
          />
          {system !== ALL_SYSTEMS && formatChips.length > 1 ? (
            <SelectField
              testID="format-filter"
              label={translate("decks:shelf.format")}
              field="format"
              options={formatChips}
              value={format}
              onSelect={(next) => setFormat(next ?? ALL_FORMATS)}
            />
          ) : system === ALL_SYSTEMS ? (
            <Text size="xs" tone="dim" tx="decks:shelf.chooseSystem" />
          ) : null}
          {showsColors ? (
            <>
              <FilterGroup heading={translate("decks:cardSearch.colors")}>
                {SEARCH_COLORS.map((color) => (
                  <FilterPill
                    key={color}
                    testID={`deck-color-${color}`}
                    label={colorLabel(color)}
                    selected={colors.includes(color)}
                    onPress={() => setColors(toggleColor(colors, color))}
                  />
                ))}
              </FilterGroup>
              <View style={themed($filterSection)}>
                <Text preset="sectionLabel" tx="decks:cardSearch.colorMatch" />
                <SegmentedControl
                  testID="deck-color-match"
                  accessibilityLabel={translate("decks:cardSearch.colorMatch")}
                  segments={COLOR_MATCHES.map(({ id, tx }) => ({ id, label: translate(tx) }))}
                  selectedId={colorMatch}
                  onSelect={(id) => {
                    const match = COLOR_MATCHES.find((option) => option.id === id)
                    if (match) setColorMatch(match.id)
                  }}
                />
              </View>
            </>
          ) : null}
        </ScrollView>
        <View style={themed($dialogActions)}>
          <Button
            style={themed($dialogButton)}
            tx="decks:shelf.clearFilters"
            disabled={filterCount === 0}
            onPress={clearFilters}
          />
          <Button
            testID="deck-filters-done"
            style={themed($dialogButton)}
            preset="primary"
            tx="decks:shelf.showDecks"
            onPress={() => setFiltersOpen(false)}
          />
        </View>
      </DialogCard>
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = ({ colors }) => ({
  flex: 1,
  width: "100%",
  backgroundColor: colors.surface,
})
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
})
const $searchRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  // why: matches the Cards screen's gap between its tab strip and search row.
  paddingTop: spacing.sm,
  paddingBottom: spacing.xs,
})
const $flex1: ViewStyle = { flex: 1 }
const $filtersDialog: ViewStyle = { height: 560 }
const $filtersScroll: ViewStyle = { flexGrow: 1, flexBasis: 0 }
const $dialogBody: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.xs,
  paddingBottom: spacing.md,
})
const $shelfFooter: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.md,
  gap: spacing.xxs,
  alignItems: "flex-start",
})
const $syncOverlay: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  position: "absolute",
  bottom: 0,
  start: 0,
  end: 0,
  backgroundColor: colors.surface,
  borderTopWidth: 1,
  borderTopColor: colors.separator,
  paddingHorizontal: spacing.md,
  paddingTop: spacing.xs,
  paddingBottom: spacing.sm,
})
const DECK_ROW_HEIGHT = 72
const $row: ThemedStyle<ViewStyle> = ({ colors }) => ({
  minHeight: DECK_ROW_HEIGHT,
  flexDirection: "row",
  alignItems: "center",
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $openButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.sm,
})
const $rowCopy: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flex: 1, gap: spacing.xxxs })
const $nameLine: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $name: TextStyle = { flexShrink: 1 }
const $filterSection: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $recordLane: ViewStyle = { width: NUMBER_LANE_WIDTH }
const $reviewIndicator: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
const $favoriteButton: ThemedStyle<ViewStyle> = () => ({
  width: 44,
  height: 44,
  alignItems: "center",
  justifyContent: "center",
})
const $skeletonCover: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  width: 32,
  height: 45,
  borderRadius: radius.sm,
  marginEnd: spacing.sm,
  backgroundColor: colors.separator,
})
const $skeletonContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  justifyContent: "center",
  paddingVertical: spacing.sm,
})
const $skeletonName: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: "58%",
  height: 16,
  backgroundColor: colors.separator,
})
const $skeletonSubtitle: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: "76%",
  height: 10,
  backgroundColor: colors.separator,
})
const $errorText: ThemedStyle<TextStyle> = ({ colors, spacing }) => ({
  color: colors.error,
  paddingVertical: spacing.xs,
})
const $empty: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingVertical: spacing.xl,
})

function useUnsyncedDecks(serverKeys: ReadonlySet<string>) {
  return useGuestDecks().filter(
    (local) => !local.movedFromAccount && !serverKeys.has(local.deckKey ?? local.localId),
  )
}

const SYNC_OVERLAY_MIN_CLEARANCE = 96
const $homeLane: ViewStyle = { width: 22, alignItems: "center" }
const $syncHomeLane: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  ...$homeLane,
  marginStart: spacing.sm,
})
const $syncDisabled: ViewStyle = { opacity: 0.4 }
const $headerRight: ViewStyle = { flexDirection: "row", alignItems: "center" }
