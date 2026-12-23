import { useEffect, useRef, useState } from "react"
import type { TextStyle } from "react-native"
import { TouchableOpacity, View } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { Button, PlusAccessory } from "@/components/Button"
import { ConfirmDialog } from "@/components/ConfirmDialog"
import { DeckActionsSheet, type DeckAction } from "@/components/DeckActionsSheet"
import { EmptyState } from "@/components/EmptyState"
import { HeaderIcon } from "@/components/Header"
import { SectionHeader, TrailingNumber } from "@/components/NumberLane"
import { Tabs } from "@/components/Tabs"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { useSheetPresence } from "@/components/useSheetPresence"
import { ValueField } from "@/components/ValueField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { readPublicCloudConfig } from "@/features/auth/config"
import { InviteCard } from "@/features/connected/InviteCard"
import { buildEventQrPayload } from "@/features/connected/inviteLinks"
import { eventDisplayUrl } from "@/features/eventDisplay/display"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import type { PreviousGame } from "@/features/game/localSession"
import { formatList, formatRatio, formatRecord, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

import { EventClockRow } from "./EventClockRow"
import { $action, $actions, $grow, $row, $section, EventFrame, type EventRows } from "./EventFrame"
import {
  canConfirm,
  canReport,
  confirmingOpponents,
  eventErrorText,
  eventMeta,
  eventStatusText,
  firstTiebreaker,
  isFinalRound,
  myResultText,
  myTable,
  percent,
  playerName,
  resultText,
  tablePlayers,
} from "./eventLogic"
import type { EventPlayer, EventSource, EventTableView, EventView } from "./eventSource"
import { ResultDialog } from "./ResultDialog"
import { resumeEventMatch } from "./startEventMatch"
import {
  MAX_ROUND_MINUTES,
  MIN_ROUND_MINUTES,
  standingsThroughRound,
  startRoundBlocker,
  type RoundBlocker,
} from "../../../convex/lib/events/commands"
import { MAX_EVENT_ROUNDS, type PlayerStanding } from "../../../convex/lib/events/model"
import { suggestedSwissRounds } from "../../../convex/lib/events/pairing"

const TABS = ["round", "players", "standings"] as const
type Tab = (typeof TABS)[number]
type Confirming = "finish" | "remove" | "drop"
type EventRow =
  | { readonly kind: "table"; readonly table: EventTableView }
  | { readonly kind: "player"; readonly player: EventPlayer }
  | { readonly kind: "standing"; readonly standing: PlayerStanding }

const rowKey = (row: EventRow) =>
  row.kind === "table"
    ? row.table.id
    : row.kind === "player"
      ? row.player.id
      : `standing-${row.standing.playerId}`

const managesPlayers = (view: EventView) => view.isOrganizer && view.status !== "finished"

function tabRows(view: EventView, tab: Tab, standings: EventSource["standings"]): EventRow[] {
  switch (tab) {
    case "round":
      return view.isOrganizer ? view.tables.map((table) => ({ kind: "table", table })) : []
    case "players":
      return view.players.map((player) => ({ kind: "player", player }))
    case "standings":
      return standingsThroughRound(view) > 0
        ? (standings ?? []).map((standing) => ({ kind: "standing", standing }))
        : []
  }
}

function useCommand() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  async function run(command: () => Promise<void>) {
    setBusy(true)
    setError(undefined)
    try {
      await command()
      return true
    } catch (cause) {
      setError(eventErrorText(cause))
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, setError, run }
}

function confirmMessage(confirming: Confirming | undefined, open: boolean) {
  if (open && confirming === "drop") return translate("events:drop.openMessage")
  if (open && confirming !== "remove") return translate("events:finish.openMessage")
  return translate(`events:${confirming ?? "finish"}.message`)
}

function blockerText(blocker: RoundBlocker) {
  switch (blocker.kind) {
    case "players":
      return translate("events:blocked.players", { count: blocker.count })
    case "results":
      return translate("events:blocked.results")
    case "maxRounds":
      return translate("events:blocked.maxRounds")
    case "finished":
      return translate("events:status.finished")
    case "open":
      return translate("events:structure.open")
  }
}

export function EventScreen({
  access,
  ownerId = access?.ownerId,
  source,
  onBack,
  onRemoved,
  onStartMatch,
  notice,
  nearby = false,
  showStoreScreen = true,
  onOpenPage,
}: {
  access?: CloudAccess
  /** why: nearby events run without cloud access, yet a game finished before their match still belongs to whoever is signed in. */
  ownerId?: string
  source: EventSource
  onBack: () => void
  onRemoved: () => void
  /** why: called once any local game in play has been settled. */
  onStartMatch?: (view: EventView, table: EventTableView, previous?: PreviousGame) => boolean
  notice?: string
  nearby?: boolean
  showStoreScreen?: boolean
  onOpenPage?: () => void
}) {
  const { view } = source
  const command = useCommand()
  const [chosenTab, setTab] = useState<Tab>()
  const [editing, setEditing] = useState<string>()
  const resultSheet = useSheetPresence(editing)
  const [dialog, setDialog] = useState<"actions" | Confirming>()
  const dialogs = useSheetPresence(dialog, (shown) => shown === "actions")
  const confirming = dialogs.shown === "actions" ? undefined : dialogs.shown
  const {
    finishCurrentThen,
    keepPlaying,
    sheet: finishCurrentSheet,
  } = useFinishCurrentGame({ ownerId, endSource: "event_match" })
  // why: the player may answer the question minutes later, so the match starts from the event as it is then (its clock, its table).
  const liveView = useRef(view)
  useEffect(() => {
    liveView.current = view
  })
  // why: a result reported while the question is open means that match is over, so the question closes before it settles the local game for it.
  const [startingTableId, setStartingTableId] = useState<string>()
  const startingTable = view?.tables.find(({ id }) => id === startingTableId)
  const tableStillOpen = view?.status === "active" && startingTable?.result === null
  useEffect(() => {
    if (!startingTableId || tableStillOpen) return
    setStartingTableId(undefined)
    keepPlaying()
  }, [startingTableId, tableStillOpen, keepPlaying])
  const open = view?.structure === "open"
  // why: during registration the organizer's work (the join code, guests) is on Players. Open play has nothing else.
  const tab =
    open || (!chosenTab && view?.isOrganizer && view.status === "registration")
      ? "players"
      : (chosenTab ?? "round")

  if (view === null)
    return (
      <EventFrame title={translate("events:title")} access={access} onBack={onBack}>
        <EmptyState
          imageSource={null}
          heading={translate("events:notFound")}
          buttonTx="common:back"
          buttonOnPress={onBack}
        />
      </EventFrame>
    )

  // why: open play has no rounds, so the organizer can finish it any time.
  const finalRound = open || (view ? isFinalRound(view) : false)
  const nextRound = view ? startRoundBlocker(view) : undefined
  // why: finishing only needs every result in; a capped round count or a dropped field must not trap the organizer.
  const blocker = finalRound && nextRound?.kind !== "results" ? undefined : nextRound
  const editingTable = view?.tables.find((table) => table.id === resultSheet.shown)
  const organizerFooter =
    view?.isOrganizer && view.status !== "finished" ? (
      <>
        {blocker ? <Text size="xs" tone="dim" text={blockerText(blocker)} /> : null}
        {finalRound ? (
          <Button
            testID="finish-event-footer-button"
            preset="primary"
            disabled={command.busy || blocker !== undefined}
            tx="events:finish.action"
            onPress={() => setDialog("finish")}
          />
        ) : (
          <Button
            testID="start-round-button"
            preset="primary"
            disabled={command.busy || blocker !== undefined}
            tx="events:startRound"
            txOptions={{ round: view.round + 1 }}
            onPress={async () => {
              if (await command.run(source.startNextRound)) setTab("round")
            }}
          />
        )}
      </>
    ) : undefined
  const me = view?.players.find((player) => player.id === view.myPlayerId)
  const actions: DeckAction[] = (
    [
      ["finish", view?.isOrganizer && view.status === "active" && !finalRound],
      ["remove", view?.isOrganizer && view.round === 0 && !(open && view.status === "finished")],
      ["drop", me && !me.dropped && view?.status !== "finished"],
    ] as const
  )
    .filter(([, shown]) => shown)
    .map(([id]) => ({
      id,
      label: translate(`events:${id}.action`),
      destructive: id !== "finish",
      onPress: () => setDialog(id),
    }))

  const rows: EventRows<EventRow> | undefined = view && {
    data: tabRows(view, tab, source.standings),
    key: rowKey,
    type: (row) => row.kind,
    render: (row) => {
      switch (row.kind) {
        case "table":
          return (
            <TableRow
              view={view}
              table={row.table}
              onPress={canReport(view, row.table) ? () => setEditing(row.table.id) : undefined}
            />
          )
        case "player":
          return (
            <PlayerRow
              player={row.player}
              managing={managesPlayers(view)}
              busy={command.busy}
              onToggleDrop={() =>
                void command.run(() =>
                  row.player.dropped
                    ? source.undropPlayer(row.player.id)
                    : source.dropPlayer(row.player.id),
                )
              }
            />
          )
        case "standing":
          return <StandingRow view={view} standing={row.standing} />
      }
    },
  }

  async function confirmAction() {
    if (!view || !confirming) return
    const done = await command.run(async () => {
      if (confirming === "finish") await source.finish()
      else if (confirming === "remove") await source.remove()
      else if (view.myPlayerId) await source.dropPlayer(view.myPlayerId)
    })
    setDialog(undefined)
    if (done && confirming === "remove") onRemoved()
  }

  return (
    <EventFrame
      title={view?.name ?? translate("events:title")}
      access={access}
      loading={view === undefined}
      onBack={onBack}
      footer={organizerFooter}
      rows={rows}
      headerAction={
        actions.length > 0 ? (
          <HeaderIcon
            testID="event-actions-button"
            icon="more"
            label={translate("events:actions")}
            onPress={() => setDialog("actions")}
          />
        ) : undefined
      }
    >
      {view ? (
        <>
          <Text
            size="meta"
            tone="dim"
            text={joinParts([
              eventMeta(view),
              view.status === "active"
                ? translate("events:roundOf", { round: view.round, planned: view.plannedRounds })
                : eventStatusText(view),
            ])}
          />
          {view.status === "active" && view.clock ? (
            <EventClockRow
              clock={view.clock}
              busy={command.busy}
              onAction={
                view.isOrganizer
                  ? (action) => void command.run(() => source.adjustClock(action))
                  : undefined
              }
            />
          ) : null}
          {open ? null : (
            <Tabs
              testID="event-tabs"
              accessibilityLabel={view.name}
              tabs={TABS.map((id) => ({
                id,
                label: translate(`events:tabs.${id}`),
                count: id === "players" ? view.players.length : undefined,
              }))}
              selectedId={tab}
              onSelect={setTab}
            />
          )}
          {notice ? <AlertNote testID="event-notice" text={notice} /> : null}
          {command.error ? <AlertNote testID="event-error" text={command.error} /> : null}
          {tab === "round" ? (
            <RoundHeader
              view={view}
              busy={command.busy}
              onEdit={setEditing}
              onConfirm={(table) => void command.run(() => source.confirm(table.id))}
              onStartMatch={
                onStartMatch &&
                ((table) => {
                  if (resumeEventMatch(view, table)) return
                  setStartingTableId(table.id)
                  finishCurrentThen((previous) => {
                    setStartingTableId(undefined)
                    command.setError(undefined)
                    const live = liveView.current
                    const liveTable = live?.tables.find(({ id }) => id === table.id)
                    if (live && liveTable && !onStartMatch(live, liveTable, previous))
                      command.setError(translate("events:errors.localGameInPlay"))
                  })
                })
              }
            />
          ) : tab === "players" ? (
            <PlayersHeader
              view={view}
              source={source}
              busy={command.busy}
              run={command.run}
              nearby={nearby}
              showStoreScreen={showStoreScreen}
              onOpenPage={onOpenPage}
            />
          ) : (
            <StandingsHeader view={view} empty={!rows?.data.length} />
          )}
          {editingTable ? (
            <ResultDialog
              view={view}
              table={editingTable}
              busy={command.busy}
              visible={resultSheet.visible}
              onClose={() => setEditing(undefined)}
              onDismissed={resultSheet.onDismissed}
              onSave={async (result) => {
                if (await command.run(() => source.report(editingTable.id, result)))
                  setEditing(undefined)
              }}
            />
          ) : null}
          {dialogs.shown === "actions" ? (
            <DeckActionsSheet
              visible={dialogs.visible}
              actions={actions}
              onClose={() => setDialog(undefined)}
              onDismissed={dialogs.onDismissed}
            />
          ) : null}
          <ConfirmDialog
            visible={confirming !== undefined}
            title={translate(`events:${confirming ?? "finish"}.title`)}
            message={confirmMessage(confirming, open)}
            confirmText={translate(`events:${confirming ?? "finish"}.confirm`)}
            destructive={confirming !== "finish"}
            busy={command.busy}
            confirmTestID="event-confirm-button"
            backdropAccessibilityLabel={translate("common:cancel")}
            onConfirm={() => void confirmAction()}
            onClose={() => setDialog(undefined)}
          />
          {finishCurrentSheet}
        </>
      ) : null}
    </EventFrame>
  )
}

function RoundHeader({
  view,
  busy,
  onEdit,
  onConfirm,
  onStartMatch,
}: {
  view: EventView
  busy: boolean
  onEdit: (tableId: string) => void
  onConfirm: (table: EventTableView) => void
  onStartMatch?: (table: EventTableView) => void
}) {
  const { themed } = useAppTheme()
  const mine = myTable(view)
  const me = view.players.find((player) => player.id === view.myPlayerId)
  return (
    <>
      {me ? (
        <View testID="my-table" style={themed($section)}>
          <SectionHeader label={translate("events:myTable")} />
          {mine ? (
            <MyTable
              view={view}
              table={mine}
              busy={busy}
              onEdit={onEdit}
              onConfirm={onConfirm}
              onStartMatch={onStartMatch}
            />
          ) : (
            <Text
              tone="dim"
              tx={
                view.status === "registration"
                  ? "events:waitingToStart"
                  : me.dropped
                    ? "events:dropped"
                    : "events:noTable"
              }
              txOptions={{ round: 1 }}
            />
          )}
        </View>
      ) : view.status === "registration" ? (
        <Text tone="dim" tx="events:waitingToStart" txOptions={{ round: 1 }} />
      ) : null}
      {view.isOrganizer && view.tables.length > 0 ? (
        <SectionHeader
          testID="tables"
          label={translate("events:tables")}
          count={formatRatio(
            view.tables.filter((table) => table.result !== null).length,
            view.tables.length,
          )}
        />
      ) : null}
    </>
  )
}

function MyTable({
  view,
  table,
  busy,
  onEdit,
  onConfirm,
  onStartMatch,
}: {
  view: EventView
  table: EventTableView
  busy: boolean
  onEdit: (tableId: string) => void
  onConfirm: (table: EventTableView) => void
  onStartMatch?: (table: EventTableView) => void
}) {
  const { themed } = useAppTheme()
  const bye = table.result?.kind === "bye"
  const opponents = table.playerIds.filter((id) => id !== view.myPlayerId)
  const reportedByMe = table.status === "reported" && table.reportedBy === view.myPlayerId
  const confirmers = confirmingOpponents(view, table)
  return (
    <>
      <Text
        preset="heading"
        testID="my-table-number"
        tx="events:table"
        txOptions={{ table: table.table }}
      />
      <Text
        weight="medium"
        text={
          bye ? translate("events:bye") : formatList(opponents.map((id) => playerName(view, id)))
        }
      />
      {bye ? null : <Text size="xs" testID="my-table-result" text={myResultText(view, table)} />}
      {reportedByMe && !view.isOrganizer && confirmers > 0 ? (
        <Text
          size="xs"
          tone="dim"
          tx="events:waitingForConfirm"
          txOptions={{ count: confirmers }}
        />
      ) : null}
      <View style={themed($actions)}>
        {onStartMatch && !bye && view.status === "active" && table.result === null ? (
          <Button
            testID="start-match-button"
            tx="events:startMatch"
            style={$action}
            onPress={() => onStartMatch(table)}
          />
        ) : null}
        {canReport(view, table) ? (
          <Button
            testID="report-button"
            tx={table.result ? "events:changeReport" : "events:report"}
            disabled={busy}
            style={$action}
            onPress={() => onEdit(table.id)}
          />
        ) : null}
      </View>
      {canConfirm(view, table) && !reportedByMe ? (
        <Button
          testID="confirm-button"
          preset={view.isOrganizer ? undefined : "primary"}
          disabled={busy}
          tx="events:confirm"
          onPress={() => onConfirm(table)}
        />
      ) : null}
    </>
  )
}

function TableRow({
  view,
  table,
  onPress,
}: {
  view: EventView
  table: EventTableView
  onPress?: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <TouchableOpacity
      testID={`table-${table.table}`}
      accessibilityRole="button"
      disabled={!onPress}
      activeOpacity={0.75}
      style={themed($row)}
      onPress={onPress}
    >
      <Text size="xs" weight="bold" style={themed($tableNumber)} text={table.table} />
      <Text style={$grow} numberOfLines={2} text={tablePlayers(view, table)} />
      <Text
        size="xs"
        tone={table.status === "open" ? "dim" : undefined}
        text={
          table.result
            ? joinParts([
                resultText(view, table),
                table.status === "reported" && translate("events:tableStatus.reported"),
              ])
            : translate("events:tableStatus.open")
        }
      />
    </TouchableOpacity>
  )
}

function PlayersHeader({
  view,
  source,
  busy,
  run,
  nearby,
  showStoreScreen,
  onOpenPage,
}: {
  view: EventView
  source: EventSource
  busy: boolean
  run: (command: () => Promise<void>) => Promise<boolean>
  nearby: boolean
  showStoreScreen: boolean
  onOpenPage?: () => void
}) {
  const { themed } = useAppTheme()
  const [guest, setGuest] = useState("")
  async function addGuest() {
    const name = guest.trim()
    if (busy || !name) return
    if (await run(() => source.addGuest(name))) setGuest("")
  }
  const [rounds, setRounds] = useState<number>()
  const [minutes, setMinutes] = useState<number>()
  const managing = managesPlayers(view)
  const active = view.players.filter((player) => !player.dropped).length
  const cloud = readPublicCloudConfig()
  const paired = view.structure !== "open"
  const displayUrl =
    paired && showStoreScreen && cloud.configured
      ? eventDisplayUrl(cloud.value.inviteOrigin, view.code)
      : null
  return (
    <>
      {managing ? (
        <>
          <InviteCard qrPayload={buildEventQrPayload(view.code, nearby)} manualCode={view.code} />
          {onOpenPage ? (
            <Button testID="event-page-button" tx="events:page.open" onPress={onOpenPage} />
          ) : null}
          {displayUrl ? (
            <View style={themed($section)}>
              <Text preset="formLabel" tx="events:storeScreen" />
              <Text testID="store-screen-url" selectable text={displayUrl} />
            </View>
          ) : null}
          <View style={themed($section)}>
            <TextField
              testID="guest-name-input"
              labelTx="events:guestName"
              value={guest}
              maxLength={24}
              returnKeyType="done"
              submitBehavior="submit"
              onChangeText={setGuest}
              onSubmitEditing={() => void addGuest()}
            />
            <Button
              testID="add-guest-button"
              tx="events:addGuest"
              LeftAccessory={PlusAccessory}
              disabled={busy || !guest.trim()}
              onPress={() => void addGuest()}
            />
          </View>
          {paired ? (
            <View style={themed($section)}>
              <ValueField
                testID="planned-rounds"
                label={translate("events:settings.rounds")}
                value={rounds ?? view.plannedRounds}
                min={Math.max(1, view.round)}
                max={MAX_EVENT_ROUNDS}
                onChange={async (plannedRounds) => {
                  setRounds(plannedRounds)
                  if (!(await run(() => source.update({ plannedRounds })))) setRounds(undefined)
                }}
              />
              {view.structure === "swiss" && active >= 2 ? (
                <Text
                  size="xs"
                  text={translate("events:settings.suggested", {
                    count: active,
                    rounds: suggestedSwissRounds(active),
                  })}
                />
              ) : null}
              <ValueField
                testID="round-minutes"
                label={translate("events:settings.roundMinutes")}
                value={minutes ?? view.roundMinutes}
                min={MIN_ROUND_MINUTES}
                max={MAX_ROUND_MINUTES}
                step={5}
                onChange={async (roundMinutes) => {
                  setMinutes(roundMinutes)
                  if (!(await run(() => source.update({ roundMinutes })))) setMinutes(undefined)
                }}
              />
            </View>
          ) : null}
        </>
      ) : null}
      <SectionHeader label={translate("events:tabs.players")} count={active} />
    </>
  )
}

function PlayerRow({
  player,
  managing,
  busy,
  onToggleDrop,
}: {
  player: EventPlayer
  managing: boolean
  busy: boolean
  onToggleDrop: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <View testID={`player-${player.id}`} style={themed($row)}>
      <Text style={$grow} numberOfLines={1} text={player.name} />
      {player.guest || player.dropped ? (
        <Text
          size="xs"
          tone="dim"
          text={joinParts([
            player.guest && translate("events:guest"),
            player.dropped && translate("events:dropped"),
          ])}
        />
      ) : null}
      {managing ? (
        <TextAction
          testID={`${player.dropped ? "undrop" : "drop"}-${player.id}`}
          tx={player.dropped ? "events:undrop" : "events:drop.action"}
          disabled={busy}
          onPress={onToggleDrop}
        />
      ) : null}
    </View>
  )
}

function StandingsHeader({ view, empty }: { view: EventView; empty: boolean }) {
  const { themed } = useAppTheme()
  const tiebreaker = firstTiebreaker(view.system)
  if (empty) return <Text tone="dim" tx="events:standings.empty" txOptions={{ round: 1 }} />
  return (
    <View testID="standings" style={themed($row)}>
      <Text preset="sectionLabel" style={$rank} tx="events:standings.rank" />
      <Text preset="sectionLabel" style={$grow} tx="events:standings.player" />
      <TrailingNumber
        adjustsFontSizeToFit
        preset="sectionLabel"
        value={translate("events:standings.points")}
      />
      <TrailingNumber
        adjustsFontSizeToFit
        preset="sectionLabel"
        value={translate("events:standings.record")}
      />
      {tiebreaker ? (
        <TrailingNumber
          adjustsFontSizeToFit
          preset="sectionLabel"
          value={translate(`events:tiebreaker.${tiebreaker}`)}
        />
      ) : null}
    </View>
  )
}

function StandingRow({ view, standing }: { view: EventView; standing: PlayerStanding }) {
  const { themed } = useAppTheme()
  const tiebreaker = firstTiebreaker(view.system)
  return (
    <View testID={`standing-${standing.playerId}`} style={themed($row)}>
      <Text size="xs" style={$rank} text={standing.rank} />
      <Text size="xs" style={$grow} numberOfLines={1} text={playerName(view, standing.playerId)} />
      <TrailingNumber adjustsFontSizeToFit size="xs" weight="bold" value={standing.points} />
      <TrailingNumber
        adjustsFontSizeToFit
        size="xs"
        value={formatRecord(standing.wins, standing.losses, standing.draws)}
      />
      {tiebreaker ? (
        <TrailingNumber
          adjustsFontSizeToFit
          size="xs"
          value={percent(standing.tiebreakers[0] ?? 0)}
        />
      ) : null}
    </View>
  )
}

const $tableNumber: ThemedStyle<TextStyle> = () => ({ width: 28 })
const $rank: TextStyle = { width: 28, fontVariant: ["tabular-nums"] }
