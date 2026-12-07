import { useCallback, useRef, useState } from "react"
import { Platform } from "react-native"
import { useConvexConnectionState, useQuery } from "convex/react"

import type { CloudAccess } from "@/features/auth/CloudScreen"
import { translate } from "@/i18n/translate"
import { convexErrorMessage } from "@/utils/convexError"

import { DeckLimitDialog } from "./DeckLimit"
import { LocalDeckAccountDialog } from "./LocalDeckAccountDialog"
import {
  localDeckSyncErrorMessage,
  useLocalDeckSync,
  type LocalDeckSyncResult,
} from "./localDeckSync"
import { api } from "../../../convex/_generated/api"
import type { Id } from "../../../convex/_generated/dataModel"

type SyncDialog =
  | {
      kind: "otherAccount"
      result: Extract<LocalDeckSyncResult, { status: "other_account" }>
      leavingTo?: "makingRoom"
    }
  | { kind: "makingRoom"; leavingTo?: "retry" }

// why: render `dialogs` outside the sheet that starts the sync, or closing the sheet drops them mid-sync.
export function useLocalDeckSyncAction({
  access,
  localId,
  onSynced,
  onSyncingChange,
}: {
  access?: CloudAccess
  localId?: string
  onSynced?: (deckId: Id<"decks">) => void
  onSyncingChange?: (syncing: boolean) => void
}) {
  const { sync } = useLocalDeckSync(access?.ownerId)
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const capacity = useQuery(api.decks.capacity, access?.ready && localId ? {} : "skip")
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const retryActionRef = useRef<() => Promise<LocalDeckSyncResult>>(undefined)
  const [dialog, setDialog] = useState<SyncDialog>()
  const [error, setError] = useState<string>()

  const clearError = useCallback(() => setError(undefined), [])

  const runSync = useCallback(
    async (action: () => Promise<LocalDeckSyncResult>) => {
      if (busyRef.current || offline || !access?.ready) return
      retryActionRef.current = action
      busyRef.current = true
      setBusy(true)
      onSyncingChange?.(true)
      setError(undefined)
      try {
        const result = await action()
        if (result.status === "synced") onSynced?.(result.deckId)
        else if (result.status === "other_account") setDialog({ kind: "otherAccount", result })
        else if (result.status === "limit_reached") setDialog({ kind: "makingRoom" })
        else setError(localDeckSyncErrorMessage(result))
      } catch (cause) {
        setError(convexErrorMessage(cause, translate("decks:localSync.failed")))
      } finally {
        busyRef.current = false
        setBusy(false)
        onSyncingChange?.(false)
      }
    },
    [access?.ready, offline, onSynced, onSyncingChange],
  )

  const syncDeck = useCallback(
    (targetLocalId = localId) => {
      if (!targetLocalId) return
      void runSync(() => sync(targetLocalId))
    },
    [localId, runSync, sync],
  )

  const openAccountLimit = useCallback(
    (targetLocalId = localId) => {
      if (busyRef.current || offline || !access?.ready || !targetLocalId) return
      retryActionRef.current = () => sync(targetLocalId)
      setDialog({ kind: "makingRoom" })
    },
    [access?.ready, localId, offline, sync],
  )

  return {
    busy,
    error,
    clearError,
    capacityLabel: capacity
      ? translate("decks:deckLimit.countLabel", { used: capacity.used, limit: capacity.limit })
      : undefined,
    syncCapacity:
      capacity && typeof capacity.canCreate === "boolean"
        ? { canCreate: capacity.canCreate }
        : undefined,
    sync: syncDeck,
    openAccountLimit,
    dialogs: (
      <>
        {dialog?.kind === "otherAccount" ? (
          <LocalDeckAccountDialog
            visible={!dialog.leavingTo}
            onDismissed={
              dialog.leavingTo === "makingRoom"
                ? () => setDialog({ kind: "makingRoom" })
                : undefined
            }
            result={dialog.result}
            onClose={() => setDialog(undefined)}
            onSynced={(deckId) => {
              setDialog(undefined)
              onSynced?.(deckId)
            }}
            onLimitReached={() => {
              retryActionRef.current = dialog.result.addAsNew
              setDialog(
                Platform.OS === "ios"
                  ? { kind: "otherAccount", result: dialog.result, leavingTo: "makingRoom" }
                  : { kind: "makingRoom" },
              )
            }}
            onSyncingChange={onSyncingChange}
          />
        ) : null}
        {dialog?.kind === "makingRoom" ? (
          <DeckLimitDialog
            visible={!dialog.leavingTo}
            onDismissed={
              dialog.leavingTo === "retry"
                ? () => {
                    setDialog(undefined)
                    if (retryActionRef.current) void runSync(retryActionRef.current)
                  }
                : undefined
            }
            access={access}
            onClose={() => setDialog(undefined)}
            onRoomMade={() => {
              if (Platform.OS === "ios") {
                setDialog({ kind: "makingRoom", leavingTo: "retry" })
              } else {
                setDialog(undefined)
                if (retryActionRef.current) void runSync(retryActionRef.current)
              }
            }}
          />
        ) : null}
      </>
    ),
  }
}
