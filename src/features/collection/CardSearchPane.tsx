import { useEffect, useMemo, useRef, useState } from "react"
import { TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextInput, TextStyle, ViewStyle } from "react-native"

import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { Icon } from "@/components/Icon"
import { List } from "@/components/List"
import { Text } from "@/components/Text"
import { TextField, type TextFieldAccessoryProps } from "@/components/TextField"
import { matchKey, searchCardNames, type CardNameIndex } from "@/features/decks/cardNameMatch"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import type { CatalogPrinting } from "@/storage/catalogDbTypes"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import { catalogSetIndex, normalizePrintingName } from "./cardPricing"

const SEARCH_RESULT_LIMIT = 25
const SUGGESTION_LIMIT = 8
const ROW_HEIGHT = 60
const SHEET_SETTLE_MS = 350
const THUMB_SIZE = { width: 34, height: 48 }

type CardSearchCopy = "changeCard" | "addCardTitle" | "closestReads" | "recentCards"

export interface CardSearchPaneProps {
  game: string
  catalogVersion: number
  title: `decks:cardScan.${CardSearchCopy}`
  nameIndex: CardNameIndex | undefined
  suggestions: { heading: `decks:cardScan.${CardSearchCopy}`; names: readonly string[] }
  setLock?: string
  onClearSetLock: () => void
  onBack?: () => void
  onClose: () => void
  onPickCard: (name: string) => void
  onRemoveCard?: () => void
}

type CardSearchRow = {
  name: string
  imageUrl?: string
  inLockedSet: boolean
}

function SearchIconAccessory({ style }: TextFieldAccessoryProps) {
  const { theme } = useAppTheme()
  return (
    <View style={style}>
      <Icon icon="search" size={18} color={theme.colors.textDim} />
    </View>
  )
}

// why: fuzzy matching needs three letters to say anything, so shorter text matches how a name starts.
function namesStartingWith(index: CardNameIndex, key: string) {
  const matches = index.faces.filter((face) => face.key.startsWith(key))
  matches.sort((a, b) => a.key.length - b.key.length)
  return [...new Set(matches.map((face) => index.names[face.nameIndex]))]
}

function searchNames(index: CardNameIndex, query: string, inLockedSet: (name: string) => boolean) {
  const key = matchKey(query)
  const names =
    key.length < 3
      ? namesStartingWith(index, key)
      : searchCardNames(index, query, index.names.length)
  return [...names.filter(inLockedSet), ...names.filter((name) => !inLockedSet(name))].slice(
    0,
    SEARCH_RESULT_LIMIT,
  )
}

function representativePrinting(rows: readonly CatalogPrinting[] | undefined) {
  if (!rows || rows.length === 0) return undefined
  return rows.find((row) => !row.variant) ?? rows[0]
}

