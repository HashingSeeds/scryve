import { useState } from "react"
import type { TextStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import {
  INVITE_CODE_LENGTH,
  type InvitePayload,
  normalizeManualCode,
} from "@/features/connected/inviteLinks"
import { translate } from "@/i18n/translate"
import { InviteScannerScreen } from "@/screens/InviteScannerScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { EventFrame } from "./EventFrame"
import { eventErrorText } from "./eventLogic"

const CODE_EXAMPLE = "ABC123"

export type JoinOutcome = "joined" | "notFound"

export function JoinEventScreen({
  access,
  initialCode = "",
  onBack,
  onJoin,
  onOtherInvite,
}: {
  access: CloudAccess
  initialCode?: string
  onBack: () => void
  onJoin: (code: string) => Promise<JoinOutcome>
  onOtherInvite?: (invite: InvitePayload) => void
}) {
  const { themed } = useAppTheme()
  const [code, setCode] = useState(initialCode)
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const valid = normalizeManualCode(code)

  async function join(raw: string) {
    const normalized = normalizeManualCode(raw)
    if (!normalized) {
      setError(translate("events:join.invalidCode", { length: INVITE_CODE_LENGTH }))
      return
    }
    setBusy(true)
    setError(undefined)
    try {
      if ((await onJoin(normalized)) === "notFound") setError(translate("events:join.notFound"))
    } catch (cause) {
      setError(eventErrorText(cause))
    } finally {
      setBusy(false)
    }
  }

  if (scanning)
    return (
      <InviteScannerScreen
        onCancel={() => setScanning(false)}
        onInvite={(invite) => {
          setScanning(false)
          if (
            (invite.kind === "event" && !invite.nearby) ||
            (invite.kind === "code" && invite.bare === true)
          ) {
            setCode(invite.code)
            void join(invite.code)
            return
          }
          if (onOtherInvite) {
            onOtherInvite(invite)
            return
          }
          setError(translate("events:join.notFound"))
        }}
      />
    )

  return (
    <EventFrame
      title={translate("events:join.title")}
      access={access}
      onBack={onBack}
      footer={
        <>
          {error ? <AlertNote testID="join-event-error" text={error} /> : null}
          <Button
            testID="join-event-submit"
            preset="primary"
            disabled={busy || !valid}
            text={translate(busy ? "events:join.joining" : "events:join.join")}
            onPress={() => void join(code)}
          />
        </>
      }
    >
      <TextField
        testID="event-code-input"
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={7}
        labelTx="events:join.code"
        placeholder={CODE_EXAMPLE}
        value={code}
        onChangeText={(value) => {
          setCode(value)
          setError(undefined)
        }}
        style={themed($codeInput)}
      />
      <Button
        testID="scan-event-button"
        tx="events:join.scan"
        disabled={busy}
        onPress={() => setScanning(true)}
      />
    </EventFrame>
  )
}

const $codeInput: ThemedStyle<TextStyle> = () => ({ letterSpacing: 4 })
