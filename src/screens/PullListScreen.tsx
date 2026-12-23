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
  type ScanReplaceTarget,
  type ScannedPrintingPayload,
  type ScannedPrintingUpdate,
} from "@/features/decks/CardScanner"
import {
  flushPendingPullListAcks,
  matchPullListScan,
  pendingPullListToBuyCount,
  readPullListImportLedger,
  sharePullListLink,
  singleReplacementName,
  summarizePulledCopies,
  unimportedPullListItems,
  usePullListImportRevision,
  type AckImportFn,
  type ApplyCloudDeckUpdatesFn,
  type ClaimImportFn,
  type PullListDeckUpdateResult,
} from "@/features/decks/pullList"
import {
  PullListConfirmSheet,
  type PullListImportOutcome,
} from "@/features/decks/PullListConfirmSheet"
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
import {
  MAX_PULL_LIST_ITEMS,
  type PullListItem,
  type PullListPulledCopy,
} from "../../convex/lib/pullLists"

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
  | { id: number; itemId: string; kind: "addOffered"; item: PullListItem }

type TrackedPulledScan =
  | { kind: "copy"; itemId: string; copy: PullListPulledCopy }
  | { kind: "offered"; itemId: string; name: string; cardId?: string; copy: PullListPulledCopy }
  | { kind: "count"; itemId: string }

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
  const nextItems = items.slice()
  for (const op of ops) {
    if (op.kind === "addOffered") {
      if (!nextItems.some((entry) => entry.id === op.item.id)) {
        nextItems.push(op.item)
      }
      continue
    }
    const index = nextItems.findIndex((entry) => entry.id === op.itemId)
    if (index === -1) continue
    const item = nextItems[index]
    if (op.kind === "set") {
      const nextPulled = Math.max(0, Math.min(item.quantity, op.value))
      if (item.offered && nextPulled === 0) {
        nextItems.splice(index, 1)
        continue
      }
      const nextCopies = trimCopies(item.pulledCopies, nextPulled)
      if (!nextCopies) {
        const { pulledCopies: _dropped, ...rest } = item
        nextItems[index] = { ...rest, pulled: nextPulled }
      } else {
        nextItems[index] = { ...item, pulled: nextPulled, pulledCopies: nextCopies }
      }
    } else if (op.kind === "delta") {
      const nextPulled = Math.max(0, Math.min(item.quantity, item.pulled + op.delta))
      if (item.offered && nextPulled === 0) {
        nextItems.splice(index, 1)
        continue
      }
      const nextCopies = trimCopies(item.pulledCopies, nextPulled)
      if (!nextCopies) {
        const { pulledCopies: _dropped, ...rest } = item
        nextItems[index] = { ...rest, pulled: nextPulled }
      } else {
        nextItems[index] = { ...item, pulled: nextPulled, pulledCopies: nextCopies }
      }
    } else if (op.kind === "recordCopy") {
      const existingCopies = item.pulledCopies ?? []
      if (existingCopies.some((entry) => entry.copyId === op.copy.copyId)) continue
      if (item.pulled < item.quantity) {
        nextItems[index] = {
          ...item,
          pulled: item.pulled + 1,
          pulledCopies: [...existingCopies, op.copy],
        }
      }
    } else if (op.kind === "updateCopy") {
      const existingCopies = item.pulledCopies
      if (!existingCopies) continue
      const copyIndex = existingCopies.findIndex((entry) => entry.copyId === op.copy.copyId)
      if (copyIndex !== -1) {
        const nextCopies = existingCopies.slice()
        nextCopies[copyIndex] = op.copy
        nextItems[index] = { ...item, pulledCopies: nextCopies }
      }
    } else if (op.kind === "removeCopy") {
      const existingCopies = item.pulledCopies
      if (!existingCopies) continue
      const copyIndex = existingCopies.findIndex((entry) => entry.copyId === op.copyId)
      if (copyIndex !== -1) {
        const nextCopies = existingCopies.filter((_, idx) => idx !== copyIndex)
        if (item.offered && nextCopies.length === 0) {
          nextItems.splice(index, 1)
          continue
        }
        const nextPulled = Math.max(nextCopies.length, item.pulled - 1)
        if (nextCopies.length === 0) {
          const { pulledCopies: _dropped, ...rest } = item
          nextItems[index] = { ...rest, pulled: nextPulled }
        } else {
          nextItems[index] = { ...item, pulled: nextPulled, pulledCopies: nextCopies }
        }
      }
    }
  }
  return nextItems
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
    ...(prev.name ? { name: prev.name } : {}),
    ...(prev.cardId ? { cardId: prev.cardId } : {}),
    ...(update.printingId ? { printingId: update.printingId } : {}),
    ...(update.setCode ? { setCode: update.setCode } : {}),
    ...(update.collectorNumber ? { collectorNumber: update.collectorNumber } : {}),
    ...(update.finish ? { finish: update.finish } : {}),
    ...(update.condition ? { condition: update.condition } : {}),
    ...(language ? { language } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
    ...(prev.replacement ? { replacement: true } : {}),
  }
}

