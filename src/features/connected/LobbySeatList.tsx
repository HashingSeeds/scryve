import type { ReactNode } from "react"
import type { GestureResponderEvent, TextStyle, ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"

import { Button } from "@/components/Button"
import { FilterChips } from "@/components/FilterChips"
import { PlayerMark } from "@/components/PlayerMark"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { RemoteValue } from "@/features/async/remoteState"
import { CloudGlyph } from "@/features/decks/CloudGlyph"
import { cardCountLabel } from "@/features/decks/deckCopy"
import { DeviceGlyph } from "@/features/decks/DeviceGlyph"
import { guestDeckLocalId, guestDeckRouteId } from "@/features/decks/guestDeck"
import { NO_PLAY_SYSTEM } from "@/features/game/playSystems"
import { formatList, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { shownMarkShape } from "../../../convex/lib/appearance"
import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"

export type LobbySeat = {
  open?: boolean
  playerId?: string
  seat: number
  displayName: string
  color: string
  shape?: string
  proShape?: string
  foil?: boolean
  deckVersionId?: string
  controlledByMe: boolean
  away?: boolean
}

export type SeatDeck = {
  game?: string
  format?: string
  _id: string
  deckKey?: string
  name: string
  cardQuantity?: number
  lastPlayedAt?: number
  versions: { _id: string; versionNumber: number; name?: string }[]
  bringingVersionId?: string
}

export type LobbyDeckState = RemoteValue<SeatDeck[]> | { status: "error"; retry: () => void }

export type LobbyDeviceDeck = {
  localId: string
  deckKey: string
  game?: string
  format?: string
  name: string
  cardQuantity: number
  syncBlocked?: "offline" | "accountFull"
  error?: string
}

export type LobbyDeviceDecks = {
  decks: readonly LobbyDeviceDeck[]
  syncingLocalId?: string
  onSyncAndUse: (seat: number, localId: string) => void
}

export type LobbySharedDeck = {
  deckKey: string
  game?: string
  format?: string
  name: string
  cardQuantity: number
}

export type LobbySharedDecks = {
  decks: readonly LobbySharedDeck[]
  onUse: (seat: number, deckKey: string) => void
}

export type SeatDeckPick = {
  system?: string
  deckIds: ReadonlySet<string>
  pick: (deckId: string) => void
}

const NO_DECK_ID = "no-deck"
const SHOWN_DECKS = 2

const cardsLabel = (quantity?: number) =>
  quantity === undefined
    ? undefined
    : quantity > 0
      ? cardCountLabel(quantity)
      : translate("decks:shelf.emptyList")

export function DeckOption({
  testID,
  name,
  detail,
  glyph,
  accessibilityLabel,
  selected = false,
  disabled = false,
  dimmed = false,
  action,
  onPress,
}: {
  testID: string
  name: string
  detail?: string
  glyph?: ReactNode
  accessibilityLabel?: string
  selected?: boolean
  disabled?: boolean
  dimmed?: boolean
  action?: ReactNode
  onPress?: () => void
}) {
  const { themed } = useAppTheme()
  const radio = (
    <View style={themed([$radio, selected && $radioOn])}>
      {selected ? <View style={themed($radioDot)} /> : null}
    </View>
  )
  const copy = (accessible: boolean) => (
    <View
      accessible={accessible}
      accessibilityLabel={accessible ? formatList([accessibilityLabel ?? name, detail]) : undefined}
      style={$optionCopy}
    >
      <View style={$optionName}>
        <Text size="sm" weight="medium" numberOfLines={1} style={$shrink} text={name} />
        {glyph}
      </View>
      {detail ? <Text size="xxs" tone="dim" numberOfLines={2} text={detail} /> : null}
    </View>
  )
  if (!onPress)
    return (
      <View testID={testID} style={[themed($option), dimmed && $dimmed]}>
        {radio}
        {copy(true)}
        {action}
      </View>
    )
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? name}
      // why: react-native-web ignores accessibilityState, and only button roles keep Space activation.
      {...{ "aria-pressed": selected }}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      activeOpacity={0.75}
      style={[themed($option), disabled && $dimmed]}
      onPress={onPress}
    >
      {radio}
      {copy(false)}
    </TouchableOpacity>
  )
}

