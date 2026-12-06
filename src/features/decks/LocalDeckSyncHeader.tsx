import { useState } from "react"
import type { ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"
import { useQuery } from "convex/react"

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
import { useLocalDeckSync } from "./localDeckSync"
import { api } from "../../../convex/_generated/api"
import { MAX_PREMIUM_DECKS } from "../../../convex/lib/policy"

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
  const localDecks = useUnsyncedDecks(serverKeys)
  const capacity = useQuery(api.decks.capacity, access?.ready && ownerId ? {} : "skip")
  const [picking, setPicking] = useState(false)
  const [makingRoom, setMakingRoom] = useState(false)
  const free = capacity ? capacity.limit - capacity.used : 0
  if (!ownerId) return null
  return (
    <View testID="local-deck-sync-footer">
      {localDecks.length ? (
        <View style={themed($row)}>
          <Text
            size="sm"
            tone="dim"
            tx="decks:shelf.onDeviceUnsynced"
            txOptions={{ count: localDecks.length }}
            style={$flex1}
          />
          <TextAction
            testID="local-deck-sync-choose"
            tx="decks:localSync.sync"
            disabled={!capacity}
            onPress={() => (free > 0 ? setPicking(true) : setMakingRoom(true))}
          />
        </View>
      ) : null}
      {makingRoom ? (
        <DeckLimitDialog
          access={access}
          onClose={() => setMakingRoom(false)}
          onRoomMade={() => {
            setMakingRoom(false)
            setPicking(true)
          }}
        />
      ) : null}
      {picking && free > 0 ? (
        <LocalDeckSyncPicker
          ownerId={ownerId}
          serverKeys={serverKeys}
          free={free}
          premium={capacity?.premium ?? false}
          onClose={() => setPicking(false)}
        />
      ) : null}
    </View>
  )
}

export function LocalDeckSyncPicker({
  ownerId,
  serverKeys,
  free,
  premium,
  onClose,
}: {
  ownerId: string
  serverKeys?: ReadonlySet<string>
  free: number
  premium: boolean
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const billing = useRevenueCat()
  const { sync } = useLocalDeckSync(ownerId)
  const localDecks = useUnsyncedDecks(serverKeys)
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  function toggle(localId: string) {
    setSelected((current) =>
      current.includes(localId)
        ? current.filter((id) => id !== localId)
        : current.length < free
          ? [...current, localId]
          : current,
    )
  }

  async function syncSelected() {
    setBusy(true)
    setError(undefined)
    try {
      for (const localId of selected.slice(0, free)) {
        const result = await sync(localId)
        if (result.status !== "synced") {
          setError(
            translate(
              `decks:localSync.${result.status === "other_account" ? "conflict" : result.status}`,
            ),
          )
          return
        }
        setSelected((current) => current.filter((id) => id !== localId))
      }
      onClose()
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:localSync.failed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <DialogCard
      visible
      onClose={onClose}
      closeDisabled={busy}
      backdropAccessibilityLabel={translate("common:close")}
      dialogTestID="local-deck-sync-picker"
      accessibilityViewIsModal
      style={themed($dialog)}
    >
      <Text preset="subheading" tx="decks:localSync.pickTitle" txOptions={{ count: free }} />
      <ScrollView
        style={themed([$sheetScroll, $choices])}
        contentContainerStyle={themed($sheetScrollContent)}
      >
        {localDecks.map((local) => (
          <CheckboxRow
            key={local.localId}
            testID={`local-deck-sync-choice-${local.localId}`}
            checked={selected.includes(local.localId)}
            disabled={busy || (!selected.includes(local.localId) && selected.length >= free)}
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
              onPress={() => void billing.presentPaywall()}
            />
          ) : null}
        </View>
      )}
      {error ? <Text accessibilityRole="alert" size="sm" text={error} /> : null}
      <View style={themed($row)}>
        <Button tx="common:cancel" style={$flex1} disabled={busy} onPress={onClose} />
        <Button
          testID="local-deck-sync-confirm"
          tx={busy ? "decks:localSync.syncing" : "decks:localSync.sync"}
          preset="primary"
          style={$flex1}
          disabled={busy || !selected.length || selected.length > free}
          onPress={() => void syncSelected()}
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
