import { useMemo, useState } from "react"
import type { ViewStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"

import { Icon } from "@/components/Icon"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { listBinders, useCollectionRevision } from "@/features/collection/collectionStore"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { cardCountLabel } from "@/features/decks/deckCopy"
import { deckCoverFromCards, DeckCoverThumb } from "@/features/decks/DeckCoverThumb"
import { guestDeckRouteId, useGuestDecks } from "@/features/decks/guestDeck"
import type { MyDecks } from "@/features/decks/LocalDeckChoicesSource"
import { formatName, gameName } from "@/features/game/playSystems"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import type { DeckSelection } from "@/screens/DecksScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { DEFAULT_DECK_GAME } from "../../../convex/lib/deckGames"

type MyDeckItem = {
  id: string
  deckKey?: string
  name: string
  game: string
  format: string
  coverImageUrl?: string
  coverCardId?: string
  cardQuantity?: number
  updatedAt?: number
  built: boolean
}

/** why: lazy, because the deck source reaches Clerk, which jest-expo can't parse, and only signed-in shelves need it. */
function AccountDecks(props: { ownerId: string; onChange: (decks: MyDecks) => void }) {
  const { MyDecksSource } =
    require("@/features/decks/LocalDeckChoicesSource") as typeof import("@/features/decks/LocalDeckChoicesSource")
  return <MyDecksSource {...props} />
}

export function MyDecksSection({
  system,
  ownerId,
  onSelect,
  onAddDeck,
}: {
  system: "all" | CollectionGame
  ownerId?: string
  onSelect: (deck: DeckSelection) => void
  onAddDeck: () => void
}) {
  const { themed, theme } = useAppTheme()
  const guestDecks = useGuestDecks()
  const collectionRevision = useCollectionRevision()
  const [accountDecks, setAccountDecks] = useState<MyDecks>()

  const builtKeys = useMemo(() => {
    void collectionRevision
    return new Set(listBinders("deck").map((binder) => binder.id))
  }, [collectionRevision])

  const rows = useMemo<MyDeckItem[]>(() => {
    const synced = ownerId && Array.isArray(accountDecks) ? accountDecks : []
    const syncedKeys = new Set(
      synced.flatMap((deck) => (deck.deckKey !== undefined ? [deck.deckKey] : [])),
    )
    const accountItems: MyDeckItem[] = synced.map((deck) => ({
      id: String(deck._id),
      deckKey: deck.deckKey,
      name: deck.name,
      game: deck.game ?? DEFAULT_DECK_GAME,
      format: deck.format,
      coverImageUrl: deck.coverImageUrl,
      coverCardId: deck.coverCardId,
      cardQuantity: deck.cardQuantity,
      updatedAt: deck.updatedAt,
      built: Boolean(deck.deckKey && builtKeys.has(deck.deckKey)),
    }))
    const localItems: MyDeckItem[] = guestDecks
      .filter((guest) => !guest.movedFromAccount && !syncedKeys.has(guest.deckKey ?? guest.localId))
      .map((guest) => {
        const game = guest.deck.game ?? DEFAULT_DECK_GAME
        const cover = deckCoverFromCards(game, guest.deck.format, guest.deck.cards)
        const key = guest.deckKey ?? guest.localId
        return {
          id: guestDeckRouteId(guest.localId),
          deckKey: key,
          name: guest.deck.name,
          game,
          format: guest.deck.format,
          coverImageUrl: cover?.source,
          coverCardId: cover?.cardId,
          cardQuantity: guest.deck.cards.reduce((total, card) => total + card.quantity, 0),
          updatedAt: guest.updatedAt,
          built: builtKeys.has(key),
        }
      })
    return [...accountItems, ...localItems]
      .filter((item) => system === "all" || item.game === system)
      .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
  }, [accountDecks, builtKeys, guestDecks, ownerId, system])

  return (
    <View testID="my-cards-decks-section">
      {ownerId ? <AccountDecks ownerId={ownerId} onChange={setAccountDecks} /> : null}
      <SectionHeader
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
      {rows.length === 0 ? (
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
          return (
            <TouchableOpacity
              key={deck.id}
              testID={`my-cards-deck-${deck.id}`}
              accessibilityRole="button"
              style={themed($row)}
              onPress={() =>
                onSelect({
                  deckId: deck.id,
                  name: deck.name,
                  game: deck.game,
                  format: deck.format,
                  cardQuantity: deck.cardQuantity,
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
              <Icon icon="caretRight" size={14} color={theme.colors.textDim} />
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
