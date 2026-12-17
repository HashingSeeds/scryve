import { useEffect, useRef, useState } from "react"
import { ScrollView, View, type ViewStyle } from "react-native"
import { useUser } from "@clerk/expo"
import { useConvex } from "convex/react"

import { Button } from "@/components/Button"
import { $dialogActions, $dialogButton, DialogCard } from "@/components/DialogCard"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { saveManualUsername } from "./autoAssignUsername"
import { useConvexOnline } from "./useConvexOnline"
import { describeUsernameFailure, isUsernameValid, suggestUsername } from "./username"
import { UsernameChecklist } from "./UsernameChecklist"

export function ChangeUsernameDialog({ onClose }: { onClose: () => void }) {
  const { themed } = useAppTheme()
  const { user } = useUser()
  const convex = useConvex()
  const online = useConvexOnline()
  const current = user?.username ?? ""
  const [value, setValue] = useState(current)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const activeRef = useRef(true)
  const requestIdRef = useRef(0)
  const trimmed = value.trim()
  const valid = isUsernameValid(value)

  useEffect(
    () => () => {
      activeRef.current = false
      requestIdRef.current += 1
    },
    [],
  )

  function cancel() {
    activeRef.current = false
    requestIdRef.current += 1
    onClose()
  }

  async function save() {
    if (!user || !valid || saving) return
    if (trimmed === current) {
      cancel()
      return
    }
    if (!online) {
      setError(translate("account:cloud.reconnect"))
      return
    }
    const requestId = ++requestIdRef.current
    try {
      setSaving(true)
      setError(undefined)
      const result = await saveManualUsername(convex, user, trimmed, {
        shouldProceed: () => activeRef.current && requestIdRef.current === requestId,
      })
      if (!activeRef.current || requestIdRef.current !== requestId) return
      if (!result.ok) {
        if (result.reason === "failed") setError(result.message)
        return
      }
      onClose()
    } catch (cause) {
      if (!activeRef.current || requestIdRef.current !== requestId) return
      setError(describeUsernameFailure(cause))
    } finally {
      if (activeRef.current && requestIdRef.current === requestId) setSaving(false)
    }
  }

  return (
    <DialogCard
      visible
      onClose={cancel}
      dialogTestID="change-username-dialog"
      accessibilityViewIsModal
    >
      <ScrollView
        testID="change-username-scroll"
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $body])}
        keyboardShouldPersistTaps="handled"
      >
        <Text preset="subheading" tx="account:profile.changeUsernameTitle" />
        <Text size="xs" tone="dim" tx="connected:gate.username.description" />
        <TextField
          testID="change-username-input"
          labelTx="connected:gate.username.label"
          accessibilityLabel={translate("connected:gate.username.label")}
          autoCapitalize="none"
          autoCorrect={false}
          editable={!saving}
          value={value}
          onChangeText={(next) => {
            setValue(next)
            setError(undefined)
          }}
        />
        <UsernameChecklist username={value} />
      </ScrollView>
      <Button
        testID="change-username-suggest"
        tx="connected:gate.username.suggest"
        disabled={saving}
        onPress={() => {
          setValue(suggestUsername())
          setError(undefined)
        }}
      />
      {error ? (
        <Text testID="change-username-error" accessibilityRole="alert" text={error} />
      ) : null}
      <View style={themed($dialogActions)}>
        <Button tx="common:cancel" style={themed($dialogButton)} onPress={cancel} />
        <Button
          testID="change-username-save"
          tx={saving ? "connected:saving" : "common:save"}
          preset="primary"
          disabled={saving || !valid}
          style={themed($dialogButton)}
          onPress={() => void save()}
        />
      </View>
    </DialogCard>
  )
}

const $body: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.lg })
