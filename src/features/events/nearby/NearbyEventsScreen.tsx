import { useCallback, useEffect, useRef, useState } from "react"
import { TouchableOpacity, View } from "react-native"
import type { Service } from "react-native-zeroconf"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { normalizeManualCode } from "@/features/connected/inviteLinks"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"

import type { JoinOutcome } from "./nearbyEventClient"
import { nearbyEventCode, nearbyEventTitle } from "./nearbyEventProtocol"
import { $grow, $row, $section, EventFrame } from "../EventFrame"
import { eventErrorText } from "../eventLogic"

export function NearbyEventsScreen({
  initialCode,
  focused = true,
  savedName,
  hosted,
  events,
  denied,
  name,
  askName,
  onNameChange,
  onBack,
  onHost,
  onOpenHosted,
  onJoin,
}: {
  initialCode?: string
  focused?: boolean
  savedName?: string
  hosted: { name: string; detail: string; running: boolean; unsaved: boolean } | null
  events: readonly Service[]
  denied: boolean
  name: string
  askName: boolean
  onNameChange: (name: string) => void
  onBack: () => void
  onHost: () => void
  onOpenHosted: () => void
  onJoin: (service: Service) => Promise<JoinOutcome>
}) {
  const { themed } = useAppTheme()
  const [joining, setJoining] = useState<string>()
  const [error, setError] = useState<string>()
  const [replacing, setReplacing] = useState(false)
  const persistedName = (savedName ?? name).trim()
  // why: only auto-join a scanned nearby event when the saved name is still intact; never submit an unsaved or half-typed draft.
  const canAutoJoin = useRef(!askName || Boolean(persistedName && name.trim() === persistedName))

  const join = useCallback(
    async (service: Service) => {
      canAutoJoin.current = false
      setJoining(service.name)
      setError(undefined)
      try {
        const outcome = await onJoin(service)
        if (outcome !== "joined") setError(translate(`events:nearby.rejected.${outcome}`))
      } catch (cause) {
        setError(eventErrorText(cause))
      } finally {
        setJoining(undefined)
      }
    },
    [onJoin],
  )

  const wanted = initialCode ? normalizeManualCode(initialCode) : null
  const match = wanted
    ? events.find((service) => nearbyEventCode(service.name) === wanted)
    : undefined
  useEffect(() => {
    if (
      !focused ||
      !canAutoJoin.current ||
      (askName && (!persistedName || name.trim() !== persistedName)) ||
      !match
    )
      return
    void join(match)
  }, [askName, focused, name, persistedName, match, join])

  return (
    <EventFrame
      title={translate("events:nearby.title")}
      onBack={onBack}
      footer={
        <>
          {hosted?.running ? <Text size="xs" tone="dim" tx="events:nearby.hostBusy" /> : null}
          <Button
            testID="host-nearby-event"
            tx="events:nearby.host"
            preset="primary"
            disabled={hosted?.running}
            onPress={() => (hosted?.unsaved ? setReplacing(true) : onHost())}
          />
        </>
      }
    >
      {hosted ? (
        <View style={themed($section)}>
          <SectionHeader label={translate("events:nearby.yourEvent")} />
          <TouchableOpacity
            testID="hosted-event"
            accessibilityRole="button"
            activeOpacity={0.75}
            style={themed($row)}
            onPress={onOpenHosted}
          >
            <Text style={$grow} weight="medium" numberOfLines={1} text={hosted.name} />
            <Text size="xs" text={hosted.detail} />
          </TouchableOpacity>
        </View>
      ) : null}
      {askName ? (
        <TextField
          testID="nearby-name-input"
          labelTx="events:nearby.name"
          helperTx={events.length > 0 && !name.trim() ? "events:nearby.nameFirst" : undefined}
          value={name}
          maxLength={24}
          onChangeText={onNameChange}
        />
      ) : null}
      {error ? <AlertNote testID="nearby-error" text={error} /> : null}
      <View style={themed($section)}>
        {denied ? (
          <Text tone="dim" tx="events:nearby.denied" />
        ) : events.length === 0 ? (
          <Text tone="dim" tx="events:nearby.searching" />
        ) : (
          events.map((service) => (
            <View key={service.name} style={themed($row)}>
              <View style={$grow}>
                <Text weight="medium" numberOfLines={1} text={nearbyEventTitle(service.name)} />
                <Text size="meta" tone="dim" text={nearbyEventCode(service.name)} />
              </View>
              <TextAction
                testID={`join-${nearbyEventCode(service.name)}`}
                tx={joining === service.name ? "events:nearby.joining" : "events:nearby.join"}
                disabled={joining !== undefined || (askName && !name.trim())}
                onPress={() => void join(service)}
              />
            </View>
          ))
        )}
      </View>
      <ConfirmDialog
        visible={replacing}
        title={translate("events:nearby.replaceUnsaved.title")}
        message={translate("events:nearby.replaceUnsaved.message")}
        confirmText={translate("events:nearby.replaceUnsaved.confirm")}
        destructive
        confirmTestID="replace-hosted-event"
        backdropAccessibilityLabel={translate("common:cancel")}
        onConfirm={() => {
          setReplacing(false)
          onHost()
        }}
        onClose={() => setReplacing(false)}
      />
    </EventFrame>
  )
}
