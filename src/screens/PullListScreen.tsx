import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Platform, Pressable, TouchableOpacity, View } from "react-native"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { randomUUID } from "expo-crypto"
import { useConvex, useMutation, useQuery } from "convex/react"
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
  type ScanOfferAction,
  type ScannedPrintingPayload,
  type ScannedPrintingUpdate,
  type ScanReplaceTarget,
} from "@/features/decks/CardScanner"
import {
  flushPendingPullListAcks,
  flushPendingPullListDeckUpdates,
  formatPullListCopiesSummary,
  matchPullListScan,
  pendingPullListDeckUpdateCount,
  pendingPullListToBuyCount,
  readPullListImportLedger,
  resolveCopyCatalogPrinting,
  sharePullListLink,
  unimportedPullListItems,
  usePullListImportRevision,
  type AckImportFn,
  type ApplyDeckUpdatesFn,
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
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../convex/_generated/api"
import { CONDITION_MULTIPLIERS, type CardCondition } from "../../convex/lib/cardPricing"
import { localizedCatalogGame } from "../../convex/lib/catalogManifest"
import { nameSearchKey } from "../../convex/lib/games/cards"
import {
  MAX_PULL_LIST_QUANTITY,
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
  | {
      id: number
      itemId: string
      kind: "recordCopy"
      mode: "match" | "replace" | "add"
      name?: string
      copy: PullListPulledCopy
    }
  | {
      id: number
      itemId: string
      kind: "updateCopy"
      copyId: string
      patch: Omit<PullListPulledCopy, "id">
    }
  | { id: number; itemId: string; kind: "removeCopy"; copyId: string }

type ScannedPullCopy = {
  itemId: string
  copyId: string
  mode: "match" | "replace" | "add"
  name: string
  copy: PullListPulledCopy
}

function rebuildSingletonOfferedItem(
  item: PullListItem,
  soleCopy: PullListPulledCopy,
  quantity: number,
  pulled: number,
): PullListItem {
  const sameCard = !soleCopy.name || nameSearchKey(soleCopy.name) === nameSearchKey(item.name)
  const samePrinting =
    sameCard &&
    (!soleCopy.printingId || soleCopy.printingId === item.printingId) &&
    (!soleCopy.setCode || soleCopy.setCode === item.setCode) &&
    (!soleCopy.collectorNumber || soleCopy.collectorNumber === item.collectorNumber)
  const imageUrl = soleCopy.imageUrl ?? (samePrinting ? item.imageUrl : undefined)
  const smallImageUrl = soleCopy.smallImageUrl ?? (samePrinting ? item.smallImageUrl : undefined)
  return {
    id: item.id,
    name: soleCopy.name ?? item.name,
    quantity,
    pulled,
    offered: true,
    ...(soleCopy.cardId ? { cardId: soleCopy.cardId } : {}),
    ...(soleCopy.printingId ? { printingId: soleCopy.printingId } : {}),
    ...(soleCopy.setCode ? { setCode: soleCopy.setCode } : {}),
    ...(soleCopy.collectorNumber ? { collectorNumber: soleCopy.collectorNumber } : {}),
    ...(soleCopy.condition ? { condition: soleCopy.condition } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(smallImageUrl ? { smallImageUrl } : {}),
    pulledCopies: [soleCopy],
  }
}

function trimItemCopies(
  item: PullListItem,
  nextPulled: number,
  nextQuantity: number,
): PullListItem {
  const { pulledCopies, copySummary, ...rest } = item
  const trimmed =
    pulledCopies && pulledCopies.length > nextPulled
      ? pulledCopies.slice(0, nextPulled)
      : pulledCopies
  if (item.offered && trimmed?.length === 1) {
    return rebuildSingletonOfferedItem(item, trimmed[0], nextQuantity, nextPulled)
  }
  return {
    ...rest,
    quantity: nextQuantity,
    pulled: nextPulled,
    ...(trimmed && trimmed.length > 0 ? { pulledCopies: trimmed } : {}),
    ...(nextPulled > 0 && copySummary ? { copySummary } : {}),
  }
}

function applyPendingOps(
  items: readonly PullListItem[],
  ops: readonly PendingPullOp[],
): PullListItem[] {
  if (ops.length === 0) return items.slice()
  const next = items.map((item) => ({
    ...item,
    ...(item.pulledCopies ? { pulledCopies: item.pulledCopies.slice() } : {}),
  }))
  for (const op of ops) {
    const index = next.findIndex((item) => item.id === op.itemId)
    if (op.kind === "set" || op.kind === "delta") {
      if (index === -1) continue
      const item = next[index]
      const pulled =
        op.kind === "set"
          ? Math.max(0, Math.min(item.quantity, op.value))
          : Math.max(0, Math.min(item.quantity, item.pulled + op.delta))
      if (item.offered && pulled === 0) {
        next.splice(index, 1)
      } else {
        const quantity = item.offered && pulled < item.quantity ? pulled : item.quantity
        next[index] = trimItemCopies(item, pulled, quantity)
      }
      continue
    }
    if (op.kind === "recordCopy") {
      if (op.mode === "add") {
        if (index !== -1) {
          const existing = next[index]
          if (!existing.offered) continue
          if (existing.pulledCopies?.some((entry) => entry.id === op.copy.id)) continue
          if (existing.quantity >= MAX_PULL_LIST_QUANTITY) continue
          const copies = [...(existing.pulledCopies ?? []), op.copy]
          const quantity = Math.min(MAX_PULL_LIST_QUANTITY, existing.quantity + 1)
          const pulled = Math.min(quantity, Math.max(existing.pulled + 1, copies.length))
          next[index] = { ...existing, quantity, pulled, pulledCopies: copies }
        } else {
          const name = op.name ?? op.copy.name
          if (!name) continue
          next.push({
            id: op.itemId,
            name,
            quantity: 1,
            pulled: 1,
            offered: true,
            ...(op.copy.cardId ? { cardId: op.copy.cardId } : {}),
            ...(op.copy.printingId ? { printingId: op.copy.printingId } : {}),
            ...(op.copy.setCode ? { setCode: op.copy.setCode } : {}),
            ...(op.copy.collectorNumber ? { collectorNumber: op.copy.collectorNumber } : {}),
            ...(op.copy.condition ? { condition: op.copy.condition } : {}),
            ...(op.copy.imageUrl ? { imageUrl: op.copy.imageUrl } : {}),
            ...(op.copy.smallImageUrl ? { smallImageUrl: op.copy.smallImageUrl } : {}),
            pulledCopies: [op.copy],
          })
        }
        continue
      }
      if (index === -1) continue
      const item = next[index]
      if (item.pulledCopies?.some((entry) => entry.id === op.copy.id)) continue
      if (item.pulled >= item.quantity) continue
      const copy: PullListPulledCopy =
        op.mode === "replace" ? { ...op.copy, replacement: true } : op.copy
      const copies = [...(item.pulledCopies ?? []), copy]
      const pulled = Math.min(item.quantity, Math.max(item.pulled + 1, copies.length))
      next[index] = { ...item, pulled, pulledCopies: copies }
      continue
    }
    if (op.kind === "updateCopy") {
      if (index === -1) continue
      const item = next[index]
      const copies = item.pulledCopies
      if (!copies) continue
      const copyIndex = copies.findIndex((entry) => entry.id === op.copyId)
      if (copyIndex === -1) continue
      const mergedCopy: PullListPulledCopy = { ...copies[copyIndex], ...op.patch, id: op.copyId }
      const updatedCopy: PullListPulledCopy =
        op.patch.replacement === false ? { ...mergedCopy, replacement: undefined } : mergedCopy
      const nextCopies = copies.slice()
      nextCopies[copyIndex] = updatedCopy
      if (item.offered && nextCopies.length === 1) {
        next[index] = rebuildSingletonOfferedItem(item, updatedCopy, item.quantity, item.pulled)
      } else {
        next[index] = { ...item, pulledCopies: nextCopies }
      }
      continue
    }
    if (op.kind === "removeCopy") {
      if (index === -1) continue
      const item = next[index]
      const copies = item.pulledCopies
      const copyIndex = copies ? copies.findIndex((entry) => entry.id === op.copyId) : -1
      const nextCopies = copies ? copies.slice() : undefined
      if (nextCopies && copyIndex !== -1) nextCopies.splice(copyIndex, 1)
      const pulled = Math.max(0, item.pulled - 1)
      if (item.offered) {
        const quantity = Math.max(0, item.quantity - 1)
        if (quantity === 0 || pulled === 0) {
          next.splice(index, 1)
        } else if (nextCopies?.length === 1) {
          next[index] = rebuildSingletonOfferedItem(
            item,
            nextCopies[0],
            quantity,
            Math.min(pulled, quantity),
          )
        } else {
          const { pulledCopies: _, copySummary, ...rest } = item
          next[index] = {
            ...rest,
            quantity,
            pulled: Math.min(pulled, quantity),
            ...(nextCopies && nextCopies.length > 0 ? { pulledCopies: nextCopies } : {}),
            ...(pulled > 0 && copySummary ? { copySummary } : {}),
          }
        }
      } else {
        const { pulledCopies: _, copySummary, ...rest } = item
        next[index] = {
          ...rest,
          pulled,
          ...(nextCopies && nextCopies.length > 0 ? { pulledCopies: nextCopies } : {}),
          ...(pulled > 0 && copySummary ? { copySummary } : {}),
        }
      }
    }
  }
  return next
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
  const convex = useConvex()
  const setPulled = useMutation(api.pullLists.setPulled)
  const adjustItemPulled = useMutation(api.pullLists.adjustItemPulled)
  const recordPulledCopy = useMutation(api.pullLists.recordPulledCopy)
  const updatePulledCopy = useMutation(api.pullLists.updatePulledCopy)
  const removePulledCopy = useMutation(api.pullLists.removePulledCopy)
  const applyDeckListUpdates = useMutation(api.pullLists.applyDeckListUpdates)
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
  const copyQueueRef = useRef(new Map<string, Promise<unknown>>())
  const scanSessionRef = useRef(0)
  const scanCopiesRef = useRef(new Map<number, ScannedPullCopy>())
  const removedScanCopiesRef = useRef(new Map<number, ScannedPullCopy>())
  const serverItemsRef = useRef(pullList.items)
  serverItemsRef.current = pullList.items
  const [error, setError] = useState<string>()
  const [notice, setNotice] = useState<string>()
  const [menuOpen, setMenuOpen] = useState(false)
  const [revokeOpen, setRevokeOpen] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [confirmCopiesState, setConfirmCopiesState] = useState<{
    token: string
    updatedAt: number
    byItem: Map<string, PullListPulledCopy[]>
  }>()
  const [scanning, setScanning] = useState(false)
  const [focusedId, setFocusedId] = useState<string>()
  const focus = useSheetPresence(focusedId)
  const focusedCopies = useQuery(
    api.pullLists.itemCopies,
    focus.shown ? { token: pullList.token, itemId: focus.shown } : "skip",
  )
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
    if (serverImportState !== undefined) {
      return serverImportState.unimportedCount ?? 0
    }
    return unimportedPullListItems(pullList.token, pullList.items).reduce(
      (sum, entry) => sum + entry.quantity,
      0,
    )
  }, [ledgerRevision, pullList.isOwner, pullList.items, pullList.token, serverImportState])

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

  const pendingDeckUpdateCount = useMemo(() => {
    void ledgerRevision
    if (!pullList.isOwner) return 0
    return pendingPullListDeckUpdateCount(pullList.token)
  }, [ledgerRevision, pullList.isOwner, pullList.token])

  const requestedItems = effectiveItems.filter((item) => !item.offered)
  const offeredItems = effectiveItems.filter((item) => item.offered)
  const totalNeeded = requestedItems.reduce((sum, item) => sum + item.quantity, 0)
  const totalPulled = requestedItems.reduce((sum, item) => sum + item.pulled, 0)
  const totalOffered = offeredItems.reduce((sum, item) => sum + item.pulled, 0)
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
        ) ||
        item.copySummary?.some(
          (summary) =>
            (summary.name && nameSearchKey(summary.name).includes(filterKey)) ||
            (summary.setCode && nameSearchKey(summary.setCode).includes(filterKey)) ||
            (summary.collectorNumber && nameSearchKey(summary.collectorNumber).includes(filterKey)),
        )
      ) {
        return true
      }
      return false
    })
  }, [effectiveItems, filterKey])

  const rows = useMemo<PullListRowData[]>(() => {
    const remaining = filteredItems.filter((item) => !item.offered && item.pulled < item.quantity)
    const added = filteredItems.filter((item) => item.offered && item.pulled > 0)
    const pulled = filteredItems.filter((item) => !item.offered && item.pulled >= item.quantity)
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
    if (added.length > 0) {
      result.push({
        kind: "header",
        id: "section-added",
        label: translate("decks:pullList.addedSection"),
        count: added.reduce((sum, item) => sum + item.pulled, 0),
      })
      for (const item of added) result.push({ kind: "item", id: item.id, item, done: false })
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

  const focusedItem = effectiveItems.find((item) => item.id === focus.shown)
  useEffect(() => {
    if (focus.shown && !focusedItem) {
      setFocusedId(undefined)
      focus.reset()
    }
  }, [focus, focus.shown, focusedItem])

  const handleClaimImport = useCallback<ClaimImportFn>(
    (args) => claimImport({ token: pullList.token, supportsCopyGrants: true, ...args }),
    [claimImport, pullList.token],
  )
  const handleAckImport = useCallback<AckImportFn>(
    (args) => ackImport({ token: pullList.token, ...args }),
    [ackImport, pullList.token],
  )
  const handleApplyDeckUpdates = useCallback<ApplyDeckUpdatesFn>(
    (args) =>
      applyDeckListUpdates({
        token: pullList.token,
        ...(args.operationId ? { operationId: args.operationId } : {}),
        changes: args.changes,
      }),
    [applyDeckListUpdates, pullList.token],
  )

  useEffect(() => {
    if (!pullList.isOwner) return
    let cancelled = false
    void flushPendingPullListAcks(pullList.token, handleAckImport)
    if (pullList.sourceDeckKey) {
      void flushPendingPullListDeckUpdates(
        pullList.token,
        handleApplyDeckUpdates,
        handleAckImport,
      ).then((result) => {
        if (cancelled) return
        if (result.failed) {
          setError(translate("decks:pullList.deckUpdateFailed"))
        } else if (result.updatedCount > 0) {
          setError(undefined)
          setNotice(translate("decks:pullList.deckUpdated"))
        }
        void flushPendingPullListAcks(pullList.token, handleAckImport)
      })
    }
    return () => {
      cancelled = true
    }
  }, [
    handleAckImport,
    handleApplyDeckUpdates,
    pullList.isOwner,
    pullList.sourceDeckKey,
    pullList.token,
  ])

  const confirmPresence = useSheetPresence(confirmOpen ? "open" : undefined)
  const hasPulledItems = confirmedTotalPulled > 0

  useEffect(() => {
    if (!confirmPresence.shown || !hasPulledItems) return
    if (
      confirmCopiesState?.token === pullList.token &&
      confirmCopiesState.updatedAt === pullList.updatedAt
    ) {
      return
    }
    let cancelled = false
    void (async () => {
      try {
        const byItem = new Map<string, PullListPulledCopy[]>()
        const seen = new Set<string>()
        let cursor: string | null = null
        while (true) {
          const page: FunctionReturnType<typeof api.pullLists.listPulledCopies> =
            await convex.query(api.pullLists.listPulledCopies, {
              token: pullList.token,
              paginationOpts: { numItems: 150, cursor },
            })
          if (cancelled) return
          for (const entry of page.page) {
            const key = `${entry.itemId}\u0000${entry.copy.id}`
            if (seen.has(key)) continue
            seen.add(key)
            const list = byItem.get(entry.itemId)
            if (list) list.push(entry.copy)
            else byItem.set(entry.itemId, [entry.copy])
          }
          if (page.isDone || !page.continueCursor) break
          cursor = page.continueCursor
        }
        if (cancelled) return
        setConfirmCopiesState({
          token: pullList.token,
          updatedAt: pullList.updatedAt,
          byItem,
        })
      } catch (cause: unknown) {
        if (cancelled) return
        setError(convexErrorMessage(cause, translate("decks:pullList.updateFailed")))
        setConfirmOpen(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [
    confirmCopiesState?.token,
    confirmCopiesState?.updatedAt,
    confirmPresence.shown,
    convex,
    hasPulledItems,
    pullList.token,
    pullList.updatedAt,
  ])

  const confirmCopiesReady =
    !hasPulledItems ||
    (confirmCopiesState?.token === pullList.token &&
      confirmCopiesState.updatedAt === pullList.updatedAt)

  const confirmItems = useMemo(() => {
    if (
      !confirmCopiesState ||
      confirmCopiesState.token !== pullList.token ||
      confirmCopiesState.updatedAt !== pullList.updatedAt
    ) {
      return pullList.items
    }
    return pullList.items.map((item) => {
      const copies = confirmCopiesState.byItem.get(item.id)
      return copies?.length ? { ...item, pulledCopies: copies } : item
    })
  }, [confirmCopiesState, pullList.items, pullList.token, pullList.updatedAt])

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

  function enqueueCopyOp<T>(
    copyId: string,
    op: PendingPullOp,
    run: () => Promise<T>,
    onError: (message: string) => T,
  ): Promise<T> {
    setError(undefined)
    pendingOpsRef.current = [...pendingOpsRef.current, op]
    setPendingOps(pendingOpsRef.current)
    const previous = copyQueueRef.current.get(copyId) ?? Promise.resolve()
    const next: Promise<T> = previous
      .catch(() => undefined)
      .then(() => run())
      .catch((cause: unknown) => {
        const message = convexErrorMessage(cause, translate("decks:pullList.updateFailed"))
        setError(message)
        return onError(message)
      })
      .finally(() => {
        settlePendingOp(op.id)
        if (copyQueueRef.current.get(copyId) === next) {
          copyQueueRef.current.delete(copyId)
        }
      })
    copyQueueRef.current.set(copyId, next)
    return next
  }

  function buildPulledCopy(
    copyId: string,
    scan: ScannedPrintingPayload,
    replacement: boolean,
  ): PullListPulledCopy {
    const printing = resolveCopyCatalogPrinting(pullList.game, scan.name, scan)
    const printingId = printing?.printingId ?? scan.printingId
    const cardId = printing?.cardId ?? scan.cardId
    const setCode = printing?.setCode ?? scan.setCode
    const collectorNumber = printing?.collectorNumber ?? scan.collectorNumber
    const imageUrl = printing?.imageUrl ?? scan.imageUrl
    const smallImageUrl = printing?.smallImageUrl ?? scan.imageUrl
    return {
      id: copyId,
      name: scan.name,
      ...(cardId ? { cardId } : {}),
      ...(printingId ? { printingId } : {}),
      ...(setCode ? { setCode } : {}),
      ...(collectorNumber ? { collectorNumber } : {}),
      ...(scan.finish ? { finish: scan.finish } : {}),
      ...(scan.condition ? { condition: scan.condition } : {}),
      ...(scan.language ? { language: scan.language } : {}),
      ...(imageUrl ? { imageUrl } : {}),
      ...(smallImageUrl ? { smallImageUrl } : {}),
      ...(replacement ? { replacement: true } : {}),
    }
  }

  function toReplaceTarget(item: PullListItem): ScanReplaceTarget {
    return {
      id: item.id,
      name: item.name,
      detail: joinParts([
        formatRatio(item.pulled, item.quantity),
        item.setCode ? item.setCode.toUpperCase() : "",
        item.collectorNumber ? `#${item.collectorNumber}` : "",
      ]),
      imageUrl: item.smallImageUrl ?? item.imageUrl,
    }
  }

  function dispatchRecordCopy(args: {
    itemId: string
    mode: "match" | "replace" | "add"
    name?: string
    cardName?: string
    scanId?: number
    copy: PullListPulledCopy
  }): Promise<{ rejected?: string } | void> {
    const opId = nextOpId.current++
    const session = scanSessionRef.current
    return enqueueCopyOp<{ rejected?: string } | void>(
      args.copy.id,
      {
        id: opId,
        itemId: args.itemId,
        kind: "recordCopy",
        mode: args.mode,
        name: args.name,
        copy: args.copy,
      },
      async () => {
        const result = await recordPulledCopy({
          token: pullList.token,
          mode: args.mode,
          itemId: args.itemId,
          ...(args.name ? { name: args.name } : {}),
          copy: args.copy,
        })
        if (result.status === "full") {
          if (args.scanId !== undefined && scanSessionRef.current === session) {
            const current = scanCopiesRef.current.get(args.scanId)
            if (current?.copyId === args.copy.id) scanCopiesRef.current.delete(args.scanId)
          }
          const message = translate("decks:pullList.scanAlreadyPulled", {
            card: args.cardName ?? args.name ?? args.copy.name ?? "",
          })
          setError(message)
          return { rejected: message }
        }
        return undefined
      },
      (message) => {
        if (args.scanId !== undefined && scanSessionRef.current === session) {
          const current = scanCopiesRef.current.get(args.scanId)
          if (current?.copyId === args.copy.id) scanCopiesRef.current.delete(args.scanId)
        }
        return { rejected: message }
      },
    )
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
        ...(match.suggestedReplaceItem
          ? { suggestedReplace: toReplaceTarget(match.suggestedReplaceItem) }
          : {}),
      }
    }
    if (match.kind === "already") {
      return {
        kind: "already",
        message: translate("decks:pullList.scanAlreadyPulled", { card: match.item.name }),
      }
    }
    const copyId = randomUUID()
    const copy = buildPulledCopy(copyId, scan, false)
    const nextPulled = Math.min(match.item.quantity, match.item.pulled + 1)
    if (!scan.detached) {
      scanCopiesRef.current.set(scan.id, {
        itemId: match.item.id,
        copyId,
        mode: "match",
        name: scan.name,
        copy,
      })
    }
    const settled = dispatchRecordCopy({
      itemId: match.item.id,
      mode: "match",
      cardName: match.item.name,
      ...(scan.detached ? {} : { scanId: scan.id }),
      copy,
    })
    return {
      kind: "matched",
      message: translate("decks:pullList.scanMatched", {
        card: match.item.name,
        ratio: formatRatio(nextPulled, match.item.quantity),
      }),
      settled,
    }
  }

  function handleOfferScan(
    action: ScanOfferAction,
    scan: ScannedPrintingPayload,
  ): ScanMatchFeedback {
    const currentItems = applyPendingOps(serverItemsRef.current, pendingOpsRef.current)
    const copyId = randomUUID()
    if (action.kind === "add") {
      const scanKey = nameSearchKey(scan.name)
      const existingOffered = currentItems.find(
        (item) =>
          item.offered &&
          nameSearchKey(item.name) === scanKey &&
          item.quantity < MAX_PULL_LIST_QUANTITY,
      )
      const itemId = existingOffered?.id ?? `offer-${randomUUID().slice(0, 12)}`
      const copy = buildPulledCopy(copyId, scan, false)
      scanCopiesRef.current.set(scan.id, {
        itemId,
        copyId,
        mode: "add",
        name: scan.name,
        copy,
      })
      const settled = dispatchRecordCopy({
        itemId,
        mode: "add",
        name: scan.name,
        cardName: scan.name,
        scanId: scan.id,
        copy,
      })
      return {
        kind: "matched",
        message: translate("decks:pullList.scanAdded", { card: scan.name }),
        badge: translate("decks:pullList.addedBadge"),
        settled,
      }
    }

    const target = currentItems.find((item) => item.id === action.targetId && !item.offered)
    if (!target || target.pulled >= target.quantity) {
      return {
        kind: "already",
        message: translate("decks:pullList.scanAlreadyPulled", {
          card: target?.name ?? scan.name,
        }),
      }
    }
    const copy = buildPulledCopy(copyId, scan, true)
    const nextPulled = Math.min(target.quantity, target.pulled + 1)
    scanCopiesRef.current.set(scan.id, {
      itemId: target.id,
      copyId,
      mode: "replace",
      name: scan.name,
      copy,
    })
    const settled = dispatchRecordCopy({
      itemId: target.id,
      mode: "replace",
      cardName: target.name,
      scanId: scan.id,
      copy,
    })
    return {
      kind: "matched",
      message: translate("decks:pullList.scanReplaced", {
        card: scan.name,
        replaced: target.name,
        ratio: formatRatio(nextPulled, target.quantity),
      }),
      badge: translate("decks:pullList.replacesCard", { card: target.name }),
      settled,
    }
  }

  const handleReplaceTargets = useCallback(
    (cardName: string): ScanReplaceTarget[] => {
      const key = nameSearchKey(cardName)
      const open = effectiveItems.filter((item) => !item.offered && item.pulled < item.quantity)
      open.sort((a, b) => {
        const aSame = nameSearchKey(a.name) === key
        const bSame = nameSearchKey(b.name) === key
        if (aSame !== bSame) return aSame ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      return open.map(toReplaceTarget)
    },
    [effectiveItems],
  )

  function handleUpdateScanPrinting(
    scanId: number,
    update: ScannedPrintingUpdate,
  ): Promise<boolean> | boolean {
    const initialTracked = scanCopiesRef.current.get(scanId)
    if (!initialTracked) return false

    const buildCopyUpdate = (tracked: typeof initialTracked) => {
      const currentItem = applyPendingOps(serverItemsRef.current, pendingOpsRef.current).find(
        (item) => item.id === tracked.itemId,
      )
      const nameChanged =
        nameSearchKey(update.name) !== nameSearchKey(tracked.copy.name ?? currentItem?.name ?? "")
      const hasConfirmedPrinting = Boolean(update.printingId)
      const catalogGame = localizedCatalogGame(
        pullList.game,
        update.language ?? tracked.copy.language,
      )
      const printing = update.printingId
        ? (catalogDb.getPrinting(catalogGame, update.printingId) ??
          (catalogGame !== pullList.game
            ? catalogDb.getPrinting(pullList.game, update.printingId)
            : undefined))
        : undefined
      const clearIdentity = nameChanged || hasConfirmedPrinting
      const cardId = hasConfirmedPrinting
        ? (printing?.cardId ?? (nameChanged ? undefined : tracked.copy.cardId))
        : undefined
      const setCode = hasConfirmedPrinting ? (printing?.setCode ?? update.setCode) : undefined
      const collectorNumber = hasConfirmedPrinting
        ? (printing?.collectorNumber ?? update.collectorNumber)
        : undefined
      const imageUrl = hasConfirmedPrinting ? (printing?.imageUrl ?? update.imageUrl) : undefined
      const smallImageUrl = hasConfirmedPrinting
        ? (printing?.smallImageUrl ?? update.smallImageUrl ?? update.imageUrl)
        : undefined
      const violatesRequestedPrinting = Boolean(
        (hasConfirmedPrinting || nameChanged) &&
        tracked.mode === "match" &&
        currentItem &&
        (nameSearchKey(update.name) !== nameSearchKey(currentItem.name) ||
          (currentItem.printingId &&
            update.printingId &&
            currentItem.printingId !== update.printingId) ||
          (currentItem.setCode &&
            setCode &&
            currentItem.setCode.toLowerCase() !== setCode.toLowerCase()) ||
          (currentItem.collectorNumber &&
            collectorNumber &&
            currentItem.collectorNumber.toLowerCase() !== collectorNumber.toLowerCase())),
      )
      const isReplacement =
        tracked.mode === "replace" ||
        violatesRequestedPrinting ||
        (!clearIdentity && Boolean(tracked.copy.replacement))
      const patch: Omit<PullListPulledCopy, "id"> = {
        ...(clearIdentity ? { name: update.name } : {}),
        ...(cardId ? { cardId } : {}),
        ...(hasConfirmedPrinting && update.printingId ? { printingId: update.printingId } : {}),
        ...(setCode ? { setCode } : {}),
        ...(collectorNumber ? { collectorNumber } : {}),
        ...(update.finish ? { finish: update.finish } : {}),
        ...(update.condition ? { condition: update.condition } : {}),
        ...(update.language ? { language: update.language } : {}),
        ...(imageUrl ? { imageUrl } : {}),
        ...(smallImageUrl ? { smallImageUrl } : {}),
        ...(tracked.mode !== "add" && clearIdentity ? { replacement: isReplacement } : {}),
      }
      const optimisticPatch: Omit<PullListPulledCopy, "id"> = clearIdentity
        ? {
            ...patch,
            cardId,
            printingId: hasConfirmedPrinting ? update.printingId : undefined,
            setCode,
            collectorNumber,
            imageUrl,
            smallImageUrl,
          }
        : patch
      const nextCopy: PullListPulledCopy = {
        ...(clearIdentity
          ? {
              id: tracked.copyId,
              finish: tracked.copy.finish,
              condition: tracked.copy.condition,
              language: tracked.copy.language,
            }
          : tracked.copy),
        ...patch,
        id: tracked.copyId,
        ...(isReplacement ? { replacement: true } : { replacement: undefined }),
      }
      return { patch, optimisticPatch, nextCopy }
    }

    const { optimisticPatch } = buildCopyUpdate(initialTracked)
    const opId = nextOpId.current++
    const session = scanSessionRef.current
    return enqueueCopyOp<boolean>(
      initialTracked.copyId,
      {
        id: opId,
        itemId: initialTracked.itemId,
        kind: "updateCopy",
        copyId: initialTracked.copyId,
        patch: optimisticPatch,
      },
      async () => {
        const latest =
          scanSessionRef.current === session ? scanCopiesRef.current.get(scanId) : undefined
        const tracked = latest?.copyId === initialTracked.copyId ? latest : initialTracked
        const { patch, nextCopy } = buildCopyUpdate(tracked)
        const result = await updatePulledCopy({
          token: pullList.token,
          itemId: tracked.itemId,
          copyId: tracked.copyId,
          patch,
        })
        if (!result.updated) {
          setError(translate("decks:pullList.updateFailed"))
          return false
        }
        if (
          scanSessionRef.current === session &&
          scanCopiesRef.current.get(scanId)?.copyId === tracked.copyId
        ) {
          scanCopiesRef.current.set(scanId, { ...tracked, name: update.name, copy: nextCopy })
        }
        return true
      },
      () => false,
    )
  }

  function handleRemoveScan(
    _name: string,
    scanId?: number,
  ): Promise<{ error: string } | void> | void {
    if (scanId === undefined) return undefined
    const tracked = scanCopiesRef.current.get(scanId)
    if (!tracked) return undefined
    const opId = nextOpId.current++
    const session = scanSessionRef.current
    return enqueueCopyOp<{ error: string } | void>(
      tracked.copyId,
      { id: opId, itemId: tracked.itemId, kind: "removeCopy", copyId: tracked.copyId },
      async () => {
        const latest =
          scanSessionRef.current === session ? scanCopiesRef.current.get(scanId) : undefined
        const snapshot = latest?.copyId === tracked.copyId ? latest : tracked
        await removePulledCopy({
          token: pullList.token,
          itemId: snapshot.itemId,
          copyId: snapshot.copyId,
        })
        if (scanSessionRef.current === session) {
          if (scanCopiesRef.current.get(scanId)?.copyId === snapshot.copyId) {
            scanCopiesRef.current.delete(scanId)
          }
          removedScanCopiesRef.current.set(scanId, snapshot)
        }
        return undefined
      },
      (message) => ({ error: message }),
    )
  }

  function handleRestoreScan(scanId: number): Promise<boolean> | boolean {
    const tracked = removedScanCopiesRef.current.get(scanId)
    if (!tracked) return false
    const session = scanSessionRef.current
    return dispatchRecordCopy({
      itemId: tracked.itemId,
      mode: tracked.mode,
      ...(tracked.mode === "add" ? { name: tracked.name } : {}),
      cardName: tracked.name,
      scanId,
      copy: tracked.copy,
    }).then((result) => {
      if (result?.rejected) return false
      if (scanSessionRef.current === session) {
        if (removedScanCopiesRef.current.get(scanId)?.copyId === tracked.copyId) {
          removedScanCopiesRef.current.delete(scanId)
        }
        scanCopiesRef.current.set(scanId, tracked)
      }
      return true
    })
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
    totalOffered > 0 ? translate("decks:pullList.addedCount", { count: totalOffered }) : "",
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
              (unimportedCount === 0 &&
                !hasPendingClaim &&
                pendingToBuyCount === 0 &&
                pendingDeckUpdateCount === 0)
            }
            text={
              hasPendingClaim
                ? translate("decks:pullList.retryImport")
                : unimportedCount > 0
                  ? translate("decks:pullList.addFound", { count: unimportedCount })
                  : pendingToBuyCount > 0
                    ? translate("decks:pullList.retryToBuySync")
                    : pendingDeckUpdateCount > 0
                      ? translate("decks:pullList.updateDeckList")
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
          items={confirmItems}
          serverImported={serverImportState?.imported}
          importStateReady={importStateReady && confirmCopiesReady}
          hasPendingUpdates={hasPendingUpdates}
          claimImport={pullList.isOwner ? handleClaimImport : undefined}
          ackImport={pullList.isOwner ? handleAckImport : undefined}
          applyDeckUpdates={
            pullList.isOwner && pullList.sourceDeckKey ? handleApplyDeckUpdates : undefined
          }
          onAdded={({ importedCount, deckUpdatedCount, deckUpdateFailed }) => {
            if (deckUpdateFailed) {
              setError(translate("decks:pullList.deckUpdateFailed"))
              if (importedCount > 0) {
                setNotice(translate("decks:pullList.addedToCollection", { count: importedCount }))
              }
            } else {
              setError(undefined)
              if (deckUpdatedCount > 0 && importedCount > 0) {
                setNotice(translate("decks:pullList.addedAndUpdatedDeck", { count: importedCount }))
              } else if (deckUpdatedCount > 0) {
                setNotice(translate("decks:pullList.deckUpdated"))
              } else if (importedCount > 0) {
                setNotice(translate("decks:pullList.addedToCollection", { count: importedCount }))
              }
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
          card={(() => {
            const resolvedCopies = focusedCopies ?? focusedItem.pulledCopies
            const canUsePulledCopy =
              focusedItem.offered || focusedItem.pulled >= focusedItem.quantity
            const singleCopy =
              canUsePulledCopy && resolvedCopies?.length === 1 ? resolvedCopies[0] : undefined
            const isDifferentCardReplacement = Boolean(
              singleCopy?.name &&
              nameSearchKey(singleCopy.name) !== nameSearchKey(focusedItem.name),
            )
            if (isDifferentCardReplacement && singleCopy) {
              return {
                name: singleCopy.name!,
                quantity: focusedItem.quantity,
                boardLabel: translate("decks:pullList.title"),
                game: pullList.game,
                cardId: singleCopy.cardId ?? singleCopy.printingId,
                printingId: singleCopy.printingId,
                setCode: singleCopy.setCode,
                collectorNumber: singleCopy.collectorNumber,
                imageUrl: singleCopy.imageUrl,
                smallImageUrl: singleCopy.smallImageUrl,
              }
            }
            const singleCopyHasDifferentPrinting = Boolean(
              singleCopy &&
              ((singleCopy.cardId &&
                focusedItem.cardId &&
                singleCopy.cardId !== focusedItem.cardId) ||
                (singleCopy.printingId && singleCopy.printingId !== focusedItem.printingId) ||
                (singleCopy.setCode &&
                  singleCopy.setCode.toLowerCase() !== focusedItem.setCode?.toLowerCase()) ||
                (singleCopy.collectorNumber &&
                  singleCopy.collectorNumber.toLowerCase() !==
                    focusedItem.collectorNumber?.toLowerCase())),
            )
            const resolvedSingle = singleCopy
              ? resolveCopyCatalogPrinting(
                  pullList.game,
                  singleCopy.name ?? focusedItem.name,
                  singleCopy,
                )
              : undefined
            return {
              name: focusedItem.name,
              quantity: focusedItem.quantity,
              boardLabel: translate("decks:pullList.title"),
              game: pullList.game,
              cardId:
                resolvedSingle?.cardId ??
                singleCopy?.cardId ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.cardId) ??
                resolvedSingle?.printingId ??
                singleCopy?.printingId ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.printingId),
              printingId:
                resolvedSingle?.printingId ??
                singleCopy?.printingId ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.printingId),
              setCode:
                resolvedSingle?.setCode ??
                singleCopy?.setCode ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.setCode),
              collectorNumber:
                resolvedSingle?.collectorNumber ??
                singleCopy?.collectorNumber ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.collectorNumber),
              imageUrl:
                singleCopy?.imageUrl ??
                resolvedSingle?.imageUrl ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.imageUrl),
              smallImageUrl:
                singleCopy?.smallImageUrl ??
                resolvedSingle?.smallImageUrl ??
                (singleCopyHasDifferentPrinting ? undefined : focusedItem.smallImageUrl),
            }
          })()}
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
          onOfferScan={handleOfferScan}
          replaceTargets={handleReplaceTargets}
          onUpdatePrinting={handleUpdateScanPrinting}
          removeCard={handleRemoveScan}
          restoreCard={handleRestoreScan}
          editsLanguage
          onClose={() => {
            scanSessionRef.current += 1
            scanCopiesRef.current.clear()
            removedScanCopiesRef.current.clear()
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
  const checked = item.pulled >= item.quantity
  const pulledSummary = formatPullListCopiesSummary(item)
  const requestedDetail = joinParts([
    item.setCode ? item.setCode.toUpperCase() : "",
    item.collectorNumber ? `#${item.collectorNumber}` : "",
    formatCondition(item.condition),
  ])
  const detail = item.offered
    ? joinParts([translate("decks:pullList.addedBadge"), pulledSummary || requestedDetail])
    : pulledSummary || requestedDetail
  const canUsePulledThumb = item.offered || checked
  const singleCopy =
    canUsePulledThumb && item.pulledCopies?.length === 1 ? item.pulledCopies[0] : undefined
  const singleSummary =
    canUsePulledThumb &&
    !singleCopy &&
    item.copySummary?.length === 1 &&
    item.copySummary[0].count === 1
      ? item.copySummary[0]
      : undefined
  const activeSingle = singleCopy ?? singleSummary
  const singleHasDifferentIdentity = Boolean(
    activeSingle &&
    ((activeSingle.name && nameSearchKey(activeSingle.name) !== nameSearchKey(item.name)) ||
      (singleCopy?.cardId && item.cardId && singleCopy.cardId !== item.cardId) ||
      (singleCopy?.printingId && singleCopy.printingId !== item.printingId) ||
      (activeSingle.setCode &&
        activeSingle.setCode.toLowerCase() !== item.setCode?.toLowerCase()) ||
      (activeSingle.collectorNumber &&
        activeSingle.collectorNumber.toLowerCase() !== item.collectorNumber?.toLowerCase())),
  )
  const singlePrinting = singleCopy
    ? resolveCopyCatalogPrinting(game, singleCopy.name ?? item.name, singleCopy)
    : singleSummary
      ? resolveCopyCatalogPrinting(game, singleSummary.name ?? item.name, {
          setCode: singleSummary.setCode,
          collectorNumber: singleSummary.collectorNumber,
        })
      : undefined
  const thumbSource =
    singleCopy?.smallImageUrl ??
    singleCopy?.imageUrl ??
    singlePrinting?.smallImageUrl ??
    singlePrinting?.imageUrl ??
    (singleHasDifferentIdentity ? undefined : (item.smallImageUrl ?? item.imageUrl))

  return (
    <View testID={`pull-list-row-${item.id}`} style={[themed($row), done && $rowDone]}>
      <Pressable
        testID={`pull-list-check-${item.id}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel={translate(
          checked ? "decks:pullList.unmarkPulled" : "decks:pullList.markPulled",
          { card: item.name },
        )}
        hitSlop={6}
        style={[themed($checkbox), checked && themed($checkboxDone)]}
        onPress={() => onSetPulled(checked ? 0 : item.quantity)}
      >
        {checked ? (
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
          {detail ? <Text size="xs" tone="dim" numberOfLines={2} text={detail} /> : null}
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
