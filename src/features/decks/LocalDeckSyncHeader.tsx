import { useRef, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Platform, ScrollView, View } from "react-native"
import { useConvexConnectionState, useQuery } from "convex/react"

import { Button } from "@/components/Button"
import { CheckboxRow } from "@/components/CheckboxRow"
import { DialogCard } from "@/components/DialogCard"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { useRevenueCat } from "@/features/billing/RevenueCatContext"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { DeckLimitDialog } from "./DeckLimit"
import { useGuestDecks } from "./guestDeck"
import { localDeckSyncErrorMessage, useLocalDeckSync } from "./localDeckSync"
import { api } from "../../../convex/_generated/api"
import { MAX_PREMIUM_DECKS } from "../../../convex/lib/policy"

type FooterModal =
  { kind: "picking"; leavingTo?: "makingRoom" } | { kind: "makingRoom"; leavingTo?: "picking" }

type PaywallState = "closed" | "waitingForDismiss" | "open"

export function useUnsyncedDecks(serverKeys?: ReadonlySet<string>) {
  return useGuestDecks().filter(
    (local) => !local.movedFromAccount && !serverKeys?.has(local.deckKey ?? local.localId),
  )
}

export function DeckSyncFooter({
  access,
  serverKeys,
}: {
  access?: CloudAccess
  serverKeys?: ReadonlySet<string>
}) {
  const { themed } = useAppTheme()
  const ownerId = access?.ownerId
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const localDecks = useUnsyncedDecks(serverKeys)
  const capacity = useQuery(api.decks.capacity, access?.ready && ownerId ? {} : "skip")
  const [modal, setModal] = useState<FooterModal>()
  const free = capacity ? Math.max(0, capacity.limit - capacity.used) : 0
  const canSync = Boolean(access?.ready) && !offline && Boolean(capacity)
  if (!ownerId) return null

  function transition(next: FooterModal["kind"]) {
    setModal((current) => {
      if (!current || current.kind === next) return { kind: next }
      if (current.leavingTo === next) return current
      return Platform.OS === "ios"
        ? current.kind === "picking"
          ? { kind: "picking", leavingTo: "makingRoom" }
          : { kind: "makingRoom", leavingTo: "picking" }
        : { kind: next }
    })
  }

  return (
    <View testID="local-deck-sync-footer">
      {localDecks.length ? (
        <View style={themed($row)}>
          <View style={$flex1}>
            <Text
              size="sm"
              tone="dim"
              tx="decks:shelf.onDeviceUnsynced"
              txOptions={{ count: localDecks.length }}
            />
            {offline ? <Text size="xs" tone="dim" tx="account:cloud.reconnect" /> : null}
          </View>
          <TextAction
            testID="local-deck-sync-choose"
            tx="decks:localSync.sync"
            disabled={!canSync}
            onPress={() => {
              if (!canSync) return
              setModal(free > 0 ? { kind: "picking" } : { kind: "makingRoom" })
            }}
          />
        </View>
      ) : null}
      {modal?.kind === "makingRoom" ? (
        <DeckLimitDialog
          visible={!modal.leavingTo}
          onDismissed={
            modal.leavingTo === "picking" ? () => setModal({ kind: "picking" }) : undefined
          }
          access={access}
          onClose={() => setModal(undefined)}
          onRoomMade={() => transition("picking")}
        />
      ) : null}
      {modal?.kind === "picking" ? (
        <LocalDeckSyncPicker
          visible={!modal.leavingTo}
          onDismissed={
            modal.leavingTo === "makingRoom" ? () => setModal({ kind: "makingRoom" }) : undefined
          }
          ownerId={ownerId}
          serverKeys={serverKeys}
          free={free}
          premium={capacity?.premium ?? false}
          onLimitReached={() => transition("makingRoom")}
          onClose={() => setModal(undefined)}
        />
      ) : null}
    </View>
  )
}