export function LobbySeatList({
  seats,
  openSeats,
  totalSeats,
  deckState,
  deviceDecks,
  sharedDecks,
  versionLabel,
  selectingDeckSeats,
  deckRequired,
  system,
  format,
  onSelectVersion,
  onReport,
  onEditAppearance,
  onManageDecks,
  onViewAllDecks,
  onAddDeck,
}: {
  seats: LobbySeat[]
  openSeats: number
  totalSeats?: number
  deckState?: LobbyDeckState
  deviceDecks?: LobbyDeviceDecks
  sharedDecks?: LobbySharedDecks
  versionLabel: (
    version: { versionNumber: number; name?: string },
    latestVersionNumber: number,
  ) => string
  selectingDeckSeats?: ReadonlySet<number>
  deckRequired?: boolean
  system?: string
  format?: string
  onSelectVersion?: (seat: number, deckVersionId?: string) => void
  onReport?: (seat: LobbySeat) => void
  onManageDecks?: () => void
  onViewAllDecks?: (pick: SeatDeckPick) => void
  onAddDeck?: () => void
  onEditAppearance?: (seat: LobbySeat, event?: GestureResponderEvent) => void
}) {
  const { themed, theme } = useAppTheme()
  const rows: LobbySeat[] = totalSeats
    ? Array.from({ length: totalSeats }, (_, index) => {
        const seat = index + 1
        return (
          seats.find((candidate) => candidate.seat === seat) ?? {
            seat,
            open: true,
            displayName: translate("connected:seats.openSeat"),
            color: "",
            controlledByMe: false,
          }
        )
      })
    : [
        ...seats,
        ...Array.from({ length: openSeats }, (_, index) => ({
          seat: seats.length + index + 1,
          open: true,
          displayName: translate("connected:seats.openSeat"),
          color: "",
          controlledByMe: false,
        })),
      ]
  return (
    <View style={themed($list)}>
      {rows.map((seat) => {
        if (seat.open)
          return (
            <View key={`open-${seat.seat}`} testID="lobby-open-seat" style={themed($openSeat)}>
              <View style={themed($openMark)} />
              <Text size="xs" style={themed($seatPending)} tx="connected:seats.openSeat" />
              <Text size="xxs" style={themed($seatPending)} tx="connected:seats.waiting" />
            </View>
          )
        const decks = deckState?.status === "ready" ? deckState.value : undefined
        const fitsLobby = (deck: { game?: string; format?: string }) =>
          (!system || (deck.game ?? DEFAULT_DECK_GAME) === system) &&
          (!format || deck.format === format)
        const usableDecks =
          decks?.filter((deck) => deck.versions.length > 0 && fitsLobby(deck)) ?? []
        const syncedKeys = new Set(decks?.map((deck) => deck.deckKey))
        const usableDeviceDecks = decks
          ? (deviceDecks?.decks.filter(
              (deck) => fitsLobby(deck) && !syncedKeys.has(deck.deckKey),
            ) ?? [])
          : []
        const usableSharedDecks = sharedDecks?.decks.filter(fitsLobby) ?? []
        const noDecks =
          usableDecks.length === 0 &&
          usableDeviceDecks.length === 0 &&
          usableSharedDecks.length === 0
        const hasCards = (deck: { cardQuantity?: number }) => deck.cardQuantity !== 0
        const choosable =
          usableDecks.some(hasCards) ||
          usableDeviceDecks.some((deck) => hasCards(deck) && !deck.syncBlocked) ||
          usableSharedDecks.some(hasCards)
        const chosenShared = usableSharedDecks.find((deck) => deck.deckKey === seat.deckVersionId)
        const chosenDeck = usableDecks.find((deck) =>
          deck.versions.some((version) => version._id === seat.deckVersionId),
        )
        const chosenVersion = chosenDeck?.versions.find(
          (version) => version._id === seat.deckVersionId,
        )
        const latestVersionNumber = Math.max(
          ...(chosenDeck?.versions.map((version) => version.versionNumber) ?? []),
        )
        const deckReady = Boolean(seat.deckVersionId)
        const ready = !seat.away && (!deckRequired || deckReady)
        const selectingDeck = selectingDeckSeats?.has(seat.seat) ?? false
        // why: a device sync that lands later would replace any deck picked while it ran.
        const choicesLocked = selectingDeck || deviceDecks?.syncingLocalId !== undefined
        const seatDeck = (deck: SeatDeck) => {
          const version =
            deck.versions.find(({ _id }) => _id === deck.bringingVersionId) ??
            deck.versions[deck.versions.length - 1]
          if (version) onSelectVersion?.(seat.seat, version._id)
        }
        const rankedDecks = [...usableDecks].sort(
          (left, right) => (right.lastPlayedAt ?? 0) - (left.lastPlayedAt ?? 0),
        )
        const rankedIds = [
          ...rankedDecks.map(({ _id }) => _id),
          ...usableDeviceDecks.map(({ localId }) => localId),
        ]
        const pinnedIds = [
          chosenDeck?._id,
          (
            usableDeviceDecks.find(({ localId }) => localId === deviceDecks?.syncingLocalId) ??
            usableDeviceDecks.find(({ error }) => error)
          )?.localId,
        ].filter((id) => id !== undefined)
        const shownIds = new Set([...new Set([...pinnedIds, ...rankedIds])].slice(0, SHOWN_DECKS))
        const shownDecks = rankedDecks.filter(({ _id }) => shownIds.has(_id))
        const shownDeviceDecks = usableDeviceDecks.filter(({ localId }) => shownIds.has(localId))
        const blockedByFullAccount = (deck: LobbyDeviceDeck) =>
          deck.syncBlocked === "accountFull" && hasCards(deck)
        const hiddenFullDeck =
          !shownDeviceDecks.some(blockedByFullAccount) &&
          usableDeviceDecks.some(blockedByFullAccount)
        const viewAll =
          onViewAllDecks && rankedIds.length > shownIds.size
            ? () =>
                onViewAllDecks({
                  system,
                  deckIds: new Set([
                    ...usableDecks.filter(hasCards).map(({ _id }) => _id),
                    ...usableDeviceDecks
                      .filter((deck) => hasCards(deck) && !deck.syncBlocked)
                      .map(({ localId }) => guestDeckRouteId(localId)),
                  ]),
                  pick: (deckId) => {
                    const localId = guestDeckLocalId(deckId)
                    if (localId !== undefined) return deviceDecks?.onSyncAndUse(seat.seat, localId)
                    const deck = usableDecks.find(({ _id }) => _id === deckId)
                    if (deck) seatDeck(deck)
                  },
                })
            : undefined
        const offerNewDeck = Boolean(
          deckState?.status === "ready" &&
          !choosable &&
          seat.controlledByMe &&
          onAddDeck &&
          system !== NO_PLAY_SYSTEM,
        )
        const newDeckAction = offerNewDeck ? (
          <TextAction
            testID={`new-deck-seat-${seat.seat}`}
            tx="connected:seats.newDeck"
            onPress={onAddDeck}
          />
        ) : null
        return (
          <View key={seat.playerId ?? `seat-${seat.seat}`} style={themed($seat)}>
            <View style={themed($seatRow)}>
              {seat.controlledByMe && onEditAppearance ? (
                <TouchableOpacity
                  testID={`edit-appearance-seat-${seat.seat}`}
                  accessibilityRole="button"
                  accessibilityLabel={translate("connected:seats.changeAppearance")}
                  activeOpacity={0.75}
                  style={themed($markButton)}
                  onPress={(event) => onEditAppearance(seat, event)}
                >
                  <PlayerMark
                    seatNumber={seat.seat}
                    shape={shownMarkShape(seat)}
                    foil={seat.foil}
                    foilBackdrop={theme.colors.background}
                    color={seat.color}
                    size={32}
                  />
                </TouchableOpacity>
              ) : (
                <PlayerMark
                  seatNumber={seat.seat}
                  shape={shownMarkShape(seat)}
                  foil={seat.foil}
                  foilBackdrop={theme.colors.background}
                  color={seat.color}
                  size={32}
                />
              )}
              <View style={themed($seatCopy)}>
                <Text weight="medium" numberOfLines={1} text={seat.displayName} />
                {seat.controlledByMe || deckReady ? (
                  <Text
                    size="xxs"
                    numberOfLines={2}
                    style={themed(deckReady ? $seatDetail : $seatPending)}
                    text={
                      joinParts([
                        seat.controlledByMe ? translate("connected:seats.you") : undefined,
                        chosenDeck?.name ?? chosenShared?.name,
                        chosenVersion
                          ? versionLabel(chosenVersion, latestVersionNumber)
                          : undefined,
                      ]) ||
                      translate(
                        deckReady ? "connected:seats.deckSelected" : "connected:seats.noDeck",
                      )
                    }
                  />
                ) : null}
                <Text
                  testID={`seat-${seat.seat}-readiness`}
                  size="xxs"
                  weight="medium"
                  style={themed(ready ? $seatReady : $seatPending)}
                  tx={
                    ready
                      ? "connected:seats.ready"
                      : seat.away
                        ? "connected:nearby.away"
                        : seat.controlledByMe
                          ? "connected:seats.chooseDeck"
                          : "connected:seats.needsDeck"
                  }
                />
              </View>
              {onReport && !seat.controlledByMe && seat.playerId ? (
                <Button
                  testID={`lobby-report-player-seat-${seat.seat}`}
                  accessibilityLabel={translate("connected:playerActions.reportPlayer", {
                    name: seat.displayName,
                  })}
                  text="•••"
                  style={themed($report)}
                  textStyle={themed($reportText)}
                  onPress={() => onReport(seat)}
                />
              ) : null}
            </View>
            {deckState && onSelectVersion && seat.controlledByMe ? (
              <View style={themed($deckChoices)}>
                {system === NO_PLAY_SYSTEM ? (
                  <Text size="xxs" style={themed($seatPending)} tx="connected:seats.decksNotUsed" />
                ) : deckState.status === "loading" ? (
                  <View
                    testID={`seat-${seat.seat}-deck-loading`}
                    accessibilityRole="progressbar"
                    accessibilityLabel={translate("connected:seats.loadingDecksLabel")}
                    style={themed($deckLoading)}
                  >
                    <Text
                      size="xxs"
                      style={themed($seatPending)}
                      tx="connected:seats.loadingDecks"
                    />
                    <View style={themed($deckPlaceholderRow)}>
                      <View style={themed($deckPlaceholderWide)} />
                      <View style={themed($deckPlaceholderNarrow)} />
                    </View>
                  </View>
                ) : deckState.status === "error" ? (
                  <View testID={`seat-${seat.seat}-deck-error`} style={themed($deckMessage)}>
                    <Text
                      accessibilityRole="alert"
                      size="xxs"
                      style={themed($seatPending)}
                      tx={
                        deckRequired
                          ? "connected:seats.decksUnavailableRequired"
                          : "connected:seats.decksUnavailableOptional"
                      }
                    />
                    <Button
                      testID={`retry-seat-${seat.seat}-decks`}
                      tx="common:tryAgain"
                      style={themed($deckRetry)}
                      textStyle={themed($deckRetryText)}
                      onPress={deckState.retry}
                    />
                  </View>
                ) : noDecks ? (
                  <View testID={`seat-${seat.seat}-no-decks`} style={themed($deckMessage)}>
                    {newDeckAction ?? (
                      <Text
                        size="xxs"
                        tone="dim"
                        tx={
                          deckRequired
                            ? "connected:seats.addDeckToJoin"
                            : "connected:seats.noDecksYet"
                        }
                      />
                    )}
                  </View>
                ) : (
                  <View
                    testID={`seat-${seat.seat}-deck`}
                    accessibilityLabel={translate("connected:seats.deck")}
                  >
                    {deckRequired ? null : (
                      <DeckOption
                        testID={`seat-${seat.seat}-deck-${NO_DECK_ID}`}
                        name={translate("connected:seats.noDeck")}
                        selected={!chosenDeck && !chosenShared}
                        disabled={choicesLocked}
                        onPress={() => onSelectVersion(seat.seat)}
                      />
                    )}
                    {shownDecks.length > 0 ? (
                      <Text
                        size="xxs"
                        weight="medium"
                        tone="dim"
                        style={themed($section)}
                        tx="connected:seats.account"
                      />
                    ) : null}
                    {shownDecks.map((deck) => (
                      <DeckOption
                        key={deck._id}
                        testID={`seat-${seat.seat}-deck-${deck._id}`}
                        name={deck.name}
                        detail={cardsLabel(deck.cardQuantity)}
                        glyph={<CloudGlyph />}
                        accessibilityLabel={translate("connected:seats.accountDeckLabel", {
                          name: deck.name,
                        })}
                        selected={chosenDeck?._id === deck._id}
                        disabled={choicesLocked}
                        dimmed={!hasCards(deck)}
                        onPress={hasCards(deck) ? () => seatDeck(deck) : undefined}
                      />
                    ))}
                    {chosenDeck && hasCards(chosenDeck) && chosenDeck.versions.length > 1 ? (
                      <FilterChips
                        testID={`seat-${seat.seat}-version`}
                        accessibilityLabel={translate("connected:seats.deckVersion")}
                        chips={chosenDeck.versions.map((version) => ({
                          id: version._id,
                          label: versionLabel(version, latestVersionNumber),
                          disabled: choicesLocked,
                        }))}
                        selectedId={seat.deckVersionId ?? ""}
                        onSelect={(versionId) => onSelectVersion(seat.seat, versionId)}
                      />
                    ) : null}
                    {shownDeviceDecks.length > 0 ? (
                      <Text
                        size="xxs"
                        weight="medium"
                        tone="dim"
                        style={themed($section)}
                        tx="connected:seats.onDevice"
                      />
                    ) : null}
                    {shownDeviceDecks.map((deck) => {
                      const syncing = deviceDecks?.syncingLocalId === deck.localId
                      const freeSlot = deck.syncBlocked === "accountFull" && onManageDecks
                      return (
                        <DeckOption
                          key={deck.localId}
                          testID={`seat-${seat.seat}-device-deck-${deck.localId}`}
                          name={deck.name}
                          detail={
                            deck.syncBlocked === "offline"
                              ? translate("connected:seats.reconnectToSync")
                              : deck.syncBlocked === "accountFull"
                                ? translate("connected:seats.accountFull")
                                : (deck.error ?? cardsLabel(deck.cardQuantity))
                          }
                          glyph={<DeviceGlyph />}
                          accessibilityLabel={translate("decks:stats.onDeviceLabel", {
                            name: deck.name,
                          })}
                          dimmed={!hasCards(deck)}
                          action={
                            !hasCards(deck) ? undefined : freeSlot ? (
                              <TextAction
                                testID={`seat-${seat.seat}-free-slot-${deck.localId}`}
                                tx="connected:seats.freeSlot"
                                onPress={onManageDecks}
                              />
                            ) : (
                              <TextAction
                                testID={`seat-${seat.seat}-sync-and-use-${deck.localId}`}
                                tx={
                                  syncing ? "connected:seats.syncing" : "connected:seats.syncAndUse"
                                }
                                accessibilityLabel={translate("connected:seats.syncAndUseLabel", {
                                  name: deck.name,
                                })}
                                disabled={Boolean(deck.syncBlocked) || choicesLocked}
                                onPress={() => deviceDecks?.onSyncAndUse(seat.seat, deck.localId)}
                              />
                            )
                          }
                        />
                      )
                    })}
                    {viewAll ? (
                      <TextAction
                        testID={`seat-${seat.seat}-view-all-decks`}
                        tx="connected:seats.viewAllDecks"
                        disabled={choicesLocked}
                        style={$viewAll}
                        onPress={viewAll}
                      />
                    ) : null}
                    {hiddenFullDeck && onManageDecks ? (
                      <View style={themed($deckMessage)}>
                        <Text size="xxs" tone="dim" tx="connected:seats.accountFull" />
                        <TextAction
                          testID={`seat-${seat.seat}-free-slot`}
                          tx="connected:seats.freeSlot"
                          onPress={onManageDecks}
                        />
                      </View>
                    ) : null}
                    {usableSharedDecks.length > 0 ? (
                      <Text
                        size="xxs"
                        weight="medium"
                        tone="dim"
                        style={themed($section)}
                        tx="connected:seats.sharedWithYou"
                      />
                    ) : null}
                    {usableSharedDecks.map((deck) => (
                      <DeckOption
                        key={deck.deckKey}
                        testID={`seat-${seat.seat}-shared-deck-${deck.deckKey}`}
                        name={deck.name}
                        detail={cardsLabel(deck.cardQuantity)}
                        accessibilityLabel={translate("connected:seats.sharedDeckLabel", {
                          name: deck.name,
                        })}
                        selected={chosenShared?.deckKey === deck.deckKey}
                        disabled={choicesLocked}
                        dimmed={!hasCards(deck)}
                        onPress={
                          hasCards(deck)
                            ? () => sharedDecks?.onUse(seat.seat, deck.deckKey)
                            : undefined
                        }
                      />
                    ))}
                    {newDeckAction}
                  </View>
                )}
                {!deckRequired && seat.deckVersionId && noDecks ? (
                  <Button
                    tx="connected:seats.noDeck"
                    disabled={choicesLocked}
                    onPress={() => onSelectVersion(seat.seat)}
                  />
                ) : null}
                {selectingDeck ? (
                  <Text
                    testID={`seat-${seat.seat}-deck-selection-status`}
                    accessibilityRole="text"
                    accessibilityLiveRegion="polite"
                    size="xxs"
                    style={themed($seatPending)}
                    tx="connected:seats.selectingDeck"
                  />
                ) : null}
              </View>
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

const $list: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $section: ThemedStyle<TextStyle> = ({ spacing }) => ({
  paddingTop: spacing.xs,
  textTransform: "uppercase",
  letterSpacing: 0.8,
})
const $option: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 48,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $radio: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 20,
  height: 20,
  borderRadius: radius.full,
  borderWidth: 1.6,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $radioOn: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.tint })
const $radioDot: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 10,
  height: 10,
  borderRadius: radius.full,
  backgroundColor: colors.tint,
})
const $optionCopy: ViewStyle = { flex: 1, minWidth: 0 }
const $optionName: ViewStyle = { flexDirection: "row", alignItems: "center", gap: 6 }
const $shrink: TextStyle = { flexShrink: 1 }
const $dimmed: ViewStyle = { opacity: 0.5 }
const $deckChoices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 72,
  gap: spacing.xxs,
  justifyContent: "center",
})
const $seat: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  gap: spacing.xs,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $seatRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $seatCopy: ThemedStyle<ViewStyle> = () => ({ flex: 1, gap: 2 })
const $markButton: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  padding: spacing.xxs,
  borderRadius: spacing.xs,
  borderWidth: 1,
  borderColor: colors.separator,
})
const $seatDetail: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $seatPending: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $seatReady: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.success })
const $report: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 40,
  minWidth: 44,
  paddingHorizontal: spacing.xs,
})
const $reportText: ThemedStyle<TextStyle> = () => ({ fontSize: 14 })
const $viewAll: ViewStyle = { alignSelf: "flex-start" }
const $deckLoading: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $deckPlaceholderRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $deckPlaceholderWide: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 104,
  height: 40,
  borderRadius: 12,
  backgroundColor: colors.palette.neutral300,
})
const $deckPlaceholderNarrow: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 76,
  height: 40,
  borderRadius: 12,
  backgroundColor: colors.palette.neutral200,
})
const $deckMessage: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 56,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
})
const $deckRetry: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 36,
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.xs,
})
const $deckRetryText: ThemedStyle<TextStyle> = () => ({ fontSize: 13, lineHeight: 16 })
const $openSeat: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderTopWidth: 0,
  borderStartWidth: 0,
  borderEndWidth: 0,
  borderStyle: "dashed",
  borderColor: colors.separator,
})
const $openMark: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 32,
  height: 32,
  borderRadius: 16,
  borderWidth: 1,
  borderStyle: "dashed",
  borderColor: colors.separator,
})
