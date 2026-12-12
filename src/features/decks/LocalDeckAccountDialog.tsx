import { useRef, useState } from "react"
import type { TextStyle } from "react-native"
import { useConvexConnectionState } from "convex/react"

import { ConfirmDialog } from "@/components/ConfirmDialog"
import { Text } from "@/components/Text"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { localDeckSyncErrorMessage, type LocalDeckSyncResult } from "./localDeckSync"
import type { Id } from "../../../convex/_generated/dataModel"

export function LocalDeckAccountDialog({
  visible = true,
  onDismissed,
  result,
  onClose,
  onSynced,
  onLimitReached,
  onSyncingChange,
}: {
  visible?: boolean
  onDismissed?: () => void
  result: Extract<LocalDeckSyncResult, { status: "other_account" }>
  onClose: () => void
  onSynced: (deckId: Id<"decks">) => void
  onLimitReached?: () => void
  onSyncingChange?: (busy: boolean) => void
}) {
  const { themed } = useAppTheme()
  const offline = useConvexConnectionState()?.isWebSocketConnected === false
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const [error, setError] = useState<string>()

  async function addAsNew() {
    if (busyRef.current || offline) return
    busyRef.current = true
    setBusy(true)
    onSyncingChange?.(true)
    setError(undefined)
    try {
      const imported = await result.addAsNew()
      if (imported.status === "synced") onSynced(imported.deckId)
      else if (imported.status === "limit_reached" && onLimitReached) onLimitReached()
      else if (imported.status === "other_account") setError(translate("decks:localSync.conflict"))
      else setError(localDeckSyncErrorMessage(imported))
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:localSync.failed")))
    } finally {
      busyRef.current = false
      setBusy(false)
      onSyncingChange?.(false)
    }
  }

  const notice =
    offline || error ? (
      <>
        {offline ? <Text size="xs" tone="dim" tx="account:cloud.reconnect" /> : null}
        {error ? (
          <Text accessibilityRole="alert" size="sm" style={themed($error)} text={error} />
        ) : null}
      </>
    ) : undefined

  return (
    <ConfirmDialog
      visible={visible}
      onDismissed={onDismissed}
      title={translate("decks:localSync.addAsNew")}
      message={translate("decks:localSync.otherAccount")}
      confirmText={translate("decks:localSync.addAsNewConfirm")}
      backdropAccessibilityLabel={translate("common:close")}
      confirmTestID="local-deck-add-as-new"
      cancelTestID="local-deck-add-as-new-cancel"
      busy={busy}
      confirmDisabled={offline}
      notice={notice}
      onConfirm={() => void addAsNew()}
      onClose={onClose}
    />
  )
}

const $error: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