export function LocalDeckSyncPicker({
  visible = true,
  onDismissed,
  ownerId,
  serverKeys,
  free,
  premium,
  onLimitReached,
  onClose,
}: {
  visible?: boolean
  onDismissed?: () => void
  ownerId: string
  serverKeys?: ReadonlySet<string>
  free: number
  premium: boolean
  onLimitReached?: () => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const billing = useRevenueCat()
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const { sync } = useLocalDeckSync(ownerId)
  const localDecks = useUnsyncedDecks(serverKeys)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [paywall, setPaywall] = useState<PaywallState>("closed")
  const [error, setError] = useState<string>()
  const full = free <= 0
  const activeSelected = selected.filter((id) => localDecks.some((deck) => deck.localId === id))

  function toggle(localId: string) {
    const liveIds = new Set(localDecks.map((deck) => deck.localId))
    setSelected((current) => {
      const active = current.filter((id) => liveIds.has(id))
      return active.includes(localId)
        ? active.filter((id) => id !== localId)
        : active.length < free
          ? [...active, localId]
          : active
    })
  }

  async function presentPaywall() {
    setPaywall("open")
    await billing.presentPaywall({ showsErrorInline: true })
    setPaywall("closed")
  }

  function upgrade() {
    if (Platform.OS === "ios") setPaywall("waitingForDismiss")
    else void presentPaywall()
  }

  async function syncSelected() {
    if (busyRef.current || offline || full) return
    busyRef.current = true
    setBusy(true)
    setError(undefined)
    try {
      for (const localId of activeSelected.slice(0, free)) {
        const result = await sync(localId)
        if (result.status !== "synced") {
          if (result.status === "limit_reached" && onLimitReached) {
            onLimitReached()
            return
          }
          if (result.status === "other_account") {
            setError(translate("decks:localSync.conflict"))
            return
          }
          setError(localDeckSyncErrorMessage(result))
          return
        }
        setSelected((current) => current.filter((id) => id !== localId))
      }
      onClose()
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:localSync.failed")))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  return (
    <DialogCard
      visible={visible && paywall === "closed"}
      onDismissed={
        paywall === "waitingForDismiss"
          ? () => void presentPaywall()
          : !visible
            ? onDismissed
            : undefined
      }
      onClose={onClose}
      closeDisabled={busy}
      backdropAccessibilityLabel={translate("common:close")}
      dialogTestID="local-deck-sync-picker"
      accessibilityViewIsModal
      style={themed($dialog)}
    >
      {full ? (
        <Text preset="subheading" tx="decks:deckLimit.title" />
      ) : (
        <Text preset="subheading" tx="decks:localSync.pickTitle" txOptions={{ count: free }} />
      )}
      {full ? <Text size="sm" tone="dim" tx="decks:localSync.limit_reached" /> : null}
      <ScrollView
        style={themed([$sheetScroll, $choices])}
        contentContainerStyle={themed($sheetScrollContent)}
      >
        {localDecks.map((local) => (
          <CheckboxRow
            key={local.localId}
            testID={`local-deck-sync-choice-${local.localId}`}
            checked={activeSelected.includes(local.localId)}
            disabled={
              busy || (!activeSelected.includes(local.localId) && activeSelected.length >= free)
            }
            label={local.deck.name}
            onToggle={() => toggle(local.localId)}
          />
        ))}
      </ScrollView>
      {premium ? null : (
        <View style={themed($row)}>
          <Text
            size="xs"
            tone="dim"
            style={$flex1}
            tx="decks:localSync.pro"
            txOptions={{ premiumLimit: MAX_PREMIUM_DECKS }}
          />
          {billing.configured ? (
            <Button
              testID="local-deck-sync-pro"
              tx="decks:localSync.seePro"
              disabled={busy || billing.isLoading}
              onPress={upgrade}
            />
          ) : null}
        </View>
      )}
      {offline ? <Text size="xs" tone="dim" tx="account:cloud.reconnect" /> : null}
      {error || billing.error ? (
        <Text
          accessibilityRole="alert"
          size="sm"
          style={themed($error)}
          text={error ?? billing.error ?? ""}
        />
      ) : null}
      <View style={themed($row)}>
        <Button tx="common:cancel" style={$flex1} disabled={busy} onPress={onClose} />
        <Button
          testID="local-deck-sync-confirm"
          tx={
            full && onLimitReached
              ? "decks:saveTo.freeSlot"
              : busy
                ? "decks:localSync.syncing"
                : "decks:localSync.sync"
          }
          preset="primary"
          style={$flex1}
          disabled={
            full && onLimitReached
              ? busy || offline
              : busy || offline || !activeSelected.length || activeSelected.length > free
          }
          onPress={() => {
            if (full && onLimitReached) onLimitReached()
            else void syncSelected()
          }}
        />
      </View>
    </DialogCard>
  )
}

const $dialog: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})
const $flex1: ViewStyle = { flex: 1 }
const $choices: ViewStyle = { maxHeight: 280 }
const $error: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