function replaceTargetForItem(item: PullListItem): ScanReplaceTarget {
  const detail = joinParts([
    item.setCode ? item.setCode.toUpperCase() : "",
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    formatCondition(item.condition),
    item.quantity > 1 ? formatRatio(item.pulled, item.quantity) : "",
  ])
  return {
    id: item.id,
    name: item.name,
    ...(detail ? { detail } : {}),
    ...(item.smallImageUrl || item.imageUrl
      ? { imageUrl: item.smallImageUrl ?? item.imageUrl }
      : {}),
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

function formatDeckUpdateFeedback(result: PullListDeckUpdateResult): string {
  if (result.status === "not_found") {
    return translate("decks:pullList.deckUpdateNotFound")
  }
  if (result.appliedCount > 0 && result.skippedCount > 0) {
    return translate("decks:pullList.deckUpdatedPartial", {
      applied: result.appliedCount,
      skipped: result.skippedCount,
    })
  }
  if (result.appliedCount > 0) {
    return translate("decks:pullList.deckUpdated", { count: result.appliedCount })
  }
  if (result.skippedCount > 0) {
    return translate("decks:pullList.deckUpdateAllSkipped", { count: result.skippedCount })
  }
  return ""
}

function PullListContent({ pullList, onBack }: { pullList: PullListView; onBack: () => void }) {
  const { themed, theme } = useAppTheme()
  const setPulled = useMutation(api.pullLists.setPulled)
  const adjustItemPulled = useMutation(api.pullLists.adjustItemPulled)
  const addOfferedItem = useMutation(api.pullLists.addOfferedItem)
  const recordPulledCopy = useMutation(api.pullLists.recordPulledCopy)
  const updatePulledCopy = useMutation(api.pullLists.updatePulledCopy)
  const removePulledCopy = useMutation(api.pullLists.removePulledCopy)
  const claimImport = useMutation(api.pullLists.claimImport)
  const ackImport = useMutation(api.pullLists.ackImport)
  const applyDeckListUpdates = useMutation(api.pullLists.applyDeckListUpdates)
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

  const requestedItems = effectiveItems.filter((item) => !item.offered)
  const offeredItems = effectiveItems.filter((item) => item.offered)
  const totalNeeded = requestedItems.reduce((sum, item) => sum + item.quantity, 0)
  const totalPulled = requestedItems.reduce((sum, item) => sum + item.pulled, 0)
  const totalAdded = offeredItems.reduce((sum, item) => sum + item.pulled, 0)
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
            (copy.name && nameSearchKey(copy.name).includes(filterKey)) ||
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
    const remaining = filteredItems.filter((item) => !item.offered && item.pulled < item.quantity)
    const pulled = filteredItems.filter((item) => !item.offered && item.pulled >= item.quantity)
    const added = filteredItems.filter((item) => item.offered)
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
    if (added.length > 0) {
      result.push({
        kind: "header",
        id: "section-added",
        label: translate("decks:pullList.addedSection"),
        count: added.reduce((sum, item) => sum + item.pulled, 0),
      })
      for (const item of added) result.push({ kind: "item", id: item.id, item, done: false })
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
  const handleApplyDeckListUpdates = useCallback<ApplyCloudDeckUpdatesFn>(
    (args) => applyDeckListUpdates({ token: pullList.token, ...args }),
    [applyDeckListUpdates, pullList.token],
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

  function addOfferedMutation(offeredItem: PullListItem, copy: PullListPulledCopy, scanId: number) {
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({ id: opId, itemId: offeredItem.id, kind: "addOffered", item: offeredItem })
    void addOfferedItem({
      token: pullList.token,
      itemId: offeredItem.id,
      name: offeredItem.name,
      ...(offeredItem.cardId ? { cardId: offeredItem.cardId } : {}),
      copy,
    })
      .catch((cause: unknown) => {
        const tracked = scannedCopiesByScanId.current.get(scanId)
        if (tracked?.kind === "offered" && tracked.copy.copyId === copy.copyId) {
          scannedCopiesByScanId.current.delete(scanId)
        }
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
      })
      .finally(() => {
        removedCopyIds.current.delete(copy.copyId)
        settlePendingOp(opId)
      })
  }

  function removeOfferedItem(item: PullListItem) {
    const copy = item.pulledCopies?.[0]
    if (!copy) {
      updatePulled(item, 0)
      return
    }
    setError(undefined)
    const opId = nextOpId.current++
    enqueuePendingOp({ id: opId, itemId: item.id, kind: "removeCopy", copyId: copy.copyId })
    void removePulledCopy({
      token: pullList.token,
      itemId: item.id,
      copyId: copy.copyId,
    })
      .catch((cause: unknown) => {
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
          !copy.replacement &&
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

  function replaceTargetsForScan(scan: {
    id: number
    name: string
    cardId?: string
    printingId?: string
  }): ScanReplaceTarget[] {
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    const open = currentItems.filter((item) => !item.offered && item.pulled < item.quantity)
    const key = nameSearchKey(scan.name)
    const isSameCard = (item: PullListItem) =>
      Boolean(
        (scan.cardId && item.cardId === scan.cardId) || (key && nameSearchKey(item.name) === key),
      )
    const same: PullListItem[] = []
    const others: PullListItem[] = []
    for (const item of open) {
      if (isSameCard(item)) same.push(item)
      else others.push(item)
    }
    return (scan.printingId ? [...same, ...others] : same).map(replaceTargetForItem)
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
      if (match.sameCard) {
        return {
          kind: "notFound",
          message: translate("decks:pullList.scanDifferentPrinting", { card: scan.name }),
          sameCardTarget: replaceTargetForItem(match.sameCard),
        }
      }
      return {
        kind: "notFound",
        message: translate("decks:pullList.scanNotOnList", { card: scan.name }),
      }
    }
    if (match.kind === "already") {
      return {
        kind: "already",
        message: translate("decks:pullList.scanAlreadyPulled", { card: match.item.name }),
        ...(match.sameCard ? { sameCardTarget: replaceTargetForItem(match.sameCard) } : {}),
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

  function handleAddOffList(scan: ScannedPrintingPayload): ScanMatchFeedback {
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    if (currentItems.length >= MAX_PULL_LIST_ITEMS) {
      return {
        kind: "notFound",
        message: translate("decks:pullList.tooManyItems", {
          count: currentItems.length + 1,
          max: MAX_PULL_LIST_ITEMS,
        }),
      }
    }
    const itemId = `offered-${randomUUID()}`
    const copyId = randomUUID()
    const copy = pulledCopyFromScan(copyId, scan)
    const offeredItem: PullListItem = {
      id: itemId,
      name: scan.name,
      quantity: 1,
      pulled: 1,
      offered: true,
      ...(scan.cardId ? { cardId: scan.cardId } : {}),
      pulledCopies: [copy],
    }
    scannedCopiesByScanId.current.set(scan.id, {
      kind: "offered",
      itemId,
      name: scan.name,
      cardId: scan.cardId,
      copy,
    })
    addOfferedMutation(offeredItem, copy, scan.id)
    return {
      kind: "matched",
      message: translate("decks:pullList.scanAddedOffList", { card: scan.name }),
      detail: translate("decks:pullList.addedBadge"),
    }
  }

  function handleReplaceMatch(scan: ScannedPrintingPayload, targetId: string): ScanMatchFeedback {
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    const target = currentItems.find((item) => item.id === targetId && !item.offered)
    if (!target) {
      return {
        kind: "notFound",
        message: translate("decks:pullList.updateFailed"),
      }
    }
    if (target.pulled >= target.quantity) {
      return {
        kind: "already",
        message: translate("decks:pullList.scanAlreadyPulled", { card: target.name }),
      }
    }
    const sameCard = Boolean(
      (scan.cardId && target.cardId === scan.cardId) ||
      nameSearchKey(scan.name) === nameSearchKey(target.name),
    )
    if (!sameCard && !scan.printingId) {
      return {
        kind: "notFound",
        message: translate("decks:pullList.updateFailed"),
      }
    }
    const copyId = randomUUID()
    const copy: PullListPulledCopy = {
      ...pulledCopyFromScan(copyId, scan),
      name: scan.name,
      ...(scan.cardId ? { cardId: scan.cardId } : {}),
      replacement: true,
    }
    scannedCopiesByScanId.current.set(scan.id, { kind: "copy", itemId: target.id, copy })
    recordCopyMutation(target.id, copy, scan.id)
    return {
      kind: "matched",
      message: translate("decks:pullList.scanReplaced", {
        card: scan.name,
        target: target.name,
      }),
      detail: translate("decks:pullList.replacesCard", { card: target.name }),
    }
  }

  function handleUpdateScannedPrinting(scanId: number, update: ScannedPrintingUpdate): boolean {
    const tracked = scannedCopiesByScanId.current.get(scanId)
    if (!tracked || tracked.kind === "count") return false
    const nextCopy = pulledCopyFromUpdate(tracked.copy.copyId, update, tracked.copy)
    const updatedTracked: TrackedPulledScan =
      tracked.kind === "offered"
        ? { ...tracked, copy: nextCopy }
        : { kind: "copy", itemId: tracked.itemId, copy: nextCopy }
    scannedCopiesByScanId.current.set(scanId, updatedTracked)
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
        if (active && active.kind !== "count" && active.copy === nextCopy) {
          scannedCopiesByScanId.current.set(scanId, tracked)
        }
        const removed = removedScansByScanId.current.get(scanId)
        if (removed && removed.kind !== "count" && removed.copy === nextCopy) {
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
    if (snapshot.kind === "offered") {
      if (
        currentItems.length >= MAX_PULL_LIST_ITEMS ||
        currentItems.some((candidate) => candidate.id === snapshot.itemId)
      ) {
        return false
      }
      removedScansByScanId.current.delete(scanId)
      scannedCopiesByScanId.current.set(scanId, snapshot)
      removedCopyIds.current.delete(snapshot.copy.copyId)
      const restoredItem: PullListItem = {
        id: snapshot.itemId,
        name: snapshot.name,
        quantity: 1,
        pulled: 1,
        offered: true,
        ...(snapshot.cardId ? { cardId: snapshot.cardId } : {}),
        pulledCopies: [snapshot.copy],
      }
      addOfferedMutation(restoredItem, snapshot.copy, scanId)
      return true
    }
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
    totalAdded > 0 ? translate("decks:pullList.addedCount", { count: totalAdded }) : "",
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
              onRemoveOffered={() => removeOfferedItem(row.item)}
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
          applyCloudDeckUpdates={pullList.isOwner ? handleApplyDeckListUpdates : undefined}
          onAdded={(outcome: PullListImportOutcome) => {
            const addedMessage =
              outcome.importedCount > 0
                ? translate("decks:pullList.addedToCollection", { count: outcome.importedCount })
                : ""
            const deckMessage = outcome.deckUpdate
              ? formatDeckUpdateFeedback(outcome.deckUpdate)
              : ""
            const combined = [addedMessage, deckMessage].filter(Boolean).join(" ")
            if (combined) setNotice(combined)
            if (outcome.deckUpdateFailed) {
              setError(translate("decks:pullList.deckUpdateFailed"))
            }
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
            name: focusedLatestCopy?.replacement
              ? (focusedLatestCopy.name ?? focusedItem.name)
              : focusedItem.name,
            quantity: focusedItem.quantity,
            boardLabel: translate("decks:pullList.title"),
            game: pullList.game,
            cardId: focusedLatestCopy?.replacement
              ? (focusedLatestCopy.cardId ?? focusedLatestCopy.printingId)
              : (focusedItem.cardId ?? focusedLatestCopy?.printingId ?? focusedItem.printingId),
            printingId: focusedLatestCopy?.replacement
              ? focusedLatestCopy.printingId
              : (focusedLatestCopy?.printingId ?? focusedItem.printingId),
            setCode: focusedLatestCopy?.replacement
              ? focusedLatestCopy.setCode
              : (focusedLatestCopy?.setCode ?? focusedItem.setCode),
            collectorNumber: focusedLatestCopy?.replacement
              ? focusedLatestCopy.collectorNumber
              : (focusedLatestCopy?.collectorNumber ?? focusedItem.collectorNumber),
            imageUrl: focusedLatestCopy?.replacement
              ? focusedCopyImages.imageUrl
              : (focusedCopyImages.imageUrl ?? focusedItem.imageUrl),
            smallImageUrl: focusedLatestCopy?.replacement
              ? focusedCopyImages.smallImageUrl
              : (focusedCopyImages.smallImageUrl ?? focusedItem.smallImageUrl),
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
          onAddOffList={handleAddOffList}
          onReplaceMatch={handleReplaceMatch}
          replaceTargets={replaceTargetsForScan}
          onUpdatePrinting={handleUpdateScannedPrinting}
          removeCard={handleRemoveScannedCard}
          restoreCard={handleRestoreScannedCard}
          editsLanguage
          defaultShowPrices={false}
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
  onRemoveOffered,
  onShow,
}: {
  game: string
  item: PullListItem
  done: boolean
  onSetPulled: (pulled: number) => void
  onAdjustPulled: (delta: number) => void
  onRemoveOffered: () => void
  onShow: () => void
}) {
  const { themed, theme } = useAppTheme()
  const isOffered = Boolean(item.offered)
  const replacementName =
    !isOffered && done ? singleReplacementName(item.pulledCopies, item.pulled) : undefined
  const hasReplacements = Boolean(item.pulledCopies?.some((copy) => copy.replacement))
  const requestedDetail = joinParts([
    item.setCode ? item.setCode.toUpperCase() : "",
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    formatCondition(item.condition),
  ])
  const pulledDetail = item.pulledCopies?.length
    ? replacementName
      ? joinParts([
          translate("decks:pullList.replacesCard", { card: item.name }),
          summarizePulledCopies(item.pulledCopies),
        ])
      : summarizePulledCopies(
          item.pulledCopies,
          hasReplacements
            ? { includeReplacementName: true, replacedCardName: item.name }
            : undefined,
        )
    : ""
  const detail =
    isOffered || done ? pulledDetail || requestedDetail : requestedDetail || pulledDetail
  const secondaryDetail =
    !isOffered && !done && requestedDetail && pulledDetail && pulledDetail !== requestedDetail
      ? pulledDetail
      : ""
  const latestPulledCopy = isOffered || done ? item.pulledCopies?.at(-1) : undefined
  const latestCopyImages = pulledCopyImages(game, latestPulledCopy)
  const thumbSource = latestPulledCopy?.replacement
    ? (latestCopyImages.smallImageUrl ?? latestCopyImages.imageUrl)
    : (latestCopyImages.smallImageUrl ??
      latestCopyImages.imageUrl ??
      item.smallImageUrl ??
      item.imageUrl)
  const displayName = replacementName ?? item.name

  return (
    <View testID={`pull-list-row-${item.id}`} style={[themed($row), done && $rowDone]}>
      {!isOffered ? (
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
      ) : null}
      <Pressable
        testID={`pull-list-info-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardSearch.showCard", { card: displayName })}
        style={themed($info)}
        onPress={onShow}
      >
        <CardImage
          game={game}
          source={thumbSource}
          compact
          style={$thumb}
          accessibilityLabel={displayName}
        />
        <View style={$textBlock}>
          <View style={themed($nameRow)}>
            <Text
              size="sm"
              weight="medium"
              numberOfLines={1}
              style={[$nameText, done ? themed($doneName) : undefined]}
              text={displayName}
            />
            {isOffered ? (
              <View testID={`pull-list-added-badge-${item.id}`} style={themed($addedBadge)}>
                <Text
                  size="xxs"
                  weight="semiBold"
                  style={{ color: theme.colors.tint }}
                  tx="decks:pullList.addedBadge"
                />
              </View>
            ) : null}
          </View>
          {detail ? <Text size="xs" tone="dim" numberOfLines={2} text={detail} /> : null}
          {secondaryDetail ? (
            <Text size="xs" tone="dim" numberOfLines={2} text={secondaryDetail} />
          ) : null}
        </View>
      </Pressable>
      {isOffered ? (
        <TouchableOpacity
          testID={`pull-list-remove-offered-${item.id}`}
          accessibilityRole="button"
          accessibilityLabel={translate("decks:pullList.removeOffered", { card: item.name })}
          hitSlop={6}
          style={$stepButton}
          onPress={onRemoveOffered}
        >
          <Icon icon="x" size={16} color={theme.colors.textDim} />
        </TouchableOpacity>
      ) : item.quantity > 1 ? (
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
const $nameRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $nameText: TextStyle = { flexShrink: 1 }
const $addedBadge: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: 1,
  borderRadius: radius.full,
  borderWidth: 1,
  borderColor: colors.tint,
})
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
