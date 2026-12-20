import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Platform, Pressable, TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { useMutation, useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { CardFocusDialog } from "@/components/CardFocusDialog"
import { CardImage } from "@/components/CardImage"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { DeckActionsSheet } from "@/components/DeckActionsSheet"
import { Header, HeaderBack, HeaderIcon } from "@/components/Header"
import { Icon, PressableIcon } from "@/components/Icon"
import { List } from "@/components/List"
import { LoadingProgress } from "@/components/LoadingProgress"
import { SectionHeader } from "@/components/NumberLane"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { collectionGameLabel } from "@/features/collection/collectionGames"
import { supportsCardScanning } from "@/features/collection/systemCapabilities"
import {
  CardScanner,
  type ScanMatchFeedback,
  type ScannedPrintingPayload,
} from "@/features/decks/CardScanner"
import {
  matchPullListScan,
  pendingPullListToBuyCount,
  readPullListImportLedger,
  sharePullListLink,
  unimportedPullListItems,
  usePullListImportRevision,
} from "@/features/decks/pullList"
import { PullListConfirmSheet } from "@/features/decks/PullListConfirmSheet"
import { useCardNameIndex } from "@/features/decks/useCardNameIndex"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { formatCopies, formatRatio, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import { CONDITION_MULTIPLIERS, type CardCondition } from "../../convex/lib/cardPricing"
import { nameSearchKey } from "../../convex/lib/games/cards"
import type { PullListItem } from "../../convex/lib/pullLists"

export type PullListView = NonNullable<FunctionReturnType<typeof api.pullLists.byToken>>

type PendingPullOp =
  | { id: number; itemId: string; kind: "delta"; delta: number }
  | { id: number; itemId: string; kind: "set"; value: number }

function applyPendingOps(
  items: readonly PullListItem[],
  ops: readonly PendingPullOp[],
): PullListItem[] {
  if (ops.length === 0) return items.slice()
  const opsByItem = new Map<string, PendingPullOp[]>()
  for (const op of ops) {
    const list = opsByItem.get(op.itemId)
    if (list) list.push(op)
    else opsByItem.set(op.itemId, [op])
  }
  return items.map((item) => {
    const itemOps = opsByItem.get(item.id)
    if (!itemOps) return item
    let pulled = item.pulled
    for (const op of itemOps) {
      pulled =
        op.kind === "set"
          ? Math.max(0, Math.min(item.quantity, op.value))
          : Math.max(0, Math.min(item.quantity, pulled + op.delta))
    }
    return pulled === item.pulled ? item : { ...item, pulled }
  })
}

type PullListRowData =
  | { kind: "header"; id: string; label: string; count: number }
  | { kind: "item"; id: string; item: PullListItem; done: boolean }

type PullListScreenProps = {
  token: string
  pullList?: PullListView
  onBack: () => void
}

export function PullListScreen(props: PullListScreenProps) {
  if (props.pullList) {
    return <PullListContent pullList={props.pullList} onBack={props.onBack} />
  }
  return (
    <ConvexQueryBoundary
      resetKey={props.token}
      fallback={({ retry }) => (
        <PullListFrame onBack={props.onBack} status="unavailable">
          <Text tone="dim" tx="decks:pullList.loadFailed" />
          <Button tx="common:retry" onPress={retry} />
        </PullListFrame>
      )}
    >
      <PullListQuery {...props} />
    </ConvexQueryBoundary>
  )
}

function PullListQuery({ token, onBack }: PullListScreenProps) {
  const pullList = useQuery(api.pullLists.byToken, { token })
  if (pullList === undefined) return <PullListFrame onBack={onBack} status="loading" />
  if (pullList === null)
    return (
      <PullListFrame onBack={onBack} status="unavailable">
        <Text testID="pull-list-unavailable" tone="dim" tx="decks:pullList.unavailable" />
      </PullListFrame>
    )
  return <PullListContent pullList={pullList} onBack={onBack} />
}

function PullListFrame({
  onBack,
  status,
  children,
}: {
  onBack: () => void
  status: "loading" | "unavailable"
  children?: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        title=""
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      />
      <LoadingProgress
        state={status}
        edge="bottom"
        accessibilityText={translate(
          status === "loading" ? "decks:pullList.loading" : "decks:pullList.unavailable",
        )}
      />
      <View style={themed($message)}>
        {status === "loading" ? (
          <View style={themed($titleSkeleton)}>
            <View style={themed($nameLine)} />
            <View style={themed($metaLine)} />
          </View>
        ) : null}
        {children}
      </View>
    </Screen>
  )
}

function formatCondition(condition: string | undefined): string {
  if (!condition || !(condition in CONDITION_MULTIPLIERS)) return ""
  return translate(`decks:cardScan.condition.${condition as CardCondition}`)
}

function PullListContent({ pullList, onBack }: { pullList: PullListView; onBack: () => void }) {
  const { themed, theme } = useAppTheme()
  const setPulled = useMutation(api.pullLists.setPulled)
  const adjustItemPulled = useMutation(api.pullLists.adjustItemPulled)
  const claimImport = useMutation(api.pullLists.claimImport)
  const revokePullList = useMutation(api.pullLists.revoke)
  const serverImportState = useQuery(
    api.pullLists.myImportState,
    pullList.isOwner ? { token: pullList.token } : "skip",
  )
  const ledgerRevision = usePullListImportRevision()
  const [query, setQuery] = useState("")
  const [pendingOps, setPendingOps] = useState<readonly PendingPullOp[]>([])
  const pendingOpsRef = useRef<PendingPullOp[]>([])
  const nextOpId = useRef(1)
  const serverItemsRef = useRef(pullList.items)
  serverItemsRef.current = pullList.items
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [menuOpen, setMenuOpen] = useState(false)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [focusedId, setFocusedId] = useState<string>()
  const revokeAfterMenu = useRef(false)
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const canScan = Platform.OS !== "web" && supportsCardScanning(pullList.game)
  const nameIndex = useCardNameIndex(pullList.game, deviceId, scanning && canScan)

  const effectiveItems = useMemo(
    () => applyPendingOps(pullList.items, pendingOps),
    [pullList.items, pendingOps],
  )
  const hasPendingUpdates = pendingOps.length > 0
  const importStateReady = !pullList.isOwner || serverImportState !== undefined

  const unimportedCount = useMemo(() => {
    void ledgerRevision
    if (!pullList.isOwner) return 0
    return unimportedPullListItems(
      pullList.token,
      pullList.items,
      serverImportState?.imported,
    ).reduce((sum, entry) => sum + entry.quantity, 0)
  }, [
    ledgerRevision,
    pullList.isOwner,
    pullList.items,
    pullList.token,
    serverImportState?.imported,
  ])

  const hasPendingClaim = useMemo(() => {
    void ledgerRevision
    if (!pullList.isOwner) return false
    return Boolean(readPullListImportLedger(pullList.token).pendingClaim)
  }, [ledgerRevision, pullList.isOwner, pullList.token])

  const pendingToBuyCount = useMemo(() => {
    void ledgerRevision
    if (!pullList.isOwner) return 0
    return pendingPullListToBuyCount(pullList.token)
  }, [ledgerRevision, pullList.isOwner, pullList.token])

  const totalNeeded = effectiveItems.reduce((sum, item) => sum + item.quantity, 0)
  const totalPulled = effectiveItems.reduce((sum, item) => sum + item.pulled, 0)
  const confirmedTotalPulled = pullList.items.reduce((sum, item) => sum + item.pulled, 0)
  const totalRemaining = Math.max(0, totalNeeded - totalPulled)
  const systemLabel = collectionGameLabel(pullList.game)

  const filterKey = nameSearchKey(query)
  const filteredItems = useMemo(() => {
    if (!filterKey) return effectiveItems
    return effectiveItems.filter((item) => {
      if (nameSearchKey(item.name).includes(filterKey)) return true
      if (item.setCode && nameSearchKey(item.setCode).includes(filterKey)) return true
      if (item.collectorNumber && nameSearchKey(item.collectorNumber).includes(filterKey))
        return true
      return false
    })
  }, [effectiveItems, filterKey])

  const rows = useMemo<PullListRowData[]>(() => {
    const remaining = filteredItems.filter((item) => item.pulled < item.quantity)
    const pulled = filteredItems.filter((item) => item.pulled >= item.quantity)
    const result: PullListRowData[] = []
    if (remaining.length > 0) {
      result.push({
        kind: "header",
        id: "section-remaining",
        label: translate("decks:pullList.remaining"),
        count: remaining.reduce((sum, item) => sum + (item.quantity - item.pulled), 0),
      })
      for (const item of remaining) result.push({ kind: "item", id: item.id, item, done: false })
    }
    if (pulled.length > 0) {
      result.push({
        kind: "header",
        id: "section-pulled",
        label: translate("decks:pullList.pulled"),
        count: pulled.reduce((sum, item) => sum + item.pulled, 0),
      })
      for (const item of pulled) result.push({ kind: "item", id: item.id, item, done: true })
    }
    return result
  }, [filteredItems])

  const focus = useSheetPresence(focusedId)
  const focusedItem = effectiveItems.find((item) => item.id === focus.shown)
  useEffect(() => {
    if (focus.shown && !focusedItem) {
      setFocusedId(undefined)
      focus.reset()
    }
  }, [focus, focus.shown, focusedItem])

  const confirmPresence = useSheetPresence(confirmOpen ? "open" : undefined)

  function settlePendingOp(opId: number) {
    const next = pendingOpsRef.current.filter((entry) => entry.id !== opId)
    if (next.length === pendingOpsRef.current.length) return
    pendingOpsRef.current = next
    setPendingOps(next)
  }

  function updatePulled(item: PullListItem, nextPulled: number) {
    const clamped = Math.max(0, Math.min(item.quantity, Math.round(nextPulled)))
    setError(undefined)
    const opId = nextOpId.current++
    const op: PendingPullOp = { id: opId, itemId: item.id, kind: "set", value: clamped }
    pendingOpsRef.current = [...pendingOpsRef.current, op]
    setPendingOps(pendingOpsRef.current)
    void setPulled({ token: pullList.token, itemId: item.id, pulled: clamped })
      .catch((cause: unknown) => {
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        settlePendingOp(opId)
      })
  }

  function adjustPulled(item: PullListItem, delta: number) {
    if (!Number.isInteger(delta) || delta === 0) return
    setError(undefined)
    const opId = nextOpId.current++
    const op: PendingPullOp = { id: opId, itemId: item.id, kind: "delta", delta }
    pendingOpsRef.current = [...pendingOpsRef.current, op]
    setPendingOps(pendingOpsRef.current)
    void adjustItemPulled({ token: pullList.token, itemId: item.id, delta })
      .catch((cause: unknown) => {
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        settlePendingOp(opId)
      })
  }

  function handleScanMatch(scan: ScannedPrintingPayload): ScanMatchFeedback {
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    const match = matchPullListScan(currentItems, {
      name: scan.name,
      cardId: scan.cardId,
      printingId: scan.printingId,
      setCode: scan.setCode,
      collectorNumber: scan.collectorNumber,
    })
    if (match.kind === "notFound") {
      return {
        kind: "notFound",
        message: translate("decks:pullList.scanNotOnList", { card: scan.name }),
      }
    }
    if (match.kind === "already") {
      return {
        kind: "already",
        message: translate("decks:pullList.scanAlreadyPulled", { card: match.item.name }),
      }
    }
    const nextPulled = Math.min(match.item.quantity, match.item.pulled + 1)
    adjustPulled(match.item, 1)
    return {
      kind: "matched",
      message: translate("decks:pullList.scanMatched", {
        card: match.item.name,
        ratio: formatRatio(nextPulled, match.item.quantity),
      }),
    }
  }

  async function handleShareLink() {
    setError(undefined)
    setNotice(undefined)
    try {
      const outcome = await sharePullListLink(pullList.title, pullList.token)
      if (outcome === "copied") setNotice(translate("decks:shared.linkCopied"))
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:pullList.shareFailed")))
    }
  }

  async function handleRevoke() {
    setRevoking(true)
    setError(undefined)
    try {
      await revokePullList({ token: pullList.token })
      setRevokeOpen(false)
      onBack()
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:pullList.revokeFailed")))
    } finally {
      setRevoking(false)
    }
  }

  const progressText = joinParts([
    systemLabel,
    translate("decks:pullList.progress", { pulled: totalPulled, total: totalNeeded }),
    totalRemaining > 0
      ? translate("decks:pullList.remainingCount", { count: totalRemaining })
      : translate("decks:pullList.allPulled"),
  ])

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        title=""
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
        RightActionComponent={
          pullList.isOwner ? (
            <HeaderIcon
              icon="more"
              label={translate("decks:deckView.details")}
              testID="pull-list-more"
              onPress={() => setMenuOpen(true)}
            />
          ) : undefined
        }
      />

      <View style={themed($topBlock)}>
        <View style={themed($titleGroup)}>
          <Text testID="pull-list-title" preset="heading" numberOfLines={2} text={pullList.title} />
          <Text testID="pull-list-progress" size="sm" tone="dim" text={progressText} />
        </View>
        <View style={themed($searchRow)}>
          <TextField
            testID="pull-list-search"
            value={query}
            onChangeText={setQuery}
            placeholder={translate("decks:pullList.searchPlaceholder")}
            accessibilityLabel={translate("decks:pullList.searchPlaceholder")}
            containerStyle={$searchField}
            RightAccessory={
              query
                ? () => (
                    <PressableIcon
                      testID="pull-list-search-clear"
                      icon="x"
                      size={16}
                      color={theme.colors.textDim}
                      accessibilityRole="button"
                      accessibilityLabel={translate("common:clear")}
                      containerStyle={themed($clearButton)}
                      onPress={() => setQuery("")}
                    />
                  )
                : undefined
            }
          />
          {canScan ? (
            <TouchableOpacity
              testID="pull-list-scan-button"
              accessibilityRole="button"
              accessibilityLabel={translate("decks:pullList.scanAction")}
              style={themed($scanButton)}
              onPress={() => setScanning(true)}
            >
              <Icon icon="camera" size={20} color={theme.colors.text} />
            </TouchableOpacity>
          ) : null}
        </View>
        {!pullList.isOwner && error ? <AlertNote text={error} /> : null}
      </View>

      <List
        data={rows}
        keyExtractor={(row) => row.id}
        estimatedItemSize={68}
        contentContainerStyle={themed($listContent)}
        ListEmptyComponent={
          <View style={themed($empty)}>
            <Text size="sm" tone="dim" tx="decks:pullList.noMatches" />
          </View>
        }
        renderItem={({ item: row }) => {
          if (row.kind === "header") {
            return (
              <SectionHeader label={row.label} count={row.count} style={themed($sectionHeader)} />
            )
          }
          return (
            <PullListItemRow
              game={pullList.game}
              item={row.item}
              done={row.done}
              onSetPulled={(next) => updatePulled(row.item, next)}
              onAdjustPulled={(delta) => adjustPulled(row.item, delta)}
              onShow={() => setFocusedId(row.item.id)}
            />
          )
        }}
      />

      {pullList.isOwner ? (
        <BottomActionBar style={themed($bar)}>
          {error ? <AlertNote text={error} /> : null}
          {notice ? <AlertNote tone="info" text={notice} /> : null}
          <Button
            testID="pull-list-add-found"
            preset="primary"
            disabled={
              hasPendingUpdates ||
              !importStateReady ||
              (unimportedCount === 0 && !hasPendingClaim && pendingToBuyCount === 0)
            }
            text={
              hasPendingClaim
                ? translate("decks:pullList.retryImport")
                : unimportedCount > 0
                  ? translate("decks:pullList.addFound", { count: unimportedCount })
                  : pendingToBuyCount > 0
                    ? translate("decks:pullList.retryToBuySync")
                    : confirmedTotalPulled > 0
                      ? translate("decks:pullList.allAdded")
                      : translate("decks:pullList.addFound", { count: 0 })
            }
            onPress={() => {
              if (hasPendingUpdates || !importStateReady) return
              setNotice(undefined)
              setConfirmOpen(true)
            }}
          />
        </BottomActionBar>
      ) : null}

      <DeckActionsSheet
        visible={menuOpen}
        actions={[
          {
            id: "share",
            label: translate("decks:pullList.shareLink"),
            onPress: () => {
              setMenuOpen(false)
              void handleShareLink()
            },
          },
          {
            id: "revoke",
            label: translate("decks:pullList.revoke"),
            destructive: true,
            onPress: () => {
              revokeAfterMenu.current = true
              setMenuOpen(false)
            },
          },
        ]}
        onClose={() => setMenuOpen(false)}
        onDismissed={() => {
          // why: iOS won't present a confirmation dialog while the actions sheet is still dismissing.
          if (!revokeAfterMenu.current) return
          revokeAfterMenu.current = false
          setRevokeOpen(true)
        }}
      />

      <ConfirmDialog
        visible={revokeOpen}
        title={translate("decks:pullList.revokeTitle")}
        message={translate("decks:pullList.revokeBody")}
        confirmText={translate("decks:pullList.revokeConfirm")}
        destructive
        busy={revoking}
        dialogTestID="pull-list-revoke-dialog"
        confirmTestID="pull-list-revoke-confirm"
        backdropAccessibilityLabel={translate("common:cancel")}
        onConfirm={() => void handleRevoke()}
        onClose={() => setRevokeOpen(false)}
      />

      {confirmPresence.shown ? (
        <PullListConfirmSheet
          visible={confirmPresence.visible}
          onDismissed={confirmPresence.onDismissed}
          token={pullList.token}
          title={pullList.title}
          game={pullList.game}
          sourceDeckKey={pullList.sourceDeckKey}
          items={pullList.items}
          serverImported={serverImportState?.imported}
          importStateReady={importStateReady}
          hasPendingUpdates={hasPendingUpdates}
          claimImport={
            pullList.isOwner ? (args) => claimImport({ token: pullList.token, ...args }) : undefined
          }
          onAdded={(count) => {
            setNotice(translate("decks:pullList.addedToCollection", { count }))
          }}
          onClose={() => setConfirmOpen(false)}
        />
      ) : null}

      {focusedItem ? (
        <CardFocusDialog
          visible={focus.visible}
          onDismissed={focus.onDismissed}
          onClose={() => setFocusedId(undefined)}
          showQuantity={false}
          card={{
            name: focusedItem.name,
            quantity: focusedItem.quantity,
            boardLabel: translate("decks:pullList.title"),
            game: pullList.game,
            cardId: focusedItem.cardId ?? focusedItem.printingId,
            printingId: focusedItem.printingId,
            setCode: focusedItem.setCode,
            collectorNumber: focusedItem.collectorNumber,
            imageUrl: focusedItem.imageUrl,
            smallImageUrl: focusedItem.smallImageUrl,
          }}
        />
      ) : null}

      {scanning && canScan ? (
        <CardScanner
          game={pullList.game}
          nameIndex={nameIndex}
          singleton={false}
          copiesInDeck={() => 0}
          addCards={async (names) => names.map(() => ({}))}
          onMatchScan={handleScanMatch}
          onClose={() => setScanning(false)}
        />
      ) : null}
    </Screen>
  )
}

function PullListItemRow({
  game,
  item,
  done,
  onSetPulled,
  onAdjustPulled,
  onShow,
}: {
  game: string
  item: PullListItem
  done: boolean
  onSetPulled: (pulled: number) => void
  onAdjustPulled: (delta: number) => void
  onShow: () => void
}) {
  const { themed, theme } = useAppTheme()
  const detail = joinParts([
    item.setCode ? item.setCode.toUpperCase() : "",
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    formatCondition(item.condition),
  ])

  return (
    <View testID={`pull-list-row-${item.id}`} style={[themed($row), done && $rowDone]}>
      <Pressable
        testID={`pull-list-check-${item.id}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: done }}
        accessibilityLabel={translate(
          done ? "decks:pullList.unmarkPulled" : "decks:pullList.markPulled",
          { card: item.name },
        )}
        hitSlop={6}
        style={[themed($checkbox), done && themed($checkboxDone)]}
        onPress={() => onSetPulled(done ? 0 : item.quantity)}
      >
        {done ? (
          <Icon icon="check" size={15} color={accessibleForeground(theme.colors.tint)} />
        ) : null}
      </Pressable>
      <Pressable
        testID={`pull-list-info-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardSearch.showCard", { card: item.name })}
        style={themed($info)}
        onPress={onShow}
      >
        <CardImage
          game={game}
          source={item.smallImageUrl ?? item.imageUrl}
          compact
          style={$thumb}
          accessibilityLabel={item.name}
        />
        <View style={$textBlock}>
          <Text
            size="sm"
            weight="medium"
            numberOfLines={1}
            style={done ? themed($doneName) : undefined}
            text={item.name}
          />
          {detail ? <Text size="xs" tone="dim" numberOfLines={1} text={detail} /> : null}
        </View>
      </Pressable>
      {item.quantity > 1 ? (
        <View style={themed($stepper)}>
          <TouchableOpacity
            testID={`pull-list-minus-${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={translate("decks:pullList.decreasePulled", { card: item.name })}
            disabled={item.pulled <= 0}
            hitSlop={6}
            style={[$stepButton, item.pulled <= 0 && $stepDisabled]}
            onPress={() => onAdjustPulled(-1)}
          >
            <Icon icon="minus" size={16} color={theme.colors.text} />
          </TouchableOpacity>
          <Text
            testID={`pull-list-count-${item.id}`}
            size="sm"
            weight="semiBold"
            tone={done ? "dim" : undefined}
            style={$countText}
            text={formatRatio(item.pulled, item.quantity)}
          />
          <TouchableOpacity
            testID={`pull-list-plus-${item.id}`}
            accessibilityRole="button"
            accessibilityLabel={translate("decks:pullList.increasePulled", { card: item.name })}
            disabled={item.pulled >= item.quantity}
            hitSlop={6}
            style={[$stepButton, item.pulled >= item.quantity && $stepDisabled]}
            onPress={() => onAdjustPulled(1)}
          >
            <Icon icon="plus" size={16} color={theme.colors.text} />
          </TouchableOpacity>
        </View>
      ) : (
        <Text
          testID={`pull-list-count-${item.id}`}
          size="sm"
          tone="dim"
          style={$singleCount}
          text={formatCopies(item.quantity)}
        />
      )}
    </View>
  )
}

const $screen: ViewStyle = { flex: 1, width: "100%" }
const $message: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  gap: spacing.sm,
  padding: spacing.md,
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
})
const $titleSkeleton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
const $nameLine: ThemedStyle<ViewStyle> = ({ colors }) => ({
  height: 24,
  width: "55%",
  backgroundColor: colors.separator,
})
const $metaLine: ThemedStyle<ViewStyle> = ({ colors }) => ({
  height: 12,
  width: "45%",
  backgroundColor: colors.separator,
})
const $topBlock: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.sm,
  gap: spacing.sm,
})
const $titleGroup: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xxxs,
})
const $searchRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $searchField: ViewStyle = { flex: 1 }
const $clearButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.xs,
  minHeight: 36,
  justifyContent: "center",
})
const $scanButton: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 44,
  height: 44,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.background,
  alignItems: "center",
  justifyContent: "center",
})
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xl,
})
const $sectionHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingTop: spacing.md,
  paddingBottom: spacing.xs,
})
const $empty: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingVertical: spacing.lg,
  alignItems: "center",
})
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 64,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $rowDone: ViewStyle = { opacity: 0.6 }
const $checkbox: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  width: 24,
  height: 24,
  borderRadius: radius.sm,
  borderWidth: 1.5,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkboxDone: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  backgroundColor: colors.tint,
})
const $info: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minWidth: 0,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
})
const $thumb: ImageStyle = { width: 32, height: 45 }
const $textBlock: ViewStyle = { flex: 1, minWidth: 0 }
const $doneName: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.textDim,
  textDecorationLine: "line-through",
})
const $stepper: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
})
const $stepButton: ViewStyle = {
  width: 34,
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
}
const $stepDisabled: ViewStyle = { opacity: 0.35 }
const $countText: TextStyle = {
  minWidth: 34,
  textAlign: "center",
  fontVariant: ["tabular-nums"],
}
const $singleCount: TextStyle = {
  minWidth: 28,
  textAlign: "center",
  fontVariant: ["tabular-nums"],
}
const $bar: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.surface })