export function CardSearchPane({
  game,
  catalogVersion,
  title,
  nameIndex,
  suggestions,
  setLock,
  onClearSetLock,
  onBack,
  onClose,
  onPickCard,
  onRemoveCard,
}: CardSearchPaneProps) {
  const { themed, theme } = useAppTheme()
  const [query, setQuery] = useState("")
  const input = useRef<TextInput>(null)
  // why: Android opens no keyboard for a field focused before the sheet has slid in and taken window focus.
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), SHEET_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [])
  const trimmed = query.trim()
  const hasQuery = trimmed.length > 0
  const normalizedSetLock = setLock?.trim().toUpperCase() || undefined

  const lockedSetMap = useMemo(() => {
    void catalogVersion
    return normalizedSetLock ? catalogSetIndex(game, normalizedSetLock) : undefined
  }, [game, normalizedSetLock, catalogVersion])

  const displayedNames = useMemo(() => {
    if (!hasQuery) return [...new Set(suggestions.names)].slice(0, SUGGESTION_LIMIT)
    if (!nameIndex) return []
    return searchNames(nameIndex, trimmed, (name) => lockedSetMap?.has(name) ?? false)
  }, [hasQuery, suggestions.names, nameIndex, trimmed, lockedSetMap])

  const rows = useMemo<CardSearchRow[]>(() => {
    void catalogVersion
    if (displayedNames.length === 0) return []
    const missingNormalized: string[] = []
    const normalizedByName = new Map<string, string>()
    for (const name of displayedNames) {
      if (lockedSetMap?.has(name)) continue
      const normalized = normalizePrintingName(name)
      normalizedByName.set(name, normalized)
      if (normalized) missingNormalized.push(normalized)
    }
    const byName =
      missingNormalized.length > 0
        ? catalogDb.findPrintingsByNamesBatch(game, missingNormalized)
        : new Map<string, CatalogPrinting[]>()
    return displayedNames.map((name) => {
      const locked = lockedSetMap?.get(name)
      const printing =
        locked ?? representativePrinting(byName.get(normalizedByName.get(name) ?? ""))
      return {
        name,
        imageUrl: printing?.smallImageUrl ?? printing?.imageUrl,
        inLockedSet: Boolean(locked),
      }
    })
  }, [catalogVersion, displayedNames, game, lockedSetMap])

  return (
    <View testID="card-search-pane" style={themed($container)}>
      <View style={themed($header)}>
        {onBack ? (
          <View style={$headerLeft}>
            <TouchableOpacity
              testID="card-search-back"
              accessibilityRole="button"
              accessibilityLabel={translate("common:back")}
              hitSlop={8}
              style={themed($backButton)}
              onPress={onBack}
            >
              <Icon icon="back" size={18} color={theme.colors.text} />
              <Text size="sm" weight="medium" tx="common:back" />
            </TouchableOpacity>
            <Text preset="subheading" numberOfLines={1} tx={title} />
          </View>
        ) : (
          <>
            <Text preset="subheading" numberOfLines={1} style={$headerTitle} tx={title} />
            <TouchableOpacity
              testID="card-search-cancel"
              accessibilityRole="button"
              accessibilityLabel={translate("common:cancel")}
              hitSlop={8}
              style={themed($cancelButton)}
              onPress={onClose}
            >
              <Text size="sm" weight="medium" tone="dim" tx="common:cancel" />
            </TouchableOpacity>
          </>
        )}
      </View>

      <TextField
        ref={input}
        testID="card-search-input"
        placeholderTx="decks:cardSearch.placeholder"
        accessibilityLabel={translate("decks:cardSearch.searchLabel")}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        clearable
        LeftAccessory={SearchIconAccessory}
        value={query}
        onChangeText={setQuery}
      />

      {normalizedSetLock ? (
        <View style={$chipRow}>
          <TouchableOpacity
            testID="card-search-set-lock-chip"
            accessibilityRole="button"
            accessibilityLabel={translate("decks:cardScan.setLockClear")}
            hitSlop={6}
            style={themed($setLockChip)}
            onPress={onClearSetLock}
          >
            <Text
              size="xs"
              weight="semiBold"
              style={{ color: theme.colors.tint }}
              text={translate("decks:cardScan.setLockChip", { set: normalizedSetLock })}
            />
            <Icon icon="x" size={12} color={theme.colors.tint} />
          </TouchableOpacity>
        </View>
      ) : null}

      <List
        testID="card-search-list"
        keyboardDismissMode="on-drag"
        style={$list}
        data={rows}
        extraData={normalizedSetLock}
        keyExtractor={(item) => item.name}
        estimatedItemSize={ROW_HEIGHT}
        ListHeaderComponent={
          !hasQuery && rows.length > 0 ? (
            <Text
              testID="card-search-section-heading"
              size="xxs"
              weight="semiBold"
              style={themed($sectionLabel)}
              tx={suggestions.heading}
            />
          ) : undefined
        }
        ListEmptyComponent={
          hasQuery ? (
            <Text
              size="sm"
              tone="dim"
              style={themed($emptyText)}
              tx={nameIndex ? "decks:cardSearch.noResults" : "decks:cardScan.loading"}
            />
          ) : undefined
        }
        ListFooterComponent={
          !hasQuery && onRemoveCard ? (
            <View style={themed($removeFooter)}>
              <Button
                testID="card-search-remove-card"
                preset="secondary"
                tx="decks:cardScan.removeCardAction"
                textStyle={{ color: theme.colors.error }}
                onPress={onRemoveCard}
              />
            </View>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <TouchableOpacity
            testID={`card-search-result-${index}`}
            accessibilityRole="button"
            accessibilityLabel={item.name}
            style={themed($resultRow)}
            onPress={() => onPickCard(item.name)}
          >
            <CardImage
              game={game}
              source={item.imageUrl}
              compact
              style={$thumb}
              accessibilityLabel={item.name}
            />
            <Text
              size="sm"
              weight="medium"
              numberOfLines={2}
              style={$resultName}
              text={item.name}
            />
            {normalizedSetLock && item.inLockedSet ? (
              <Text
                size="xxs"
                weight="semiBold"
                style={{ color: theme.colors.tint }}
                text={normalizedSetLock}
              />
            ) : null}
          </TouchableOpacity>
        )}
      />
    </View>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.xs,
})
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.sm,
  minHeight: 36,
})
const $headerLeft: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: "row",
  alignItems: "center",
  gap: 8,
}
const $headerTitle: TextStyle = { flex: 1 }
const $backButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: 2,
  minHeight: 36,
  paddingEnd: spacing.xxs,
})
const $cancelButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  minHeight: 36,
  justifyContent: "center",
  paddingStart: spacing.xs,
})
const $chipRow: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
}
const $setLockChip: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  minHeight: 32,
  paddingHorizontal: spacing.sm,
  paddingVertical: 4,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.tint,
  backgroundColor: colors.palette.neutral200,
})
const $list: ViewStyle = { flex: 1 }
const $sectionLabel: ThemedStyle<TextStyle> = ({ colors, spacing }) => ({
  color: colors.textDim,
  textTransform: "uppercase",
  letterSpacing: 0.6,
  paddingTop: spacing.xxs,
  paddingBottom: spacing.xs,
})
const $emptyText: ThemedStyle<TextStyle> = ({ spacing }) => ({
  paddingVertical: spacing.md,
})
const $resultRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  minHeight: ROW_HEIGHT,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $thumb: ImageStyle = THUMB_SIZE
const $resultName: TextStyle = { flex: 1, minWidth: 0 }
const $removeFooter: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.md,
  paddingBottom: spacing.sm,
})
