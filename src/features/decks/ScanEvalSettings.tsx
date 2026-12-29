import { useEffect, useState } from "react"
import type { File } from "expo-file-system"

import { ListItem } from "@/components/ListItem"
import { TextField } from "@/components/TextField"
import { Switch } from "@/components/Toggle/Switch"

import {
  saveScanEvalSettings,
  scanEvalSettings,
  sendScanEvals,
  shareScanEval,
  waitingScanEvals,
  wasAnswered,
} from "./scanEvals"

export function ScanEvalSettings() {
  const [settings, setSettings] = useState(scanEvalSettings)
  const [waiting, setWaiting] = useState<File[]>([])
  const refreshWaiting = () => void waitingScanEvals().then(setWaiting, () => undefined)
  useEffect(refreshWaiting, [])

  function change(next: Partial<typeof settings>) {
    const changed = { ...settings, ...next }
    saveScanEvalSettings(changed)
    setSettings(changed)
  }

  return (
    <>
      <Switch
        testID="scan-evals-switch"
        labelTx="account:settings.scanEvals.label"
        helperTx="account:settings.scanEvals.helper"
        value={settings.on}
        onValueChange={(on) => change({ on })}
      />
      {settings.on ? (
        <TextField
          testID="scan-evals-address"
          labelTx="account:settings.scanEvals.sendTo"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={settings.sendTo}
          onChangeText={(sendTo) => change({ sendTo: sendTo.trim() })}
          onBlur={() => void sendScanEvals().then(refreshWaiting)}
        />
      ) : null}
      {waiting.map((zip) => (
        <ListItem
          key={zip.name}
          testID="scan-evals-share"
          tx={
            wasAnswered(zip)
              ? "account:settings.scanEvals.share"
              : "account:settings.scanEvals.shareUnanswered"
          }
          txOptions={{ megabytes: Math.ceil((zip.size ?? 0) / 1_000_000) }}
          onPress={() => void shareScanEval(zip).catch(refreshWaiting)}
        />
      ))}
    </>
  )
}
