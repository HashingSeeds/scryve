import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Platform, Pressable, TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { randomUUID } from "expo-crypto"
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
import { SectionHeader } from "@/components/NumberLane"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { collectionGameLabel } from "@/features/collection/collectionGames"
import { supportsCardScanning } from "@/features/collection/systemCapabilities"
import {
  CardScanner,
  type ScanMatchFeedback,
  type ScannedPrintingPayload,
  type ScannedPrintingUpdate,
} from "@/features/decks/CardScanner"
import {
  flushPendingPullListAcks,
  matchPullListScan,
  pendingPullListToBuyCount,
  readPullListImportLedger,
  sharePullListLink,
  summarizePulledCopies,
  unimportedPullListItems,
  usePullListImportRevision,
  type AckImportFn,
  type ClaimImportFn,
} from "@/features/decks/pullList"
import { PullListConfirmSheet } from "@/features/decks/PullListConfirmSheet"
import { useCardNameIndex } from "@/features/decks/useCardNameIndex"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { formatCopies, formatRatio, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { catalogDb } from "@/storage/catalogDb"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { convexErrorCode, convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import { CONDITION_MULTIPLIERS, type CardCondition } from "../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../convex/lib/catalogManifest"
import { nameSearchKey } from "../../convex/lib/games/cards"
import type { PullListItem, PullListPulledCopy } from "../../convex/lib/pullLists"

export type PullListView = Extract<
  FunctionReturnType<typeof api.pullLists.resolveSharedLink>,
  { kind: "pullList" }
>["pullList"]

type PendingPullOp =
  | { id: number; itemId: string; kind: "delta"; delta: number }
  | { id: number; itemId: string; kind: "set"; value: number }
  | { id: number; itemId: string; kind: "recordCopy"; copy: PullListPulledCopy }
  | { id: number; itemId: string; kind: "updateCopy"; copy: PullListPulledCopy }
  | { id: number; itemId: string; kind: "removeCopy"; copyId: string }

type TrackedPulledScan =
  { kind: "copy"; itemId: string; copy: PullListPulledCopy } | { kind: "count"; itemId: string }

function trimCopies(
  copies: readonly PullListPulledCopy[] | undefined,
  maxCount: number,
): PullListPulledCopy[] | undefined {
  if (!copies || copies.length === 0) return undefined
  const trimmed = copies.slice(0, maxCount)
  return trimmed.length > 0 ? trimmed : undefined
}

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
    let pulledCopies = item.pulledCopies ? item.pulledCopies.slice() : undefined
    let changed = false
    for (const op of itemOps) {
      if (op.kind === "set") {
        const nextPulled = Math.max(0, Math.min(item.quantity, op.value))
        const nextCopies = trimCopies(pulledCopies, nextPulled)
        if (nextPulled !== pulled || nextCopies?.length !== pulledCopies?.length) {
          pulled = nextPulled
          pulledCopies = nextCopies
          changed = true
        }
      } else if (op.kind === "delta") {
        const nextPulled = Math.max(0, Math.min(item.quantity, pulled + op.delta))
        const nextCopies = trimCopies(pulledCopies, nextPulled)
        if (nextPulled !== pulled || nextCopies?.length !== pulledCopies?.length) {
          pulled = nextPulled
          pulledCopies = nextCopies
          changed = true
        }
      } else if (op.kind === "recordCopy") {
        if (pulledCopies?.some((entry) => entry.copyId === op.copy.copyId)) continue
        if (pulled < item.quantity) {
          pulled += 1
          pulledCopies = [...(pulledCopies ?? []), op.copy]
          changed = true
        }
      } else if (op.kind === "updateCopy") {
        if (!pulledCopies) continue
        const copyIndex = pulledCopies.findIndex((entry) => entry.copyId === op.copy.copyId)
        if (copyIndex !== -1) {
          pulledCopies = pulledCopies.slice()
          pulledCopies[copyIndex] = op.copy
          changed = true
        }
      } else if (op.kind === "removeCopy") {
        if (!pulledCopies) continue
        const copyIndex = pulledCopies.findIndex((entry) => entry.copyId === op.copyId)
        if (copyIndex !== -1) {
          const nextCopies = pulledCopies.filter((_, idx) => idx !== copyIndex)
          pulled = Math.max(nextCopies.length, pulled - 1)
          pulledCopies = nextCopies.length > 0 ? nextCopies : undefined
          changed = true
        }
      }
    }
    if (!changed) return item
    if (!pulledCopies) {
      const { pulledCopies: _dropped, ...rest } = item
      return { ...rest, pulled }
    }
    return { ...item, pulled, pulledCopies }
  })
}

