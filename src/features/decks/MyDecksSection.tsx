import { useMemo, useState } from "react"
import type { ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"
import { useConvex } from "convex/react"
import { useMMKVBoolean } from "react-native-mmkv"

import { Icon } from "@/components/Icon"
import { SectionHeader } from "@/components/NumberLane"
import { SelectBox } from "@/components/SelectBox"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { PlaceItem, PlaceMenu } from "@/features/collection/collectionPlaces"
import { listBinders, useCollectionRevision } from "@/features/collection/collectionStore"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { cardCountLabel } from "@/features/decks/deckCopy"
import { deckCoverFromCards, DeckCoverThumb } from "@/features/decks/DeckCoverThumb"
import { deleteAccountDeck, deleteLocalDeck } from "@/features/decks/deleteDeck"
import { guestDeckRouteId, useGuestDecks } from "@/features/decks/guestDeck"
import type { AccountDeckSnapshot } from "@/features/decks/MyDecksAccountSource"
import { formatName, gameName } from "@/features/game/playSystems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import type { DeckSelection } from "@/screens/DecksScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { storage } from "@/utils/storage"

import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"

type MyDeckItem = PlaceItem & {
  game: string
  format: string
  coverImageUrl?: string
  coverCardId?: string
  cardQuantity?: number
  updatedAt?: number
  built: boolean
  shareable: boolean
}

/** why: lazy, because the account deck source reaches Clerk, which jest-expo can't parse, and only signed-in shelves need it. */
function AccountDecks(props: {
  ownerId: string
  onChange: (snapshot: AccountDeckSnapshot) => void
}) {
  const { MyDecksAccountSource } =
    require("@/features/decks/MyDecksAccountSource") as typeof import("@/features/decks/MyDecksAccountSource")
  return <MyDecksAccountSource {...props} />
}

export function MyDecksSection({
  system,
  ownerId,
  onSelect,
  onAddDeck,
  selection,
  onToggle,
  onMenu,
}: {
  system: "all" | CollectionGame
  ownerId?: string
  onSelect: (deck: DeckSelection) => void
  onAddDeck: () => void
  selection?: ReadonlyMap<string, PlaceItem>
  onToggle: (deck: PlaceItem) => void
  onMenu: (menu: PlaceMenu) => void
}) {
  const { themed, theme } = useAppTheme()
  const convex = useConvex()
  const guestDecks = useGuestDecks()
  const collectionRevision = useCollectionRevision()
  const [collapsed = false, setCollapsed] = useMMKVBoolean("collection.decksCollapsed", storage)
  const [accountState, setAccountState] = useState<AccountDeckSnapshot>()

  const builtKeys = useMemo(() => {
    void collectionRevision
    return new Set(listBinders("deck").map((binder) => binder.id))
  }, [collectionRevision])

  const rows = useMemo<MyDeckItem[]>(() => {
    const activeAccount = ownerId && accountState?.ownerId === ownerId ? accountState : undefined
    const synced = activeAccount?.decks ?? []
    const hiddenLocalIds = activeAccount?.hiddenLocalIds
    const accountItems: MyDeckItem[] = synced.map((deck) => ({
      id: String(deck._id),
      name: deck.name,
      game: deck.game ?? DEFAULT_DECK_GAME,
      format: deck.format,
      coverImageUrl: deck.coverImageUrl,
      cardQuantity: deck.cardQuantity,
      updatedAt: deck.updatedAt,
      built: Boolean(deck.deckKey && builtKeys.has(deck.deckKey)),
      shareable: true,
      remove: () =>
        activeAccount &&
        deleteAccountDeck(convex, activeAccount.ownerId, {
          deckId: deck._id,
          deckKey: deck.deckKey,
        }),
    }))
    const localItems: MyDeckItem[] = guestDecks
      .filter((guest) => !hiddenLocalIds?.has(guest.localId))
      .map((guest) => {
        const game = guest.deck.game ?? DEFAULT_DECK_GAME
        const cover = deckCoverFromCards(game, guest.deck.format, guest.deck.cards)
        const key = guest.deckKey ?? guest.localId
        return {
          id: guestDeckRouteId(guest.localId),
          name: guest.deck.name,
          game,
          format: guest.deck.format,
          coverImageUrl: cover?.source,
          coverCardId: cover?.cardId,
          cardQuantity: guest.deck.cards.reduce((total, card) => total + card.quantity, 0),
          updatedAt: guest.updatedAt,
          built: builtKeys.has(key),
          shareable: false,
          remove: () => deleteLocalDeck(guest),
        }
      })
    return [...accountItems, ...localItems]
      .filter((item) => system === "all" || item.game === system)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  }, [accountState, builtKeys, convex, guestDecks, ownerId, system])

  return (
    <View testID="my-cards-decks-section">
      {ownerId ? <AccountDecks ownerId={ownerId} onChange={setAccountState} /> : null}
      <SectionHeader
        testID="my-cards-decks"
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        label={translate("decks:shelf.title")}
        count={rows.length || undefined}
        action={
          <TextAction
            testID="my-cards-add-deck"
            tx="decks:collection.addPlace"
            accessibilityLabel={translate("decks:shelf.addDeck")}
            onPress={onAddDeck}
          />
        }
      />
      {collapsed ? null : rows.length === 0 ? (
        <Text
          testID="my-cards-decks-empty"
          size="sm"
          tone="dim"
          tx="decks:shelf.noDecksDetail"
          style={themed($empty)}
        />
      ) : (
        rows.map((deck) => {
          const cards = deck.cardQuantity
            ? cardCountLabel(deck.cardQuantity)
            : translate("decks:shelf.emptyList")
          const detail = joinParts([
            system === "all" ? gameName(deck.game) : null,
            formatName(deck.game, deck.format),
            cards,
            deck.built ? translate("decks:built.label") : null,
          ])
          const summary = {
            deckId: deck.id,
            name: deck.name,
            game: deck.game,
            format: deck.format,
            cardQuantity: deck.cardQuantity,
          }
          const selected = selection?.has(deck.id)
          return (
            <TouchableOpacity
              key={deck.id}
              testID={`my-cards-deck-${deck.id}`}
              accessibilityRole={selection ? "checkbox" : "button"}
              accessibilityState={selection ? { checked: selected } : undefined}
              style={themed($row)}
              onPress={() => (selection ? onToggle(deck) : onSelect(summary))}
              onLongPress={
                selection
                  ? undefined
                  : ({ nativeEvent }) =>
                      onMenu({
                        item: deck,
                        x: nativeEvent.pageX,
                        y: nativeEvent.pageY,
                        actions: [
                          {
                            id: "built",
                            label: translate("decks:built.label"),
                            detail: translate(deck.built ? "decks:built.on" : "decks:built.off"),
                            onPress: () => onSelect({ ...summary, openAction: "built" }),
                          },
                          ...(deck.shareable
                            ? [
                                {
                                  id: "share",
                                  label: translate("decks:actions.share"),
                                  onPress: () => onSelect({ ...summary, openAction: "share" }),
                                },
                              ]
                            : []),
                        ],
                      })
              }
            >
              <DeckCoverThumb
                game={deck.game}
                source={deck.coverImageUrl}
                cardId={deck.coverCardId}
                label={deck.name}
                testID={`my-cards-deck-cover-${deck.id}`}
              />
              <View style={$copy}>
                <Text weight="medium" numberOfLines={1} text={deck.name} />
                <Text size="meta" tone="dim" numberOfLines={1} text={detail} />
              </View>
              {selection ? (
                <SelectBox selected={Boolean(selected)} />
              ) : (
                <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
              )}
            </TouchableOpacity>
          )
        })
      )}
    </View>
  )
}

const $copy: ViewStyle = { flex: 1, minWidth: 0 }
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: 56,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $empty: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.sm,
})
