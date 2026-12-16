import { useState, type ReactNode } from "react"
import { SectionList, View } from "react-native"
import type { ImageStyle, ViewStyle } from "react-native"
import { useMutation, useQuery } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { Header, HeaderBack } from "@/components/Header"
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

type SuggestionSection = {
  key: string
  suggestion: {
    _id: string
    cards: DeckCard[]
    createdAt: number
    from?: string
  }
  diff: ReturnType<typeof diffVersionCards>
  data: readonly {
    key: string
    name: string
    section: string
    quantity: number
    card: DeckCard
  }[]
}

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
  const sections: SuggestionSection[] = suggestions.map((suggestion) => {
    const diff = diffVersionCards(suggestion.base, suggestion.cards)
    return {
      key: suggestion._id,
      suggestion: {
        _id: suggestion._id,
        cards: suggestion.cards,
        createdAt: suggestion.createdAt,
        ...(suggestion.from ? { from: suggestion.from } : {}),
      },
      diff,
      data: [...diff.added, ...diff.cut],
    }
  })

  async function settle(suggestion: SuggestionSection["suggestion"], action: "apply" | "dismiss") {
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
      <SectionList
        testID="deck-suggestions"
        style={$flex}
        contentContainerStyle={themed($content)}
        sections={sections}
        keyExtractor={(row) => row.key}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={error ? <AlertNote text={error} /> : null}
        ListEmptyComponent={<Text tone="dim" tx="decks:suggestions.empty" />}
        renderSectionHeader={({ section }) => (
          <View style={themed($suggestionHead)}>
            <SectionHeader
              label={joinParts([
                section.suggestion.from
                  ? translate("decks:suggestions.from", { name: section.suggestion.from })
                  : translate("decks:suggestions.someone"),
                formatDate(section.suggestion.createdAt),
              ])}
              count={section.diff.addedCount + section.diff.cutCount}
            />
            <Text
              size="xs"
              tone="dim"
              text={joinParts([
                translate("decks:versionCompare.summaryAdded", { count: section.diff.addedCount }),
                translate("decks:versionCompare.summaryCut", { count: -section.diff.cutCount }),
              ])}
            />
          </View>
        )}
        renderItem={({ item }) => (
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
        )}
        renderSectionFooter={({ section }) => (
          <View style={themed($actions)}>
            {section.data.length > 0 ? (
              <Button
                testID={`suggestion-apply-${section.suggestion._id}`}
                preset="primary"
                tx="decks:suggestions.apply"
                disabled={busyId !== undefined}
                onPress={() => void settle(section.suggestion, "apply")}
              />
            ) : null}
            <TextAction
              testID={`suggestion-dismiss-${section.suggestion._id}`}
              tx="decks:suggestions.dismiss"
              disabled={busyId !== undefined}
              onPress={() => void settle(section.suggestion, "dismiss")}
            />
          </View>
        )}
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
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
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
