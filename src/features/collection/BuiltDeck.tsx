import { useEffect, useMemo, useRef, useState } from "react"
import { ScrollView, View } from "react-native"
import type { ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { DeckActionsSheet } from "@/components/DeckActionsSheet"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { Switch } from "@/components/Toggle/Switch"
import type { DeckCard } from "@/features/decks/deckCards"
import { formatList } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import {
  buildDeck,
  deckPlace,
  deleteBinderKeepingCards,
  listBinders,
  listCollectionEntries,
  renameBinder,
  useCollectionRevision,
} from "./collectionStore"
import { planDeckPull, type DeckPullCopies } from "./deckOwnership"

interface Deck {
  deckKey: string
  name: string
  game: string
}

export function BuiltDeckSwitch({
  deck,
  cards,
  disabled,
  onAddToCollection,
}: {
  deck: Deck
  cards: readonly DeckCard[]
  disabled?: boolean
  onAddToCollection?: () => void
}) {
  const { themed } = useAppTheme()
  const revision = useCollectionRevision()
  const [sheet, setSheet] = useState<"apart" | "pull">()
  const place = useMemo(() => {
    void revision
    return deckPlace(deck.deckKey)
  }, [revision, deck.deckKey])

  // why: the collection lists the deck place by name, and renaming the deck never touches the collection.
  useEffect(() => {
    if (place && place.name !== deck.name.trim()) renameBinder(place.id, deck.name)
  }, [place, deck.name])

  return (
    <>
      <View style={themed($row)}>
        <Text size="sm" weight="medium" tx="decks:built.label" />
        <Text
          size="sm"
          tone="dim"
          numberOfLines={1}
          style={$flex}
          tx={place ? "decks:built.on" : "decks:built.off"}
        />
        <Switch
          testID="deck-built-switch"
          accessibilityLabel={translate("decks:built.label")}
          value={Boolean(place)}
          editable={!disabled}
          onValueChange={() => setSheet(place ? "apart" : "pull")}
        />
      </View>
      <TakeApartSheet deck={deck} visible={sheet === "apart"} onClose={() => setSheet(undefined)} />
      <DeckPullSheet
        deck={deck}
        cards={cards}
        visible={sheet === "pull"}
        onAddToCollection={onAddToCollection}
        onClose={() => setSheet(undefined)}
      />
    </>
  )
}

function TakeApartSheet({
  deck,
  visible,
  onClose,
}: {
  deck: Deck
  visible: boolean
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const revision = useCollectionRevision()
  const places = useMemo(() => {
    void revision
    if (!visible) return undefined
    const counts = new Map<string | undefined, number>()
    for (const entry of listCollectionEntries({ game: deck.game }))
      counts.set(entry.binderId, (counts.get(entry.binderId) ?? 0) + entry.quantity)
    const binders = listBinders("binder")
      .filter((binder) => !binder.game || binder.game === deck.game)
      .sort((a, b) => a.createdAt - b.createdAt)
    return {
      inDeck: counts.get(deck.deckKey) ?? 0,
      options: [undefined, ...binders].map((binder) => ({
        id: binder?.id,
        name: binder?.name ?? translate("decks:collection.unsorted"),
        cards: counts.get(binder?.id) ?? 0,
      })),
    }
  }, [revision, visible, deck.game, deck.deckKey])

  return (
    <DeckActionsSheet
      testID="deck-apart-sheet"
      visible={visible && places !== undefined}
      header={
        <View style={themed($header)}>
          <Text
            preset="subheading"
            text={translate("decks:built.apartTitle", { deck: deck.name })}
          />
          <Text
            size="sm"
            tone="dim"
            text={translate("decks:built.apartBody", { count: places?.inDeck ?? 0 })}
          />
        </View>
      }
      actions={(places?.options ?? []).map((option) => ({
        id: `apart-${option.id ?? "unsorted"}`,
        label: option.name,
        detail: translate("decks:cardCount", { count: option.cards }),
        onPress: () => {
          deleteBinderKeepingCards(deck.deckKey, option.id)
          onClose()
        },
      }))}
      onClose={onClose}
    />
  )
}

function DeckPullSheet({
  deck,
  cards,
  visible,
  onAddToCollection,
  onClose,
}: {
  deck: Deck
  cards: readonly DeckCard[]
  visible: boolean
  onAddToCollection?: () => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const revision = useCollectionRevision()
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  // why: iOS can't present the add sheet while this one is still dismissing, so it opens once this one is gone.
  const openAddAfterDismiss = useRef(false)
  if (!visible && skipped.size > 0) setSkipped(new Set())
  const plan = useMemo(() => {
    void revision
    return visible ? planDeckPull(deck.game, cards) : undefined
  }, [revision, visible, deck.game, cards])
  const pulled = (plan?.groups ?? []).filter((group) => !skipped.has(group.place?.id ?? ""))
  const count = pulled.reduce((sum, group) => sum + group.cards, 0)

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={() => {
        if (!openAddAfterDismiss.current) return
        openAddAfterDismiss.current = false
        onAddToCollection?.()
      }}
      expanded
      testID="deck-pull-sheet"
    >
      <View style={themed($container)}>
        <View style={themed($header)}>
          <Text
            preset="subheading"
            text={translate("decks:built.pullTitle", { deck: deck.name })}
          />
          <Text
            size="sm"
            tone="dim"
            text={translate("decks:built.pullSummary", { pulled: count, total: plan?.total ?? 0 })}
          />
        </View>
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed($sheetScrollContent)}
        >
          {plan?.groups.map((group) => {
            const inDeck = group.place?.kind === "deck" ? group.place : undefined
            const skip = inDeck !== undefined && skipped.has(inDeck.id)
            return (
              <View key={group.place?.id ?? "unsorted"} style={themed($group)}>
                <SectionHeader
                  label={
                    inDeck
                      ? translate("decks:built.inDeck", { deck: inDeck.name })
                      : (group.place?.name ?? translate("decks:collection.unsorted"))
                  }
                  count={group.cards}
                  action={
                    inDeck ? (
                      <TextAction
                        testID={`deck-pull-skip-${inDeck.id}`}
                        tx={skip ? "decks:built.pull" : "decks:built.skip"}
                        onPress={() => {
                          const next = new Set(skipped)
                          if (!next.delete(inDeck.id)) next.add(inDeck.id)
                          setSkipped(next)
                        }}
                      />
                    ) : undefined
                  }
                />
                <Text size="sm" tone={skip ? "dim" : undefined} text={copiesList(group.copies)} />
                {inDeck ? <Text size="meta" tone="dim" tx="decks:built.inUse" /> : null}
              </View>
            )
          })}
          {plan?.missing.length ? (
            <View style={themed($group)}>
              <SectionHeader
                label={translate("decks:built.missing")}
                count={plan.missing.reduce((sum, card) => sum + card.quantity, 0)}
                action={
                  onAddToCollection ? (
                    <TextAction
                      testID="deck-pull-add-missing"
                      tx="decks:collection.addToCollection"
                      onPress={() => {
                        openAddAfterDismiss.current = true
                        onClose()
                      }}
                    />
                  ) : undefined
                }
              />
              <Text size="sm" tone="dim" text={copiesList(plan.missing)} />
            </View>
          ) : null}
        </ScrollView>
        <Button
          testID="deck-pull-build"
          preset="primary"
          text={translate("decks:built.build", { count })}
          onPress={() => {
            buildDeck(
              deck,
              pulled.flatMap((group) => group.moves),
            )
            onClose()
          }}
        />
      </View>
    </Sheet>
  )
}

function copiesList(copies: readonly DeckPullCopies[]) {
  return formatList(
    copies.map(({ name, quantity }) =>
      quantity > 1 ? translate("decks:cardQuantity", { quantity, card: name }) : name,
    ),
  )
}

const $flex: ViewStyle = { flex: 1 }
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
})
const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $group: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingBottom: spacing.sm })
