import { useEffect, useMemo, useState } from "react"
import { ScrollView, TouchableOpacity, View } from "react-native"
import type { ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Icon } from "@/components/Icon"
import { SectionHeader } from "@/components/NumberLane"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import {
  deckPlace,
  listBinders,
  listCollectionEntries,
  useCollectionRevision,
} from "@/features/collection/collectionStore"
import {
  applyPullListDeckUpdates,
  flushPendingPullListAcks,
  importPullListFinds,
  pendingPullListToBuyCount,
  planPullListDeckUpdates,
  PullListToBuySyncError,
  readPullListImportLedger,
  reconcilePendingPullListToBuy,
  singleReplacementName,
  summarizePulledCopies,
  unimportedPullListItems,
  usePullListImportRevision,
  type AckImportFn,
  type ApplyCloudDeckUpdatesFn,
  type ClaimImportFn,
  type PullListDeckUpdateResult,
  type ReconcileToBuyFn,
  type ServerImportedCount,
} from "@/features/decks/pullList"
import { formatCopies, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { convexErrorMessage } from "@/utils/convexError"

import type { PullListDeckUpdate, PullListItem } from "../../../convex/lib/pullLists"

type PlaceChoice = "deck" | "unsorted" | (string & {})

export interface PullListImportOutcome {
  importedCount: number
  deckUpdate?: PullListDeckUpdateResult
  deckUpdateFailed?: boolean
}

const NONE: ReadonlySet<string> = new Set()
const MAX_DECK_UPDATE_PREVIEW_LINES = 3

function formatDeckUpdateLine(update: PullListDeckUpdate): string {
  if (update.kind === "swap") {
    return update.quantity > 1
      ? translate("decks:pullList.deckUpdateSwapLineCount", {
          copies: formatCopies(update.quantity),
          from: update.replace.name,
          to: update.withCard.name,
        })
      : translate("decks:pullList.deckUpdateSwapLine", {
          from: update.replace.name,
          to: update.withCard.name,
        })
  }
  return update.quantity > 1
    ? translate("decks:pullList.deckUpdateAddLineCount", {
        copies: formatCopies(update.quantity),
        card: update.card.name,
      })
    : translate("decks:pullList.deckUpdateAddLine", {
        card: update.card.name,
      })
}

export function PullListConfirmSheet({
  visible,
  token,
  title,
  game,
  sourceDeckKey,
  items,
  serverImported,
  importStateReady = true,
  hasPendingUpdates = false,
  claimImport,
  ackImport,
  reconcileToBuy,
  applyCloudDeckUpdates,
  onClose,
  onDismissed,
  onAdded,
}: {
  visible: boolean
  token: string
  title: string
  game: string
  sourceDeckKey?: string
  items: readonly PullListItem[]
  serverImported?: readonly ServerImportedCount[]
  importStateReady?: boolean
  hasPendingUpdates?: boolean
  claimImport?: ClaimImportFn
  ackImport?: AckImportFn
  reconcileToBuy?: ReconcileToBuyFn
  applyCloudDeckUpdates?: ApplyCloudDeckUpdatesFn
  onClose: () => void
  onDismissed?: () => void
  onAdded?: (outcome: PullListImportOutcome) => void
}) {
  const { themed, theme } = useAppTheme()
  const revision = useCollectionRevision(visible)
  const ledgerRevision = usePullListImportRevision()
  const [pickedPlace, setPickedPlace] = useState<PlaceChoice>()
  const [deckUpdateOverride, setDeckUpdateOverride] = useState<boolean>()
  const [retryUpdateDeck, setRetryUpdateDeck] = useState(false)
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(NONE)
  const [error, setError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)

  if (
    !visible &&
    (pickedPlace !== undefined ||
      deckUpdateOverride !== undefined ||
      retryUpdateDeck ||
      unchecked.size > 0 ||
      error !== undefined)
  ) {
    setPickedPlace(undefined)
    setDeckUpdateOverride(undefined)
    setRetryUpdateDeck(false)
    setUnchecked(NONE)
    setError(undefined)
  }

  const unimported = useMemo(() => {
    void ledgerRevision
    return unimportedPullListItems(token, items, serverImported)
  }, [items, ledgerRevision, serverImported, token])

  const pendingClaim = useMemo(() => {
    void ledgerRevision
    return readPullListImportLedger(token).pendingClaim
  }, [ledgerRevision, token])

  const pendingToBuyCount = useMemo(() => {
    void ledgerRevision
    return pendingPullListToBuyCount(token)
  }, [ledgerRevision, token])

  useEffect(() => {
    if (!visible || !ackImport) return
    void flushPendingPullListAcks(token, ackImport)
  }, [ackImport, token, visible])

  const places = useMemo(() => {
    void revision
    if (!visible) return undefined
    const counts = new Map<string | undefined, number>()
    for (const entry of listCollectionEntries({ game })) {
      counts.set(entry.binderId, (counts.get(entry.binderId) ?? 0) + entry.quantity)
    }
    const binders = listBinders("binder")
      .filter((binder) => !binder.game || binder.game === game)
      .sort((a, b) => a.createdAt - b.createdAt)
    const built = sourceDeckKey ? Boolean(deckPlace(sourceDeckKey)) : false
    return {
      built,
      unsortedCount: counts.get(undefined) ?? 0,
      binders: binders.map((binder) => ({
        id: binder.id,
        name: binder.name,
        cards: counts.get(binder.id) ?? 0,
      })),
    }
  }, [game, revision, sourceDeckKey, visible])

  const defaultPlace: PlaceChoice = sourceDeckKey ? "deck" : "unsorted"
  const placeOptions = places
    ? [
        ...(sourceDeckKey
          ? [
              {
                id: "deck" as PlaceChoice,
                label: title,
                detail: translate(
                  places.built
                    ? "decks:addToCollection.builtDeck"
                    : "decks:addToCollection.marksBuilt",
                ),
              },
            ]
          : []),
        {
          id: "unsorted" as PlaceChoice,
          label: translate("decks:collection.unsorted"),
          detail: translate("decks:cardCount", { count: places.unsortedCount }),
        },
        ...places.binders.map((binder) => ({
          id: binder.id as PlaceChoice,
          label: binder.name,
          detail: translate("decks:cardCount", { count: binder.cards }),
        })),
      ]
    : []

  const selectedPlace =
    pickedPlace && placeOptions.some((option) => option.id === pickedPlace)
      ? pickedPlace
      : defaultPlace

  const selectedEntries = useMemo(
    () => unimported.filter(({ item }) => !unchecked.has(item.id)),
    [unchecked, unimported],
  )
  const selectedCount = selectedEntries.reduce((sum, entry) => sum + entry.quantity, 0)
  const deckUpdatePlan = useMemo(
    () => (visible && sourceDeckKey ? planPullListDeckUpdates(game, selectedEntries) : undefined),
    [game, selectedEntries, sourceDeckKey, visible],
  )
  const hasDeckUpdates = Boolean(deckUpdatePlan && deckUpdatePlan.totalCount > 0)
  const updateDeckList = deckUpdateOverride ?? selectedPlace === "deck"
  const deckUpdateSummary = deckUpdatePlan
    ? joinParts([
        deckUpdatePlan.swapCount > 0
          ? translate("decks:pullList.deckUpdateSwaps", { count: deckUpdatePlan.swapCount })
          : "",
        deckUpdatePlan.addCount > 0
          ? translate("decks:pullList.deckUpdateAdds", { count: deckUpdatePlan.addCount })
          : "",
      ])
    : ""
  const deckUpdatePreviewLines = deckUpdatePlan
    ? deckUpdatePlan.updates.slice(0, MAX_DECK_UPDATE_PREVIEW_LINES).map(formatDeckUpdateLine)
    : []
  const hiddenDeckUpdateLines = deckUpdatePlan
    ? Math.max(0, deckUpdatePlan.updates.length - deckUpdatePreviewLines.length)
    : 0
  const allChecked = unimported.every(({ item }) => !unchecked.has(item.id))
  const hasPendingClaim = Boolean(pendingClaim)
  const onlyPendingToBuy = !hasPendingClaim && unimported.length === 0 && pendingToBuyCount > 0
  const nothingToImport = !hasPendingClaim && unimported.length === 0 && pendingToBuyCount === 0

  async function runImport(selections: typeof selectedEntries, shouldUpdateDeck: boolean) {
    if (submitting || hasPendingUpdates || !importStateReady) return
    setSubmitting(true)
    setError(undefined)
    try {
      let importedCount = 0
      let importedEntries: typeof selectedEntries = []
      let toBuyFailed = false
      try {
        const imported = await importPullListFinds({
          token,
          title,
          game,
          sourceDeckKey,
          place: selectedPlace,
          items,
          selections,
          claimImport,
          ackImport,
          reconcileToBuy,
        })
        importedCount = imported.importedCount
        importedEntries = imported.importedEntries
      } catch (cause) {
        if (cause instanceof PullListToBuySyncError) {
          importedCount = cause.importedCount
          importedEntries = cause.importedEntries
          toBuyFailed = true
        } else {
          throw cause
        }
      }
      let deckUpdate: PullListDeckUpdateResult | undefined
      let deckUpdateFailed = false
      if (shouldUpdateDeck && sourceDeckKey && importedEntries.length > 0) {
        const actualPlan = planPullListDeckUpdates(game, importedEntries)
        if (actualPlan.updates.length > 0) {
          try {
            deckUpdate = await applyPullListDeckUpdates({
              sourceDeckKey,
              game,
              updates: actualPlan.updates,
              applyCloudDeckUpdates,
            })
          } catch {
            deckUpdateFailed = true
          }
        }
      }
      if (importedCount > 0 || deckUpdate || deckUpdateFailed) {
        onAdded?.({
          importedCount,
          ...(deckUpdate ? { deckUpdate } : {}),
          ...(deckUpdateFailed ? { deckUpdateFailed: true } : {}),
        })
      }
      if (toBuyFailed) {
        setError(translate("decks:pullList.toBuySyncFailed"))
        return
      }
      onClose()
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:pullList.importFailed")))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      onDismissed={onDismissed}
      testID="pull-list-confirm-sheet"
    >
      <View style={themed($container)}>
        <View style={themed($header)}>
          <Text preset="subheading" tx="decks:pullList.confirmTitle" />
          <Text
            size="sm"
            tone="dim"
            tx={
              hasPendingClaim
                ? "decks:pullList.pendingClaimBody"
                : nothingToImport
                  ? "decks:pullList.alreadyAdded"
                  : onlyPendingToBuy
                    ? "decks:pullList.pendingToBuyBody"
                    : "decks:pullList.confirmSubtitle"
            }
          />
        </View>
        {error ? <AlertNote testID="pull-list-confirm-error" text={error} /> : null}
        {!hasPendingClaim && unimported.length > 0 ? (
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed($sheetScrollContent)}
          >
            <View style={themed($section)}>
              <SectionHeader
                label={translate("decks:addToCollection.cards")}
                count={selectedCount}
                action={
                  unimported.length > 1 ? (
                    <TextAction
                      testID="pull-list-confirm-toggle-all"
                      size="xs"
                      tx={
                        allChecked
                          ? "decks:addToCollection.selectNone"
                          : "decks:addToCollection.selectAll"
                      }
                      onPress={() =>
                        setUnchecked(
                          allChecked ? new Set(unimported.map(({ item }) => item.id)) : NONE,
                        )
                      }
                    />
                  ) : undefined
                }
              />
              {unimported.map(({ item, quantity, copies }) => {
                const checked = !unchecked.has(item.id)
                const replacementName = singleReplacementName(copies, quantity)
                const hasReplacements = Boolean(copies?.some((copy) => copy.replacement))
                const copySummary = replacementName
                  ? joinParts([
                      translate("decks:pullList.replacesCard", { card: item.name }),
                      copies ? summarizePulledCopies(copies) : "",
                    ])
                  : hasReplacements && copies
                    ? summarizePulledCopies(copies, {
                        includeReplacementName: true,
                        replacedCardName: item.name,
                      })
                    : copies && copies.length > 0
                      ? summarizePulledCopies(copies)
                      : ""
                return (
                  <TouchableOpacity
                    key={item.id}
                    testID={`pull-list-confirm-card-${item.id}`}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked }}
                    style={themed($cardRow)}
                    onPress={() => {
                      const next = new Set(unchecked)
                      if (!next.delete(item.id)) next.add(item.id)
                      setUnchecked(next)
                    }}
                  >
                    <View style={[themed($check), checked && themed($checkOn)]}>
                      {checked ? (
                        <Icon
                          icon="check"
                          size={16}
                          color={accessibleForeground(theme.colors.tint)}
                        />
                      ) : null}
                    </View>
                    <View style={$flex}>
                      <View style={themed($nameRow)}>
                        <Text
                          size="sm"
                          numberOfLines={1}
                          style={$nameText}
                          text={replacementName ?? item.name}
                        />
                        {item.offered ? (
                          <View style={themed($addedBadge)}>
                            <Text
                              size="xxs"
                              weight="semiBold"
                              style={{ color: theme.colors.tint }}
                              tx="decks:pullList.addedBadge"
                            />
                          </View>
                        ) : null}
                      </View>
                      {copySummary ? (
                        <Text size="xs" tone="dim" numberOfLines={2} text={copySummary} />
                      ) : null}
                    </View>
                    {quantity > 1 ? (
                      <Text size="sm" tone="dim" text={formatCopies(quantity)} />
                    ) : null}
                  </TouchableOpacity>
                )
              })}
            </View>
            <View style={themed($section)}>
              <SectionHeader label={translate("decks:collection.where")} />
              <View style={themed($choices)}>
                {placeOptions.map((option) => (
                  <ChoiceButton
                    key={option.id}
                    testID={`pull-list-confirm-place-${option.id}`}
                    text={option.label}
                    detail={option.detail}
                    detailShrinks
                    selected={selectedPlace === option.id}
                    onPress={() => {
                      setPickedPlace(option.id)
                      setDeckUpdateOverride(undefined)
                    }}
                  />
                ))}
              </View>
            </View>
            {hasDeckUpdates ? (
              <View style={themed($section)}>
                <TouchableOpacity
                  testID="pull-list-confirm-update-deck"
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: updateDeckList }}
                  style={themed($deckUpdateRow)}
                  onPress={() => setDeckUpdateOverride(!updateDeckList)}
                >
                  <View style={[themed($check), updateDeckList && themed($checkOn)]}>
                    {updateDeckList ? (
                      <Icon
                        icon="check"
                        size={16}
                        color={accessibleForeground(theme.colors.tint)}
                      />
                    ) : null}
                  </View>
                  <View style={$flex}>
                    <Text size="sm" weight="medium" tx="decks:pullList.updateDeckList" />
                    {deckUpdateSummary ? (
                      <Text
                        testID="pull-list-confirm-deck-update-summary"
                        size="xs"
                        tone="dim"
                        text={deckUpdateSummary}
                      />
                    ) : null}
                  </View>
                </TouchableOpacity>
                {deckUpdatePreviewLines.length > 0 ? (
                  <View style={themed($deckUpdateList)}>
                    {deckUpdatePreviewLines.map((line, index) => (
                      <Text
                        key={`${index}-${line}`}
                        size="xs"
                        tone="dim"
                        numberOfLines={1}
                        text={line}
                      />
                    ))}
                    {hiddenDeckUpdateLines > 0 ? (
                      <Text
                        size="xs"
                        tone="dim"
                        text={translate("decks:issues.more", { count: hiddenDeckUpdateLines })}
                      />
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}
          </ScrollView>
        ) : null}
        {hasPendingClaim ? (
          <Button
            testID="pull-list-confirm-retry-claim"
            preset="primary"
            disabled={submitting || hasPendingUpdates || !importStateReady}
            tx="decks:pullList.retryImport"
            onPress={() => {
              void runImport([], retryUpdateDeck)
            }}
          />
        ) : nothingToImport ? (
          <Button
            testID="pull-list-confirm-close"
            preset="primary"
            tx="common:close"
            onPress={onClose}
          />
        ) : onlyPendingToBuy ? (
          <Button
            testID="pull-list-confirm-retry-to-buy"
            preset="primary"
            disabled={submitting}
            tx="decks:pullList.retryToBuySync"
            onPress={() => {
              setError(undefined)
              try {
                reconcilePendingPullListToBuy(token, game, reconcileToBuy)
                onClose()
              } catch {
                setError(translate("decks:pullList.toBuySyncFailed"))
              }
            }}
          />
        ) : (
          <Button
            testID="pull-list-confirm-submit"
            preset="primary"
            disabled={selectedCount === 0 || submitting || hasPendingUpdates || !importStateReady}
            text={translate("decks:addToCollection.confirm", { count: selectedCount })}
            onPress={() => {
              if (selectedEntries.length === 0 || selectedCount === 0) return
              const shouldUpdateDeck = hasDeckUpdates && updateDeckList
              setRetryUpdateDeck(shouldUpdateDeck)
              void runImport(selectedEntries, shouldUpdateDeck)
            }}
          />
        )}
      </View>
    </Sheet>
  )
}

const $container: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flexShrink: 1, gap: spacing.sm })
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingBottom: spacing.sm,
})
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $flex: ViewStyle = { flex: 1, minWidth: 0 }
const $nameRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $nameText: ViewStyle = { flexShrink: 1 }
const $addedBadge: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: 1,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.tint,
})
const $cardRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $deckUpdateRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
})
const $deckUpdateList: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingStart: 20 + spacing.sm,
  gap: spacing.xxxs,
})
const $check: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 20,
  height: 20,
  borderRadius: radius.xxs,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkOn: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.tint,
  borderColor: colors.tint,
})