function pulledCopyFromScan(copyId: string, scan: ScannedPrintingPayload): PullListPulledCopy {
  const imageUrl = scan.printingId ? undefined : scan.imageUrl
  return {
    copyId,
    ...(scan.printingId ? { printingId: scan.printingId } : {}),
    ...(scan.setCode ? { setCode: scan.setCode } : {}),
    ...(scan.collectorNumber ? { collectorNumber: scan.collectorNumber } : {}),
    ...(scan.finish ? { finish: scan.finish } : {}),
    ...(scan.condition ? { condition: scan.condition } : {}),
    ...(scan.language ? { language: scan.language } : {}),
    ...(imageUrl ? { imageUrl, smallImageUrl: imageUrl } : {}),
  }
}

function pulledCopyFromUpdate(
  copyId: string,
  update: ScannedPrintingUpdate,
  prev: PullListPulledCopy,
): PullListPulledCopy {
  const language = update.language ?? prev.language
  const imageUrl = update.printingId ? undefined : (update.imageUrl ?? prev.imageUrl)
  const smallImageUrl = update.printingId ? undefined : (update.smallImageUrl ?? prev.smallImageUrl)
  return {
    copyId,
    ...(update.printingId ? { printingId: update.printingId } : {}),
    ...(update.setCode ? { setCode: update.setCode } : {}),
    ...(update.collectorNumber ? { collectorNumber: update.collectorNumber } : {}),
    ...(update.finish ? { finish: update.finish } : {}),
    ...(update.condition ? { condition: update.condition } : {}),
    ...(language ? { language } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
  }
}

function pulledCopyImages(
  game: string,
  copy: PullListPulledCopy | undefined,
): { imageUrl?: string; smallImageUrl?: string } {
  if (!copy) return {}
  if (copy.imageUrl || copy.smallImageUrl) {
    return { imageUrl: copy.imageUrl, smallImageUrl: copy.smallImageUrl }
  }
  if (!copy.printingId) return {}
  const printing = catalogDb.getPrinting(localizedCatalogGame(game, copy.language), copy.printingId)
  return { imageUrl: printing?.imageUrl, smallImageUrl: printing?.smallImageUrl }
}

type PullListRowData =
  | { kind: "header"; id: string; label: string; count: number }
  | { kind: "item"; id: string; item: PullListItem; done: boolean }

type PullListScreenProps = {
  pullList: PullListView
  onBack: () => void
}

export function PullListScreen({ pullList, onBack }: PullListScreenProps) {
  return <PullListContent pullList={pullList} onBack={onBack} />
}

function formatCondition(condition: string | undefined): string {
  if (!condition || !(condition in CONDITION_MULTIPLIERS)) return ""
  return translate(`decks:cardScan.condition.${condition as CardCondition}`)
}

function PullListContent({ pullList, onBack }: { pullList: PullListView; onBack: () => void }) {
  const { themed, theme } = useAppTheme()
  const setPulled = useMutation(api.pullLists.setPulled)
  const adjustItemPulled = useMutation(api.pullLists.adjustItemPulled)
  const recordPulledCopy = useMutation(api.pullLists.recordPulledCopy)
  const updatePulledCopy = useMutation(api.pullLists.updatePulledCopy)
  const removePulledCopy = useMutation(api.pullLists.removePulledCopy)
  const claimImport = useMutation(api.pullLists.claimImport)
  const ackImport = useMutation(api.pullLists.ackImport)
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
  const scannedCopiesByScanId = useRef(new Map<number, TrackedPulledScan>())
  const removedScansByScanId = useRef(new Map<number, TrackedPulledScan>())
  const removedCopyIds = useRef(new Set<string>())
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
      if (
        item.pulledCopies?.some(
          (copy) =>
            (copy.setCode && nameSearchKey(copy.setCode).includes(filterKey)) ||
            (copy.collectorNumber && nameSearchKey(copy.collectorNumber).includes(filterKey)),
        )
      ) {
        return true
      }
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
  const focusedDone = Boolean(focusedItem && focusedItem.pulled >= focusedItem.quantity)
  const focusedLatestCopy = focusedDone ? focusedItem?.pulledCopies?.at(-1) : undefined
  const focusedCopyImages = pulledCopyImages(pullList.game, focusedLatestCopy)
  useEffect(() => {
    if (focus.shown && !focusedItem) {
      setFocusedId(undefined)
      focus.reset()
    }
  }, [focus, focus.shown, focusedItem])

  const handleClaimImport = useCallback<ClaimImportFn>(
    (args) => claimImport({ token: pullList.token, ...args }),
    [claimImport, pullList.token],
  )
  const handleAckImport = useCallback<AckImportFn>(
    (args) => ackImport({ token: pullList.token, ...args }),
    [ackImport, pullList.token],
  )

  useEffect(() => {
    if (!pullList.isOwner) return
    void flushPendingPullListAcks(pullList.token, handleAckImport)
  }, [handleAckImport, pullList.isOwner, pullList.token])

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

  function enqueuePendingOp(op: PendingPullOp) {
    pendingOpsRef.current = [...pendingOpsRef.current, op]
    setPendingOps(pendingOpsRef.current)
  }

  function adjustScannedCountMutation(itemId: string, delta: 1 | -1, scanId?: number) {
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({ id: opId, itemId, kind: "delta", delta })
    void adjustItemPulled({ token: pullList.token, itemId, delta })
      .catch((cause: unknown) => {
        if (delta === 1 && scanId !== undefined) {
          const tracked = scannedCopiesByScanId.current.get(scanId)
          if (tracked?.kind === "count" && tracked.itemId === itemId) {
            scannedCopiesByScanId.current.delete(scanId)
          }
        }
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        settlePendingOp(opId)
      })
  }

  function recordCopyMutation(itemId: string, copy: PullListPulledCopy, scanId: number) {
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({ id: opId, itemId, kind: "recordCopy", copy })
    void recordPulledCopy({ token: pullList.token, itemId, copy })
      .then((result) => {
        if (!result.recorded) {
          const tracked = scannedCopiesByScanId.current.get(scanId)
          if (tracked?.kind === "copy" && tracked.copy.copyId === copy.copyId) {
            scannedCopiesByScanId.current.delete(scanId)
          }
        }
      })
      .catch((cause: unknown) => {
        const tracked = scannedCopiesByScanId.current.get(scanId)
        if (
          convexErrorCode(cause) === "pull_list_too_large" &&
          !removedCopyIds.current.has(copy.copyId) &&
          tracked?.kind !== "count"
        ) {
          if (tracked?.kind === "copy" && tracked.copy.copyId === copy.copyId) {
            scannedCopiesByScanId.current.set(scanId, { kind: "count", itemId })
          }
          adjustScannedCountMutation(itemId, 1, scanId)
          return
        }
        if (tracked?.kind === "copy" && tracked.copy.copyId === copy.copyId) {
          scannedCopiesByScanId.current.delete(scanId)
        }
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        removedCopyIds.current.delete(copy.copyId)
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
    const copyId = randomUUID()
    const copy = pulledCopyFromScan(copyId, scan)
    const nextPulled = Math.min(match.item.quantity, match.item.pulled + 1)
    scannedCopiesByScanId.current.set(scan.id, { kind: "copy", itemId: match.item.id, copy })
    recordCopyMutation(match.item.id, copy, scan.id)
    return {
      kind: "matched",
      message: translate("decks:pullList.scanMatched", {
        card: match.item.name,
        ratio: formatRatio(nextPulled, match.item.quantity),
      }),
    }
  }

  function handleUpdateScannedPrinting(scanId: number, update: ScannedPrintingUpdate): boolean {
    const tracked = scannedCopiesByScanId.current.get(scanId)
    if (!tracked || tracked.kind !== "copy") return false
    const nextCopy = pulledCopyFromUpdate(tracked.copy.copyId, update, tracked.copy)
    scannedCopiesByScanId.current.set(scanId, {
      kind: "copy",
      itemId: tracked.itemId,
      copy: nextCopy,
    })
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({ id: opId, itemId: tracked.itemId, kind: "updateCopy", copy: nextCopy })
    void updatePulledCopy({
      token: pullList.token,
      itemId: tracked.itemId,
      copy: nextCopy,
    })
      .catch((cause: unknown) => {
        const active = scannedCopiesByScanId.current.get(scanId)
        if (active?.kind === "copy" && active.copy === nextCopy) {
          scannedCopiesByScanId.current.set(scanId, tracked)
        }
        const removed = removedScansByScanId.current.get(scanId)
        if (removed?.kind === "copy" && removed.copy === nextCopy) {
          removedScansByScanId.current.set(scanId, tracked)
        }
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        settlePendingOp(opId)
      })
    return true
  }

  function handleRemoveScannedCard(_name: string, scanId?: number) {
    if (scanId === undefined) return
    const tracked = scannedCopiesByScanId.current.get(scanId)
    if (!tracked) return
    scannedCopiesByScanId.current.delete(scanId)
    removedScansByScanId.current.set(scanId, tracked)
    if (tracked.kind === "count") {
      adjustScannedCountMutation(tracked.itemId, -1)
      return
    }
    removedCopyIds.current.add(tracked.copy.copyId)
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({
      id: opId,
      itemId: tracked.itemId,
      kind: "removeCopy",
      copyId: tracked.copy.copyId,
    })
    void removePulledCopy({
      token: pullList.token,
      itemId: tracked.itemId,
      copyId: tracked.copy.copyId,
    })
      .catch((cause: unknown) => {
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        settlePendingOp(opId)
      })
  }

  function handleRestoreScannedCard(scanId: number): boolean {
    const snapshot = removedScansByScanId.current.get(scanId)
    if (!snapshot) return false
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    const item = currentItems.find((candidate) => candidate.id === snapshot.itemId)
    if (!item || item.pulled >= item.quantity) return false
    removedScansByScanId.current.delete(scanId)
    scannedCopiesByScanId.current.set(scanId, snapshot)
    if (snapshot.kind === "count") {
      adjustScannedCountMutation(snapshot.itemId, 1, scanId)
      return true
    }
    removedCopyIds.current.delete(snapshot.copy.copyId)
    recordCopyMutation(snapshot.itemId, snapshot.copy, scanId)
    return true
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
          claimImport={pullList.isOwner ? handleClaimImport : undefined}
          ackImport={pullList.isOwner ? handleAckImport : undefined}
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
            cardId: focusedItem.cardId ?? focusedLatestCopy?.printingId ?? focusedItem.printingId,
            printingId: focusedLatestCopy?.printingId ?? focusedItem.printingId,
            setCode: focusedLatestCopy?.setCode ?? focusedItem.setCode,
            collectorNumber: focusedLatestCopy?.collectorNumber ?? focusedItem.collectorNumber,
            imageUrl: focusedCopyImages.imageUrl ?? focusedItem.imageUrl,
            smallImageUrl: focusedCopyImages.smallImageUrl ?? focusedItem.smallImageUrl,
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
          onUpdatePrinting={handleUpdateScannedPrinting}
          removeCard={handleRemoveScannedCard}
          restoreCard={handleRestoreScannedCard}
          editsLanguage
          onClose={() => {
            scannedCopiesByScanId.current.clear()
            removedScansByScanId.current.clear()
            setScanning(false)
          }}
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
  const requestedDetail = joinParts([
    item.setCode ? item.setCode.toUpperCase() : "",
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    formatCondition(item.condition),
  ])
  const pulledDetail = item.pulledCopies?.length ? summarizePulledCopies(item.pulledCopies) : ""
  const detail = done ? pulledDetail || requestedDetail : requestedDetail || pulledDetail
  const secondaryDetail =
    !done && requestedDetail && pulledDetail && pulledDetail !== requestedDetail ? pulledDetail : ""
  const latestPulledCopy = done ? item.pulledCopies?.at(-1) : undefined
  const latestCopyImages = pulledCopyImages(game, latestPulledCopy)
  const thumbSource =
    latestCopyImages.smallImageUrl ??
    latestCopyImages.imageUrl ??
    item.smallImageUrl ??
    item.imageUrl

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
          source={thumbSource}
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
          {secondaryDetail ? (
            <Text size="xs" tone="dim" numberOfLines={1} text={secondaryDetail} />
          ) : null}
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
  marginLeft: "auto",
  marginRight: "auto",
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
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
