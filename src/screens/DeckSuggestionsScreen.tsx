import { useState, type ReactNode } from "react"
import { View } from "react-native"
import type { ImageStyle, ViewStyle } from "react-native"
import { useMutation, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { Header, HeaderBack } from "@/components/Header"
import { List } from "@/components/List"
import { LoadingProgress } from "@/components/LoadingProgress"
import { SectionHeader } from "@/components/NumberLane"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import type { DeckCard } from "@/features/decks/deckCards"
import { diffVersionCards } from "@/features/decks/deckVersionDiff"
import { localizedDeckSections } from "@/features/game/playSystems"
import { formatDate, formatSigned, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import type { Id } from "../../convex/_generated/dataModel"

type DeckSuggestionsScreenProps = {
  deckId: string
  access?: CloudAccess
  onBack: () => void
}

type SuggestionItem = {
  _id: string
  cards: DeckCard[]
  createdAt: number
  from?: string
}

type SuggestionDiffRow = {
  key: string
  name: string
  section: string
  quantity: number
  card: DeckCard
}

type SuggestionListRow =
  | {
      kind: "header"
      key: string
      suggestion: SuggestionItem
      diff: ReturnType<typeof diffVersionCards>
    }
  | { kind: "item"; key: string; item: SuggestionDiffRow }
  | { kind: "footer"; key: string; suggestion: SuggestionItem; hasDiff: boolean }

const SUGGESTION_ROW_HEIGHT = 56

export function DeckSuggestionsScreen(props: DeckSuggestionsScreenProps) {
  return (
    <ConvexQueryBoundary
      resetKey={props.deckId}
      fallback={({ retry }) => (
        <SuggestionsFrame onBack={props.onBack} status="unavailable">
          <Text tone="dim" tx="decks:detail.loadFailed" />
          <Button tx="common:retry" onPress={retry} />
        </SuggestionsFrame>
      )}
    >
      <DeckSuggestions {...props} />
    </ConvexQueryBoundary>
  )
}

function DeckSuggestions({ deckId, access, onBack }: DeckSuggestionsScreenProps) {
  const ready = access?.ready ?? true
  const { themed, theme } = useAppTheme()
  const detail = useQuery(api.decks.detail, ready ? { deckId: deckId as Id<"decks"> } : "skip")
  const suggestions = useQuery(
    api.deckSuggestions.list,
    ready ? { deckId: deckId as Id<"decks"> } : "skip",
  )
  const setStatus = useMutation(api.deckSuggestions.setStatus)
  const [busyId, setBusyId] = useState<string>()
  const [error, setError] = useState<string>()

  if (access && !access.ready && !access.loading)
    return (
      <SuggestionsFrame onBack={onBack} status="unavailable">
        <Button
          testID="suggestions-sign-in"
          preset="primary"
          text={access.actionLabel ?? access.message}
          onPress={access.request}
        />
      </SuggestionsFrame>
    )

  if (detail === undefined || suggestions === undefined)
    return (
      <SuggestionsFrame onBack={onBack} status="loading">
        <Text tone="dim" tx="decks:detail.loading" />
      </SuggestionsFrame>
    )

  const game = detail.deck.game
  const deckSections = localizedDeckSections(game, detail.deck.format)
  const boardLabel = (section: string) =>
    section === "main"
      ? undefined
      : (deckSections.find((option) => option.id === section)?.label ?? section)
  const rows: SuggestionListRow[] = suggestions.flatMap((suggestion) => {
    const diff = diffVersionCards(suggestion.base, suggestion.cards)
    const entry: SuggestionItem = {
      _id: suggestion._id,
      cards: suggestion.cards,
      createdAt: suggestion.createdAt,
      ...(suggestion.from ? { from: suggestion.from } : {}),
    }
    const items: SuggestionDiffRow[] = [...diff.added, ...diff.cut]
    return [
      { kind: "header", key: `header:${suggestion._id}`, suggestion: entry, diff },
      ...items.map((item): SuggestionListRow => ({
        kind: "item",
        key: `item:${suggestion._id}:${item.key}`,
        item,
      })),
      {
        kind: "footer",
        key: `footer:${suggestion._id}`,
        suggestion: entry,
        hasDiff: items.length > 0,
      },
    ]
  })

  async function settle(suggestion: SuggestionItem, action: "apply" | "dismiss") {
    setBusyId(suggestion._id)
    setError(undefined)
    try {
      await setStatus({
        suggestionId: suggestion._id as Id<"deckSuggestions">,
        status: action === "apply" ? "applied" : "dismissed",
      })
    } catch (cause) {
      setError(
        convexErrorMessage(
          cause,
          translate(
            action === "apply"
              ? "decks:suggestions.applyFailed"
              : "decks:suggestions.dismissFailed",
          ),
        ),
      )
    } finally {
      setBusyId(undefined)
    }
  }

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        titleTx="decks:suggestions.title"
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      />
      <LoadingProgress
        state={busyId ? "loading" : "complete"}
        edge="bottom"
        accessibilityText={translate("decks:detail.loading")}
      />
      <List
        testID="deck-suggestions"
        style={$flex}
        contentContainerStyle={themed($content)}
        data={rows}
        extraData={busyId}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.kind}
        estimatedItemSize={SUGGESTION_ROW_HEIGHT}
        ListHeaderComponent={error ? <AlertNote text={error} /> : null}
        ListEmptyComponent={<Text tone="dim" tx="decks:suggestions.empty" />}
        renderItem={({ item: row }) => {
          if (row.kind === "header") {
            return (
              <View style={themed($suggestionHead)}>
                <SectionHeader
                  label={joinParts([
                    row.suggestion.from
                      ? translate("decks:suggestions.from", { name: row.suggestion.from })
                      : translate("decks:suggestions.someone"),
                    formatDate(row.suggestion.createdAt),
                  ])}
                  count={row.diff.addedCount + row.diff.cutCount}
                />
                <Text
                  size="xs"
                  tone="dim"
                  text={joinParts([
                    translate("decks:versionCompare.summaryAdded", { count: row.diff.addedCount }),
                    translate("decks:versionCompare.summaryCut", { count: -row.diff.cutCount }),
                  ])}
                />
              </View>
            )
          }
          if (row.kind === "footer") {
            return (
              <View style={themed($actions)}>
                {row.hasDiff ? (
                  <Button
                    testID={`suggestion-apply-${row.suggestion._id}`}
                    preset="primary"
                    tx="decks:suggestions.apply"
                    disabled={busyId !== undefined}
                    onPress={() => void settle(row.suggestion, "apply")}
                  />
                ) : null}
                <TextAction
                  testID={`suggestion-dismiss-${row.suggestion._id}`}
                  tx="decks:suggestions.dismiss"
                  disabled={busyId !== undefined}
                  onPress={() => void settle(row.suggestion, "dismiss")}
                />
              </View>
            )
          }
          const { item } = row
          return (
            <View style={themed($diffRow)}>
              <CardImage
                game={game}
                cardId={
                  item.card.scryfallId ??
                  item.card.cardId ??
                  item.card.printingId ??
                  item.card.providerCardId
                }
                source={item.card.smallImageUrl ?? item.card.imageUrl}
                accessibilityLabel={item.name}
                compact
                style={$thumb}
              />
              <Text
                size="sm"
                tone={item.quantity > 0 ? undefined : "dim"}
                numberOfLines={1}
                style={$flex}
                text={joinParts([
                  translate("decks:stats.cardChange", {
                    change: formatSigned(item.quantity),
                    card: item.name,
                  }),
                  boardLabel(item.section),
                ])}
              />
            </View>
          )
        }}
      />
    </Screen>
  )
}

function SuggestionsFrame({
  onBack,
  status,
  children,
}: {
  onBack: () => void
  status: "loading" | "unavailable"
  children?: ReactNode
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
        titleTx="decks:suggestions.title"
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      />
      <LoadingProgress
        state={status}
        edge="bottom"
        accessibilityText={translate(
          status === "loading" ? "decks:detail.loading" : "decks:detail.unavailable",
        )}
      />
      {children}
    </Screen>
  )
}

const $flex: ViewStyle = { flex: 1 }
const $screen: ViewStyle = { flex: 1, width: "100%" }
// why: LegendList's web build styles a plain div, where paddingHorizontal and alignSelf do nothing.
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $suggestionHead: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxs,
  paddingTop: spacing.md,
})
const $diffRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 52,
})
const $thumb: ImageStyle = { width: 32, height: 45 }
const $actions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.md,
  paddingTop: spacing.xs,
})
