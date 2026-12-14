import { useState } from "react"
import { View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { SegmentedControl } from "@/components/SegmentedControl"
import { SelectField } from "@/components/SelectField"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import { Switch } from "@/components/Toggle/Switch"
import { ValueField } from "@/components/ValueField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import {
  gameName as systemName,
  isPlaySystemId,
  NO_PLAY_SYSTEM,
  playFormatOptions,
  playSystemFormat,
} from "@/features/game/playSystems"
import { defaultRoundClockMinutes } from "@/features/game/roundClock"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"

import { EventFrame, $section } from "./EventFrame"
import { eventErrorText } from "./eventLogic"
import { MAX_ROUND_MINUTES, MIN_ROUND_MINUTES } from "../../../convex/lib/events/commands"
import {
  EVENT_STRUCTURES,
  MAX_EVENT_ROUNDS,
  type EventStructure,
} from "../../../convex/lib/events/model"
import { isCommanderFormat } from "../../../convex/lib/gameRules"
import { MATCH_BEST_OF, type MatchBestOf } from "../../../convex/lib/matchResults"
import { MAX_GAME_NAME_LENGTH } from "../../../convex/lib/policy"

const DEFAULT_ROUNDS = 3

export interface NewEventInput {
  name: string
  system: string
  gameName?: string
  format: string
  structure: EventStructure
  bestOf: MatchBestOf
  plannedRounds: number
  roundMinutes: number
  joinAsPlayer: boolean
}

export function NewEventScreen({
  access,
  nearby = false,
  onBack,
  onCreate,
}: {
  access: CloudAccess
  nearby?: boolean
  onBack: () => void
  onCreate: (input: NewEventInput) => Promise<void>
}) {
  const { themed } = useAppTheme()
  const [name, setName] = useState("")
  const [system, setSystem] = useState<string>("mtg")
  const knownSystem = isPlaySystemId(system) ? system : undefined
  const [gameName, setGameName] = useState("")
  const [format, setFormat] = useState(() => playSystemFormat("mtg"))
  const [structure, setStructure] = useState<EventStructure>("swiss")
  const structures = nearby ? EVENT_STRUCTURES.filter((id) => id !== "open") : EVENT_STRUCTURES
  const [chosenBestOf, setBestOf] = useState<MatchBestOf>(3)
  const bestOf = structure === "swiss" ? chosenBestOf : 1
  const [plannedRounds, setPlannedRounds] = useState(DEFAULT_ROUNDS)
  const [chosenMinutes, setMinutes] = useState<number>()
  const roundMinutes = chosenMinutes ?? defaultRoundClockMinutes(knownSystem, bestOf, format)
  const [joinAsPlayer, setJoinAsPlayer] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const named = name.trim() && (knownSystem || gameName.trim())

  function chooseSystem(id?: string) {
    if (!id) return
    setSystem(id)
    if (isPlaySystemId(id)) chooseFormat(id, playSystemFormat(id))
  }

  function chooseFormat(game: string, id?: string) {
    if (!id) return
    setFormat(id)
    if (structure !== "open") setStructure(isCommanderFormat(game, id) ? "pods" : "swiss")
  }

  async function create() {
    setBusy(true)
    setError(undefined)
    try {
      await onCreate({
        name: name.trim(),
        ...(knownSystem
          ? { system: knownSystem, format }
          : { system: NO_PLAY_SYSTEM, gameName: gameName.trim(), format: "" }),
        structure,
        bestOf,
        plannedRounds,
        roundMinutes,
        joinAsPlayer,
      })
    } catch (cause) {
      setError(eventErrorText(cause))
      setBusy(false)
    }
  }

  return (
    <EventFrame
      title={translate("events:create.title")}
      access={access}
      onBack={onBack}
      footer={
        <>
          {error ? <AlertNote testID="new-event-error" text={error} /> : null}
          <Button
            testID="create-event-button"
            preset="primary"
            disabled={busy || !named}
            text={translate(busy ? "events:create.creating" : "events:create.create")}
            onPress={() => void create()}
          />
        </>
      }
    >
      <TextField
        testID="event-name-input"
        labelTx="events:create.name"
        placeholder={translate("events:create.namePlaceholder")}
        value={name}
        maxLength={48}
        onChangeText={setName}
      />
      {nearby ? null : (
        <SelectField
          testID="event-game"
          label={translate("events:create.game")}
          field="system"
          value={system}
          options={[
            ...VISIBLE_SYSTEM_IDS.map((id) => ({ id, label: systemName(id) })),
            { id: NO_PLAY_SYSTEM, label: translate("events:create.otherGame") },
          ]}
          onSelect={chooseSystem}
        />
      )}
      {knownSystem ? (
        <SelectField
          testID="event-format"
          label={translate("events:create.format")}
          field="format"
          value={format}
          options={playFormatOptions(knownSystem)}
          onSelect={(id) => chooseFormat(knownSystem, id)}
        />
      ) : (
        <TextField
          testID="event-game-name-input"
          labelTx="events:create.gameName"
          placeholder={translate("events:create.gameNamePlaceholder")}
          value={gameName}
          maxLength={MAX_GAME_NAME_LENGTH}
          onChangeText={setGameName}
        />
      )}
      <View style={themed($section)}>
        <Text preset="formLabel" size="xs" tx="events:create.structure" />
        <SegmentedControl
          testID="event-structure"
          accessibilityLabel={translate("events:create.structure")}
          segments={structures.map((id) => ({
            id,
            label: translate(`events:structure.${id}`),
          }))}
          selectedId={structure}
          onSelect={(id) => setStructure(structures.find((value) => value === id) ?? "swiss")}
        />
      </View>
      {structure === "swiss" ? (
        <View style={themed($section)}>
          <Text preset="formLabel" size="xs" tx="events:create.bestOf" />
          <SegmentedControl
            testID="event-best-of"
            accessibilityLabel={translate("events:create.bestOf")}
            segments={MATCH_BEST_OF.map((value) => ({
              id: String(value),
              label: translate("events:bestOf", { bestOf: value }),
            }))}
            selectedId={String(bestOf)}
            onSelect={(id) => setBestOf(MATCH_BEST_OF.find((value) => String(value) === id) ?? 3)}
          />
        </View>
      ) : null}
      {structure === "open" ? null : (
        <>
          <ValueField
            testID="event-rounds"
            label={translate("events:create.rounds")}
            value={plannedRounds}
            min={1}
            max={MAX_EVENT_ROUNDS}
            onChange={setPlannedRounds}
          />
          <ValueField
            testID="event-round-minutes"
            label={translate("events:create.roundMinutes")}
            value={roundMinutes}
            min={MIN_ROUND_MINUTES}
            max={MAX_ROUND_MINUTES}
            step={5}
            onChange={setMinutes}
          />
        </>
      )}
      <Switch
        testID="event-playing-switch"
        labelTx="events:create.playing"
        value={joinAsPlayer}
        onValueChange={setJoinAsPlayer}
      />
    </EventFrame>
  )
}
