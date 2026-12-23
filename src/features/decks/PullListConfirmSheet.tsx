import { useEffect, useMemo, useRef, useState } from "react"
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
  buildPullListDeckChanges,
  clearPendingPullListDeckUpdates,
  flushPendingPullListAcks,
  flushPendingPullListDeckUpdates,
  formatPullListCopiesSummary,
  importPullListFinds,
  pendingPullListDeckUpdateCount,
  pendingPullListToBuyCount,
  PullListToBuySyncError,
  readPullListImportLedger,
  reconcilePendingPullListToBuy,
  unimportedPullListItems,
  usePullListImportRevision,
  type AckImportFn,
  type ApplyDeckUpdatesFn,
  type ClaimImportFn,
  type ReconcileToBuyFn,
  type ServerImportedCount,
} from "@/features/decks/pullList"
import { formatCopies, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { convexErrorMessage } from "@/utils/convexError"

import { nameSearchKey } from "../../../convex/lib/games/cards"
import type { PullListItem } from "../../../convex/lib/pullLists"

type PlaceChoice = "deck" | "unsorted" | (string & {})

const NONE: ReadonlySet<string> = new Set()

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
  applyDeckUpdates,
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
  applyDeckUpdates?: ApplyDeckUpdatesFn
  onClose: () => void
  onDismissed?: () => void
  onAdded?: (result: {
    importedCount: number
    deckUpdatedCount: number
    deckUpdateFailed: boolean
  }) => void
}) {
  const { themed, theme } = useAppTheme()
  const revision = useCollectionRevision(visible)
  const ledgerRevision = usePullListImportRevision()
  const [pickedPlace, setPickedPlace] = useState<PlaceChoice>()
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(NONE)
  const [updateDeckChoice, setUpdateDeckChoice] = useState<boolean>()
  const [error, setError] = useState<string>()
  const [submitting, setSubmitting] = useState(false)
  const [flushingDeck, setFlushingDeck] = useState(false)

  if (
    !visible &&
    (pickedPlace !== undefined ||
      unchecked.size > 0 ||
      updateDeckChoice !== undefined ||
      error !== undefined)
  ) {
    setPickedPlace(undefined)
    setUnchecked(NONE)
    setUpdateDeckChoice(undefined)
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

  const pendingDeckUpdateCount = useMemo(() => {
    void ledgerRevision
    return pendingPullListDeckUpdateCount(token)
  }, [ledgerRevision, token])

  const onAddedRef = useRef(onAdded)
  onAddedRef.current = onAdded
  const tokenRef = useRef(token)
  tokenRef.current = token
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!visible) return
    let cancelled = false
    if (ackImport) void flushPendingPullListAcks(token, ackImport)
    if (applyDeckUpdates) {
      setFlushingDeck(true)
      void flushPendingPullListDeckUpdates(token, applyDeckUpdates, ackImport)
        .then((result) => {
          if (!mountedRef.current || tokenRef.current !== token) return
          if (result.updatedCount > 0) {
            onAddedRef.current?.({
              importedCount: 0,
              deckUpdatedCount: result.updatedCount,
              deckUpdateFailed: result.failed,
            })
          }
          if (!cancelled && result.failed) {
            setError(translate("decks:pullList.deckUpdateFailed"))
          }
          if (ackImport) void flushPendingPullListAcks(token, ackImport)
        })
        .finally(() => {
          if (mountedRef.current) setFlushingDeck(false)
        })
    }
    return () => {
      cancelled = true
    }
  }, [ackImport, applyDeckUpdates, token, visible])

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
  const allChecked = unimported.every(({ item }) => !unchecked.has(item.id))
  const deckChanges = useMemo(
    () =>
      sourceDeckKey && applyDeckUpdates ? buildPullListDeckChanges(game, selectedEntries) : [],
    [applyDeckUpdates, game, selectedEntries, sourceDeckKey],
  )
  const deckSwapCount = deckChanges
    .filter((change) => change.kind === "replace")
    .reduce((sum, change) => sum + change.quantity, 0)
  const deckAddCount = deckChanges
    .filter((change) => change.kind === "add")
    .reduce((sum, change) => sum + change.quantity, 0)
  const canUpdateDeck = Boolean(applyDeckUpdates && sourceDeckKey && deckChanges.length > 0)
  const updateDeckChecked = updateDeckChoice ?? selectedPlace === "deck"
  const deckChangesSummary = joinParts([
    deckSwapCount > 0 ? translate("decks:pullList.deckChangesSwap", { count: deckSwapCount }) : "",
    deckAddCount > 0 ? translate("decks:pullList.deckChangesAdd", { count: deckAddCount }) : "",
  ])
  const hasPendingClaim = Boolean(pendingClaim)
  const onlyPendingToBuy = !hasPendingClaim && unimported.length === 0 && pendingToBuyCount > 0
  const onlyPendingDeckUpdates =
    !hasPendingClaim &&
    unimported.length === 0 &&
    pendingToBuyCount === 0 &&
    pendingDeckUpdateCount > 0
  const nothingToImport =
    !hasPendingClaim &&
    unimported.length === 0 &&
    pendingToBuyCount === 0 &&
    pendingDeckUpdateCount === 0

  async function runImport(selections: typeof selectedEntries) {
    if (submitting || hasPendingUpdates || !importStateReady) return
    setSubmitting(true)
    setError(undefined)
    try {
      const result = await importPullListFinds({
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
        applyDeckUpdates,
        updateDeckList: canUpdateDeck && updateDeckChecked,
      })
      if (result.importedCount > 0 || result.deckUpdatedCount > 0 || result.deckUpdateFailed) {
        onAddedRef.current?.({
          importedCount: result.importedCount,
          deckUpdatedCount: result.deckUpdatedCount,
          deckUpdateFailed: result.deckUpdateFailed,
        })
      }
      onClose()
    } catch (cause) {
      if (cause instanceof PullListToBuySyncError) {
        setError(translate("decks:pullList.toBuySyncFailed"))
      } else {
        setError(convexErrorMessage(cause, translate("decks:pullList.importFailed")))
      }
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
                    : onlyPendingDeckUpdates
                      ? "decks:pullList.deckUpdateFailed"
                      : "decks:pullList.confirmSubtitle"
            }
          />
        </View>
        {error ? <AlertNote testID="pull-list-confirm-error" text={error} /> : null}
        {!onlyPendingDeckUpdates && pendingDeckUpdateCount > 0 ? (
          <TextAction
            testID="pull-list-confirm-skip-deck"
            tx="decks:pullList.skipDeckUpdate"
            disabled={submitting || flushingDeck}
            onPress={() => {
              clearPendingPullListDeckUpdates(token, ackImport)
              setError(undefined)
              onAddedRef.current?.({
                importedCount: 0,
                deckUpdatedCount: 0,
                deckUpdateFailed: false,
              })
            }}
          />
        ) : null}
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
                const singleCopy = quantity === 1 && copies?.length === 1 ? copies[0] : undefined
                const singleReplacementName =
                  singleCopy?.replacement &&
                  singleCopy.name &&
                  nameSearchKey(singleCopy.name) !== nameSearchKey(item.name)
                    ? singleCopy.name
                    : undefined
                const displayName = singleReplacementName ?? item.name
                const copySummary = formatPullListCopiesSummary(item, copies ?? [], {
                  omitReplacementName: Boolean(singleReplacementName),
                })
                const detail = joinParts([
                  item.offered ? translate("decks:pullList.addedBadge") : "",
                  singleReplacementName
                    ? translate("decks:pullList.replacesCard", { card: item.name })
                    : "",
                  copySummary,
                ])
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
                      <Text size="sm" numberOfLines={1} text={displayName} />
                      {detail ? (
                        <Text size="xs" tone="dim" numberOfLines={2} text={detail} />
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
                    onPress={() => setPickedPlace(option.id)}
                  />
                ))}
              </View>
            </View>
            {canUpdateDeck ? (
              <TouchableOpacity
                testID="pull-list-confirm-update-deck"
                accessibilityRole="checkbox"
                accessibilityState={{ checked: updateDeckChecked }}
                style={themed($deckUpdateRow)}
                onPress={() => setUpdateDeckChoice(!updateDeckChecked)}
              >
                <View style={[themed($check), updateDeckChecked && themed($checkOn)]}>
                  {updateDeckChecked ? (
                    <Icon icon="check" size={16} color={accessibleForeground(theme.colors.tint)} />
                  ) : null}
                </View>
                <View style={$flex}>
                  <Text size="sm" weight="medium" tx="decks:pullList.updateDeckList" />
                  {deckChangesSummary ? (
                    <Text size="xs" tone="dim" text={deckChangesSummary} />
                  ) : null}
                </View>
              </TouchableOpacity>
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
              void runImport([])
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
        ) : onlyPendingDeckUpdates ? (
          <View style={themed($choices)}>
            <Button
              testID="pull-list-confirm-retry-deck"
              preset="primary"
              disabled={submitting || flushingDeck || !applyDeckUpdates}
              tx="decks:pullList.updateDeckList"
              onPress={async () => {
                if (!applyDeckUpdates || submitting || flushingDeck) return
                setSubmitting(true)
                setError(undefined)
                try {
                  const result = await flushPendingPullListDeckUpdates(
                    token,
                    applyDeckUpdates,
                    ackImport,
                  )
                  if (ackImport) void flushPendingPullListAcks(token, ackImport)
                  if (result.updatedCount > 0 || !result.failed) {
                    onAddedRef.current?.({
                      importedCount: 0,
                      deckUpdatedCount: result.updatedCount,
                      deckUpdateFailed: result.failed,
                    })
                  }
                  if (result.failed) {
                    setError(translate("decks:pullList.deckUpdateFailed"))
                    return
                  }
                  onClose()
                } finally {
                  setSubmitting(false)
                }
              }}
            />
            <Button
              testID="pull-list-confirm-skip-deck"
              preset="secondary"
              disabled={submitting || flushingDeck}
              tx="decks:pullList.skipDeckUpdate"
              onPress={() => {
                clearPendingPullListDeckUpdates(token, ackImport)
                setError(undefined)
                onAddedRef.current?.({
                  importedCount: 0,
                  deckUpdatedCount: 0,
                  deckUpdateFailed: false,
                })
                onClose()
              }}
            />
          </View>
        ) : (
          <Button
            testID="pull-list-confirm-submit"
            preset="primary"
            disabled={selectedCount === 0 || submitting || hasPendingUpdates || !importStateReady}
            text={translate("decks:addToCollection.confirm", { count: selectedCount })}
            onPress={() => {
              if (selectedEntries.length === 0 || selectedCount === 0) return
              void runImport(selectedEntries)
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
const $cardRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 44,
  paddingVertical: spacing.xxs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $deckUpdateRow: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 48,
  paddingHorizontal: spacing.sm,
  paddingVertical: spacing.xs,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.background,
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
