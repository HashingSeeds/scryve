import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react"
import type { LayoutChangeEvent, StyleProp, ViewStyle } from "react-native"
import { Platform, StyleSheet, useWindowDimensions, View } from "react-native"
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  useAnimatedStyle,
} from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { BoardLayoutEpochContext } from "@/devtools/perfMetrics"
import { useSeatCommanders } from "@/features/decks/seatCommander"
import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import type { CommanderDamagePort } from "@/features/game/commanderWho"
import type { DiceSeatChip, DiceTool, MulliganAction } from "@/features/game/dice"
import { PARTNER_COMMANDER } from "@/features/game/domain"
import { type PlayerGridLayoutVariant, type SeatOrder } from "@/features/game/playerLayouts"
import { playSystemRules, type PlaySystemId } from "@/features/game/playSystems"
import type { TableRuntime } from "@/features/game/tableRuntime"
import { opposingTeamTotals } from "@/features/game/teams"
import type {
  CommanderBoardPlayer,
  CommanderSlot,
  GamePlayer,
  LifeDelta,
  PlayerId,
} from "@/features/game/types"
import { useCommanderWho } from "@/features/game/useCommanderWho"
import type { useGameBoardOrientation } from "@/features/game/useGameBoardOrientation"
import type { PhoneHint } from "@/features/game/usePhoneHint"
import { tableItemRulesOf } from "@/features/rules/gameRules"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"
import { useStableCallbacks } from "@/utils/useStableCallbacks"
import { useTopEdgeBand } from "@/utils/useTopEdgeBand"

import { useBoardCornerRadii } from "./boardCorners"
import { commanderBoardSeats } from "./commanderDamageLayout"
import { CommanderFling } from "./CommanderFling"
import {
  DefenderPickerOverlay,
  type DefenderPicker,
  type DefenderPickerSeat,
  type LifeCardWho,
} from "./CommanderMarks"
import { CommanderTable } from "./CommanderTable"
import { TABLE_PAD, type TablePoint } from "./commanderTableLayout"
import { counterOutReason, seatTableState, type SeatRoll } from "./CounterChips"
import {
  CounterNameHostContext,
  CounterNameOpenContext,
  useCounterNameBoard,
} from "./CounterNamePanel"
import type { LifeCardDice } from "./DiceSeatOverlay"
import { EdgeTabsShownContext } from "./EdgeTabs"
import { LifeCard, type LifeCardOut } from "./LifeCard"
import type { PlantedCommanderAttack } from "./LifeControls"
import {
  COMPACT_LIFE_GLYPH_LINE_HEIGHT,
  COMPACT_LIFE_TARGET_SIZE,
  getLifeFontSizeThatFits,
  clearOfCutout,
  getLifeTargetTextSpace,
  LIFE_GLYPH_LINE_HEIGHT,
  LIFE_TARGET_SIZE,
  TUCKS_INTO_SCREEN_CORNERS,
  type LifeCardContentInsets,
  type LifeCardContentRotation,
  type LifeCardEdge,
  type LifeCardMenuCorner,
  type LifeCardMenuEdge,
  type SeatNameSpot,
} from "./playerCardTypes"
import {
  boardInsetsFor,
  getPlayerGridLayout,
  getPlayerGridRowFlex,
  getPlayerGridRows,
  homeEdgeFor,
  seatFrames,
} from "./playerGridLayout"
import { PokemonSeatCard } from "./pokemon/PokemonSeatCard"
import { SeatPanel, type SeatPanelContent } from "./SeatPanel"
import { panelBoxes, teamPanelCompact } from "./teamGridGeometry"
import type { TeamHead } from "./TeamZone"
import { usePlayerGridLayout } from "./usePlayerGridLayout"
import { outReason, type OutReason, type OutState } from "../../convex/lib/outReason"
import type { CornerRadii } from "../../modules/display-corners"

export interface CommanderDamageGridBinding {
  incomingFor: (playerId: PlayerId, commander?: CommanderSlot) => Record<PlayerId, number>
  lethal: number
  /** why: the table's corrections and a labeled − both go through this commit, which moves life with the damage. */
  commit: CommanderDamagePort["commit"]
  /** why: a connected game corrects commander damage only for seats this device may act for, while connected. */
  canAdjust?: (from: PlayerId) => boolean
  /** why: a labeled − is written for the attacker or the defender, and queues while offline like the − itself. */
  canLabel?: (playerId: PlayerId) => boolean
  singleCommander?: boolean
}

function strongerCommander(
  first: Record<PlayerId, number>,
  partner: Record<PlayerId, number>,
): Record<PlayerId, number> {
  const incoming = { ...first }
  for (const [playerId, total] of Object.entries(partner) as [PlayerId, number][])
    incoming[playerId] = Math.max(incoming[playerId] ?? 0, total)
  return incoming
}

/** why: a seat hit by both partners of one attacker reads each partner's total, since lethal counts per commander. */
function partnerTotals(first: Record<PlayerId, number>, partner: Record<PlayerId, number>) {
  const split: Record<PlayerId, readonly number[]> = {}
  for (const [playerId, total] of Object.entries(partner) as [PlayerId, number][])
    if (total > 0) split[playerId] = [first[playerId] ?? 0, total]
  return split
}

export interface DiceGridBinding {
  seatFor: (player: GamePlayer) => LifeCardDice["view"]
  chipsFor: (player: GamePlayer) => readonly DiceSeatChip[]
  onPressSeat: (player: GamePlayer) => void
  onChoose: (player: GamePlayer, order: "first" | "second") => void
  onPressChip: (player: GamePlayer, chip: DiceSeatChip) => void
  onClearRoll?: (player: GamePlayer) => void
  onSkip?: () => void
  onMulligan?: (action: MulliganAction) => void
  bag?: {
    tools: readonly DiceTool[]
    rollFor: (player: GamePlayer, tool: DiceTool, options?: { immediate?: boolean }) => void
    openPlane?: (player: GamePlayer) => void
  }
}

function lifeCardOut(
  reason: OutReason,
  players: readonly GamePlayer[],
  system: PlaySystemId | undefined,
  table: TableRuntime | undefined,
): LifeCardOut {
  switch (reason.cause) {
    case "life":
      return {
        cause: "life",
        reason: translate(`board:lifeCard.outOn.${playSystemRules(system).id}`),
      }
    case "counter":
      return {
        cause: "counter",
        counterId: reason.counterId,
        amount: reason.value,
        reason: counterOutReason({
          id: reason.counterId,
          label:
            table?.tableRules.counters.find(({ id }) => id === reason.counterId)?.label ??
            reason.counterId,
        }),
      }
    case "commanderDamage": {
      const attacker = players.find(({ id }) => id === reason.fromPlayerId)
      return {
        cause: "commanderDamage",
        amount: reason.total,
        attacker: attacker && {
          shape: attacker.shape,
          seatNumber: players.indexOf(attacker) + 1,
        },
        reason: attacker
          ? translate("board:lifeCard.outFrom", { total: reason.total, name: attacker.name })
          : translate("board:outReason.commanderDamage"),
      }
    }
  }
}

function seatOwnership(
  player: GamePlayer,
  {
    isPlayerOwned,
    isPlayerDisabled,
    disabled,
  }: Pick<PlayerGridProps, "isPlayerOwned" | "isPlayerDisabled" | "disabled">,
) {
  if (isPlayerOwned) return isPlayerOwned(player) ? "owned" : "unowned"
  if (disabled) return "disabled"
  if (isPlayerDisabled) return isPlayerDisabled(player) ? "unowned" : "owned"
  return undefined
}

function seatDiceFor(
  dice: DiceGridBinding | undefined,
  player: GamePlayer,
  stable: ReturnType<typeof useStableCallbacks>,
): LifeCardDice | undefined {
  if (!dice) return undefined
  const { bag } = dice
  return {
    view: dice.seatFor(player),
    chips: dice.chipsFor(player),
    onPress: stable(`dice:${player.id}`, () => dice.onPressSeat(player)),
    bag: bag && {
      tools: bag.tools,
      rollFor: stable(
        `dice-roll:${player.id}`,
        (tool: DiceTool, options?: { immediate?: boolean }) => bag.rollFor(player, tool, options),
      ),
      ...(bag.openPlane
        ? { openPlane: stable(`open-plane:${player.id}`, () => bag.openPlane?.(player)) }
        : {}),
    },
    onChoose: stable(`dice-choose:${player.id}`, (order: "first" | "second") =>
      dice.onChoose(player, order),
    ),
    onPressChip: stable(`dice-chip:${player.id}`, (chip: DiceSeatChip) =>
      dice.onPressChip(player, chip),
    ),
    ...(dice.onClearRoll
      ? { onClearRoll: stable(`dice-clear:${player.id}`, () => dice.onClearRoll?.(player)) }
      : {}),
    ...(dice.onSkip ? { onSkip: stable("dice-skip", () => dice.onSkip?.()) } : {}),
    ...(dice.onMulligan
      ? {
          onMulligan: stable(`dice-mulligan:${player.id}`, (action: MulliganAction) =>
            dice.onMulligan?.(action),
          ),
        }
      : {}),
  }
}

function teamDiceFor(
  dice: DiceGridBinding | undefined,
  lead: GamePlayer,
  teammate: GamePlayer,
  stable: ReturnType<typeof useStableCallbacks>,
): LifeCardDice | undefined {
  if (!dice) return undefined
  const acts = (player: GamePlayer) =>
    dice
      .chipsFor(player)
      .some((chip) => chip.kind === "claim" || (chip.kind === "turn" && !!chip.state.beside))
  const actor = !acts(lead) && acts(teammate) ? teammate : lead
  const other = actor === lead ? teammate : lead
  const viewer = dice.seatFor(actor) === undefined && dice.seatFor(other) ? other : actor
  return {
    view: dice.seatFor(viewer),
    chips: dice.chipsFor(actor).filter((chip) => chip.kind !== "roll"),
    onPress: stable(`dice:${viewer.id}`, () => dice.onPressSeat(viewer)),
    onChoose: stable(`dice-choose:${viewer.id}`, (order: "first" | "second") =>
      dice.onChoose(viewer, order),
    ),
    onPressChip: stable(`dice-chip:${lead.id}`, (chip: DiceSeatChip) =>
      dice.onPressChip(actor, chip),
    ),
    ...(dice.onSkip ? { onSkip: stable("dice-skip", () => dice.onSkip?.()) } : {}),
  }
}

function teamHeadRollFor(
  dice: DiceGridBinding | undefined,
  player: GamePlayer,
  editable: boolean,
  stable: ReturnType<typeof useStableCallbacks>,
): SeatRoll | undefined {
  if (!dice) return undefined
  const rollChip = dice
    .chipsFor(player)
    .find((chip): chip is Extract<DiceSeatChip, { kind: "roll" }> => chip.kind === "roll")
  if (!rollChip) return undefined
  const { bag } = dice
  return {
    roll: rollChip.roll,
    history: rollChip.history?.length ? rollChip.history : [rollChip.roll],
    editable,
    onReroll: bag
      ? stable(`dice-roll:${player.id}`, (tool: DiceTool, options?: { immediate?: boolean }) =>
          bag.rollFor(player, tool, options),
        )
      : stable(`dice-roll-chip:${player.id}`, () => dice.onPressChip(player, rollChip)),
    onClear: dice.onClearRoll
      ? stable(`dice-clear:${player.id}`, () => dice.onClearRoll?.(player))
      : stable(`dice-clear-chip:${player.id}`, () => dice.onPressChip(player, rollChip)),
  }
}

export interface PlayerGridProps {
  players: GamePlayer[]
  boardOrientation?: Omit<ReturnType<typeof useGameBoardOrientation>, "frameRef" | "nativeFrame"> &
    Partial<Pick<ReturnType<typeof useGameBoardOrientation>, "nativeFrame">> & {
      insets?: LifeCardContentInsets
      homeEdge?: LifeCardEdge
      homeInset?: number
      touchRotation?: number
    }
  system?: PlaySystemId
  layoutVariant?: PlayerGridLayoutVariant
  seatOrder?: SeatOrder
  disabled?: boolean
  /** why: dims and locks the whole grid as one layer, so a menu over the board re-renders no seat. */
  covered?: boolean
  isPlayerDisabled?: (player: GamePlayer) => boolean
  isPlayerOwned?: (player: GamePlayer) => boolean
  getStaleSince?: (player: GamePlayer) => number | undefined
  /** why: only decks the signed-in user owns can be read, so screens return a version only for seats they control. */
  getSeatDeck?: (player: GamePlayer) => SeatDeck | undefined
  outState?: OutState
  isPlayerFoil?: (player: GamePlayer) => boolean
  commanderDamage?: CommanderDamageGridBinding
  table?: TableRuntime
  dice?: DiceGridBinding
  onOpenRule?: (ruleId: string) => void
  seatPanel?: {
    contentFor: (player: GamePlayer) => SeatPanelContent | undefined
    hint: PhoneHint
    openWhenReady?: PlayerId
  }
  onPlayStart?: () => void
  onChange: (playerId: PlayerId, delta: LifeDelta) => void
  style?: StyleProp<ViewStyle>
  teams?: readonly (readonly string[])[]
}

export function PlayerGrid({
  players,
  boardOrientation,
  system,
  layoutVariant = "auto",
  seatOrder,
  disabled,
  covered,
  isPlayerDisabled,
  isPlayerOwned,
  getStaleSince,
  getSeatDeck,
  outState,
  isPlayerFoil,
  commanderDamage,
  table,
  dice,
  onOpenRule,
  seatPanel,
  onPlayStart,
  onChange,
  style,
  teams,
}: PlayerGridProps) {
  const dimensions = useWindowDimensions()
  const frame = useRef<View>(null)
  // why: on web, aria-hidden and pointerEvents leave seat buttons in the Tab order; inert removes them.
  useEffect(() => {
    if (Platform.OS === "web" && frame.current && "inert" in frame.current)
      frame.current.inert = !!covered
  }, [covered])
  const boardRotation = boardOrientation?.rotation ?? 0
  const { width, height, fontScale } = boardOrientation ?? dimensions
  const nativeFrame = boardOrientation?.nativeFrame
  const nativeBoardStyle = useAnimatedStyle(() => {
    if (!boardOrientation) return {}
    const frame = nativeFrame?.value ?? {
      width: boardOrientation.screenWidth,
      height: boardOrientation.screenHeight,
      rotation: boardRotation,
    }
    const width = Math.min(frame.width, frame.height)
    const height = Math.max(frame.width, frame.height)
    return {
      width,
      height,
      left: (frame.width - width) / 2,
      top: (frame.height - height) / 2,
      transform: [{ rotate: `${frame.rotation}deg` }],
    }
  })
  const screenInsets = useSafeAreaInsets()
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const screenTopEdgeBand = useTopEdgeBand()
  const topEdgeBand = boardRotation === 0 ? screenTopEdgeBand : 0
  const [board, setBoard] = useState({ width: 0, height: 0 })
  const stable = useStableCallbacks()
  const systemId = playSystemRules(system).id
  const tableItemRules = tableItemRulesOf(system)
  const cellCount = teams?.length ?? players.length
  const layout = usePlayerGridLayout({
    playerCount: cellCount,
    width,
    height,
    fontScale,
    layoutVariant,
    teamBoard: !!teams,
  })
  const cellSize = getCellSize({
    board: { width: board.width, height: board.height - topEdgeBand },
    layout,
    gap: spacing.xxs,
  })
  const compact = teams ? teamPanelCompact(layout, teams.length) : layout.compact
  const lifeTargetSize = compact ? COMPACT_LIFE_TARGET_SIZE : LIFE_TARGET_SIZE
  const sidewaysGlyphReserve =
    2 * ((compact ? COMPACT_LIFE_GLYPH_LINE_HEIGHT : LIFE_GLYPH_LINE_HEIGHT) + spacing.xs)
  const lifeFontSizeFor = useCallback(
    (digits: number) =>
      getLifeFontSize({
        cellWidth: cellSize.cellWidth,
        cellHeight: cellSize.cellHeight,
        digits,
        fontScale,
        targetSize: lifeTargetSize,
        sidewaysGlyphReserve,
      }),
    [cellSize.cellWidth, cellSize.cellHeight, fontScale, lifeTargetSize, sidewaysGlyphReserve],
  )

  function measureBoard(event: LayoutChangeEvent) {
    const { width: boardWidth, height: boardHeight } = event.nativeEvent.layout
    setBoard((current) =>
      current.width === boardWidth && current.height === boardHeight
        ? current
        : { width: boardWidth, height: boardHeight },
    )
  }

  const tabsShown = useContext(EdgeTabsShownContext)
  const homeEdge = boardOrientation?.homeEdge ?? homeEdgeFor(-boardRotation)
  const { insets, rows: frames } = seatFrames({
    playerCount: cellCount,
    layout,
    boardSize: { width, height },
    measuredGrid: board,
    topEdgeBand,
    gap: spacing.xxs,
    insets: boardOrientation?.insets ?? boardInsetsFor(screenInsets, boardRotation),
    homeEdge,
    homeInset: boardOrientation?.homeInset,
    tabsShown,
  })
  const rows = getPlayerGridRows(cellCount, layout)
  const safeTop = Math.max(topEdgeBand, insets.top)
  const area = { x: 0, y: topEdgeBand, width: board.width, height: board.height - topEdgeBand }
  const safe = {
    x: insets.left,
    y: safeTop,
    width: board.width - insets.left - insets.right,
    height: board.height - safeTop - insets.bottom,
  }
  const nameBoard = useCounterNameBoard({ area, safe })
  const [openPanel, setOpenPanel] = useState<{
    playerId: PlayerId
    name: SeatNameSpot
    toPhone?: boolean
  }>()
  const [openTable, setOpenTable] = useState<{ playerId: PlayerId; grid: TablePoint }>()
  const [attack, setAttack] = useState<
    | { kind: "picking"; attacker: PlayerId; commander: CommanderSlot }
    | {
        kind: "planted"
        attacker: PlayerId
        commander: CommanderSlot
        defender: PlayerId
        /** why: this pair's damage when the attack began, so a + takes back only what the attack added, even after an undo. */
        damageBefore: number
        throwId: number
        flying: boolean
      }
  >()
  const [pendingOpen, setPendingOpen] = useState(seatPanel?.openWhenReady)
  const reportOpen = useContext(CounterNameOpenContext)
  const openIndex = players.findIndex(({ id }) => id === openPanel?.playerId)
  const openContent = openIndex < 0 ? undefined : seatPanel?.contentFor(players[openIndex])
  if (openPanel && !openContent) setOpenPanel(undefined)
  // why: an open commander table or target picker can sit over the menu pentagon, so the menu steps aside as it does for the seat panel.
  const panelOpen = !!openContent || !!openTable || attack?.kind === "picking"
  useEffect(() => {
    if (!panelOpen) return
    reportOpen?.(true)
    return () => reportOpen?.(false)
  }, [panelOpen, reportOpen])
  const playerIndexOf = new Map<string, number>(players.map(({ id }, index) => [id, index]))
  const teamIndexes = (teams ?? []).map(([first, second]): readonly [number, number] => [
    playerIndexOf.get(first) ?? 0,
    playerIndexOf.get(second) ?? 0,
  ])
  const rowFlexes = rows.map((row) => getPlayerGridRowFlex(row, layout))
  const displayRadii = useBoardCornerRadii()
  const seatAt = teams ? teamIndexes.map(([lead]) => lead) : seatOrder
  const seatedRows = rows.map((row) =>
    row.map((slot) => (slot === null ? null : (seatAt?.[slot] ?? slot))),
  )
  const panelBoxMap = teams ? panelBoxes(rows, rowFlexes) : undefined
  const zoneLifeFontSizeFor = (slot: number) =>
    stable(`zone-font:${slot}`, (digits: number) => {
      const box = panelBoxMap?.get(slot)
      if (!box) return undefined
      return getLifeFontSize({
        cellWidth: (box.x1 - box.x0) * board.width,
        cellHeight: (box.y1 - box.y0) * (board.height - topEdgeBand),
        digits,
        fontScale,
        targetSize: lifeTargetSize,
        sidewaysGlyphReserve,
      })
    })
  const boardSeats = commanderDamage
    ? commanderBoardSeats(
        seatedRows,
        players.map(({ id }) => id),
      )
    : null
  const commanderWho = useCommanderWho(onChange, commanderDamage?.commit)
  const asking = commanderDamage ? commanderWho.who : undefined
  const armed = commanderDamage ? commanderWho.armed : undefined
  const nextPlantId = useRef(0)
  const attackAttackerIndex = attack ? players.findIndex(({ id }) => id === attack.attacker) : -1
  const attackAttacker = attackAttackerIndex >= 0 ? players[attackAttackerIndex] : undefined
  const attackCommanders = useSeatCommanders(attackAttacker && getSeatDeck?.(attackAttacker))
  const attackDamage =
    attack?.kind === "planted" ? damageOf(attack, attack.defender) - attack.damageBefore : 0
  // why: two taps can land before a render, so each + counts from the last tap's remainder rather than the rendered one.
  const takeBackLeft = useRef(0)
  // why: another device can add damage to the same pair, which this attack must not take back.
  const attackHits = useRef(0)
  useLayoutEffect(() => {
    takeBackLeft.current = Math.max(Math.min(attackDamage, attackHits.current), 0)
  })
  const attackPower = attack ? attackCommanders[attack.commander ? 1 : 0]?.power : undefined
  if (
    attack &&
    (!commanderDamage ||
      teams ||
      attackAttackerIndex < 0 ||
      (outState && outReason(outState, attack.attacker)) ||
      (attack.kind === "planted" &&
        (!players.some(({ id }) => id === attack.defender) ||
          (outState && outReason(outState, attack.defender)))))
  ) {
    setAttack(undefined)
  }
  const teamOf = (id: PlayerId) =>
    teamIndexes.find((members) => members.some((member) => players[member]?.id === id))
  function damageOf(
    { attacker, commander }: { attacker: PlayerId; commander: CommanderSlot },
    defender: PlayerId,
  ) {
    return commanderDamage?.incomingFor(defender, commander)[attacker] ?? 0
  }
  function hitPlanted(amount: number) {
    if (attack?.kind !== "planted") return
    takeBackLeft.current += amount
    attackHits.current += amount
    commanderDamage?.commit(attack.attacker, [
      {
        toPlayerId: attack.defender,
        ...(attack.commander ? { commander: attack.commander } : {}),
        delta: amount,
      },
    ])
  }
  /** why: whether `from` can have dealt a change to `to`, whose total is `life`. A connected game writes the hit for the attacker or the defender, either head on a 2HG team, so it counts only when this device holds one of them. */
  function canHit(from: PlayerId, to: PlayerId, life: PlayerId) {
    if (!commanderDamage || from === to || from === life) return false
    if (teams && teamOf(from) === teamOf(to)) return false
    if (outState && outReason(outState, from)) return false
    const { canLabel } = commanderDamage
    return !canLabel || [from, to, life].some(canLabel)
  }
  /** why: while a − waits, every opponent who could have dealt it wakes. With nothing waiting, tapping an attacker's mark opens a defender picker right over that mark; picking a defender throws the sword to their − button. */
  function whoFor(attacker: GamePlayer): LifeCardWho | undefined {
    if (!commanderDamage) return undefined
    if (outState && outReason(outState, attacker.id)) return undefined
    const relabels = !!asking && (!armed || !!asking.label) && attacker.id !== armed?.from
    if (relabels && !canHit(attacker.id, asking.to, asking.life)) return undefined
    const label = asking?.label ?? armed
    return {
      ...(label?.from === attacker.id
        ? { chosen: { commander: label.commander, armed: armed?.from === attacker.id } }
        : {}),
      elsewhere: !!label && label.from !== attacker.id,
      idle: !asking && !armed,
      singleCommander: !!commanderDamage.singleCommander || !!teams,
      window: commanderWho.window,
      onPress: stable(`who:${attacker.id}`, (commander: CommanderSlot) => {
        if (!asking && !armed && !teams) {
          setAttack((current) =>
            current?.kind === "picking" &&
            current.attacker === attacker.id &&
            current.commander === commander
              ? undefined
              : { kind: "picking", attacker: attacker.id, commander },
          )
          return
        }
        commanderWho.dispatch({
          type: "mark",
          from: attacker.id,
          commander,
          hits: (to, life) => canHit(attacker.id, to, life),
        })
      }),
    }
  }
  const armedHits = commanderDamage && armed ? commanderWho.hits : undefined
  const flightAttacker = armedHits?.length ? armed : asking?.label
  const thrower = flightAttacker ? players.findIndex(({ id }) => id === flightAttacker.from) : -1
  const teamColor = (index: number) =>
    players[teamIndexes.find((team) => team.includes(index))?.[0] ?? index].color
  // why: an armed attacker's seat ink, which outlines each − it can hit, so the − reads as the mark's target.
  const armedIndex = armed ? players.findIndex(({ id }) => id === armed.from) : -1
  const armedInk =
    commanderDamage && armedIndex >= 0 ? accessibleForeground(teamColor(armedIndex)) : undefined
  const commanderPlayers = players.map(
    ({ id, name, shape, partners }, index): CommanderBoardPlayer => ({
      id,
      name,
      color: teamColor(index),
      shape,
      partners,
    }),
  )

  function seatCard(
    index: number,
    place: SeatPlace,
    zone?: {
      members: readonly [number, number]
      heads: readonly [TeamHead, TeamHead]
      shared: readonly string[]
    },
  ) {
    const player = players[index]
    const seatNumber = index + 1
    const team = zone?.members.map((member) => players[member])
    const ownershipOf = (seat: GamePlayer) =>
      seatOwnership(seat, { isPlayerOwned, isPlayerDisabled, disabled })
    const actor =
      team?.find((member) => {
        const held = ownershipOf(member)
        return held === undefined || held === "owned"
      }) ?? player
    const playerDisabled = Boolean(isPlayerDisabled?.(actor))
    const { contentRotation, screenEdges } = place
    const ownership = ownershipOf(actor)
    const out = outState && outReason(outState, player.id)
    const teammate = team?.find(({ id }) => id !== player.id)
    const owner = player
    const seatDice = teammate
      ? teamDiceFor(dice, player, teammate, stable)
      : seatDiceFor(dice, player, stable)
    const fullTable = seatTableState(table, player.id)
    const seatTable =
      fullTable && teammate
        ? {
            ...fullTable,
            rules: {
              ...fullTable.rules,
              counters: fullTable.rules.counters.filter(({ shared }) => shared),
              designations: [],
              customCounters: undefined,
            },
            held: [],
          }
        : fullTable
    const {
      first: firstIncoming,
      partner: partnerIncoming,
      seats: commanderSeats,
    } = commanderView(owner)
    const staleSince =
      teammate && getStaleSince?.(teammate) === undefined ? undefined : getStaleSince?.(player)
    const panel = zone ? undefined : seatPanel?.contentFor(player)
    if (table?.tableRules.pokemon) {
      return (
        <PokemonSeatCard
          playerId={player.id}
          playerName={player.name}
          seatNumber={seatNumber}
          shape={player.shape}
          foil={isPlayerFoil?.(player)}
          prizes={player.life}
          color={player.color}
          compact={compact}
          contentRotation={contentRotation}
          contentInsets={place.contentInsets}
          screenEdges={TUCKS_INTO_SCREEN_CORNERS ? screenEdges : undefined}
          menuCorner={place.menuCorner}
          menuEdgeCenter={place.menuEdgeCenter}
          disabled={disabled || playerDisabled}
          ownership={ownership}
          staleSince={getStaleSince?.(player)}
          deck={getSeatDeck?.(player)}
          opponents={players
            .filter(({ id }) => id !== player.id)
            .map(({ id, name }) => ({ id, name }))}
          table={table}
          dice={seatDice}
          onChangePrizes={stable(`change:${player.id}`, (delta: LifeDelta) =>
            onChange(player.id, delta),
          )}
          onPlayStart={onPlayStart && stable("playStart", onPlayStart)}
          style={place.style}
        />
      )
    }
    return (
      <LifeCard
        playerId={player.id}
        playerName={
          teammate
            ? translate("board:teams.name", { first: player.name, second: teammate.name })
            : player.name
        }
        seatNumber={seatNumber}
        shape={owner.shape}
        foil={!teammate && isPlayerFoil?.(player)}
        life={player.life}
        color={teamColor(index)}
        team={zone && { heads: zone.heads, shared: zone.shared }}
        compact={compact}
        contentRotation={contentRotation}
        boardRotation={boardOrientation?.touchRotation ?? boardRotation}
        contentInsets={place.contentInsets}
        screenEdges={TUCKS_INTO_SCREEN_CORNERS ? screenEdges : undefined}
        menuCorner={place.menuCorner}
        menuEdgeCenter={place.menuEdgeCenter}
        lifeFontSizeFor={place.lifeFontSizeFor ?? lifeFontSizeFor}
        system={system}
        disabled={disabled || playerDisabled}
        ownership={ownership}
        staleSince={staleSince}
        out={out && lifeCardOut(out, players, system, table)}
        commanderDamage={
          commanderDamage && commanderSeats
            ? {
                ownerPlayerId: owner.id,
                players: commanderPlayers,
                seats: commanderSeats,
                incoming: strongerCommander(firstIncoming, partnerIncoming),
                split: teams ? {} : partnerTotals(firstIncoming, partnerIncoming),
                lethal: commanderDamage.lethal,
                who: teams ? undefined : whoFor(player),
                asking: asking?.to === player.id || !!armedHits?.some(({ to }) => to === player.id),
                armedInk:
                  armed && armedInk && canHit(armed.from, player.id, actor.id)
                    ? armedInk
                    : undefined,
                plantedAttack:
                  !teams &&
                  attack?.kind === "planted" &&
                  attack.defender === player.id &&
                  attackAttackerIndex >= 0
                    ? ({
                        attackerColor: teamColor(attackAttackerIndex),
                        power: attackPower,
                        flying: attack.flying,
                        onHit: stable(`plant-hit:${player.id}`, hitPlanted),
                        onDismiss: stable(`plant-dismiss:${player.id}`, () => setAttack(undefined)),
                      } satisfies PlantedCommanderAttack)
                    : undefined,
                deck: getSeatDeck?.(player),
                partners: player.partners,
                onOpenTable: stable(`table:${player.id}`, (grid: TablePoint) =>
                  setOpenTable({ playerId: player.id, grid }),
                ),
              }
            : undefined
        }
        seatTable={
          table && seatTable
            ? {
                ...seatTable,
                editable: !(disabled || playerDisabled),
                adjustCounter: stable(
                  `seat-counter:${actor.id}`,
                  (counterId: string, delta: number) =>
                    table.adjustCounter(actor.id, counterId, delta),
                ),
                takeDesignation: stable(`take:${player.id}`, (designationId: string) =>
                  table.takeDesignation(player.id, designationId),
                ),
                releaseDesignation: stable(`release:${player.id}`, (designationId: string) =>
                  table.releaseDesignation(player.id, designationId),
                ),
                ...(tableItemRules && onOpenRule
                  ? { tableItemRules, openRule: stable("openRule", onOpenRule) }
                  : {}),
              }
            : undefined
        }
        dice={seatDice}
        onPressName={panel && openPanelFor(player.id, !!panel.phone)}
        pressNameNow={!!panel?.phone && pendingOpen === player.id}
        phoneHint={
          panel && panel.phone?.kind !== "held" && seatPanel?.hint !== "gone"
            ? seatPanel?.hint
            : undefined
        }
        onPhone={panel?.phone?.kind === "held"}
        onPlayStart={onPlayStart && stable("playStart", onPlayStart)}
        onChange={stable(`change:${player.id}`, (delta: LifeDelta) => {
          if (attack?.kind === "picking") setAttack(undefined)
          // why: a gain larger than the attack's damage stays one plain change, so one Undo reverses it.
          if (
            attack?.kind === "planted" &&
            attack.defender === player.id &&
            delta > 0 &&
            delta <= takeBackLeft.current
          ) {
            hitPlanted(-delta)
            return
          }
          if (commanderDamage) {
            commanderWho.dispatch({
              type: "life",
              to: player.id,
              life: actor.id,
              delta,
              hits: (from) => canHit(from, player.id, actor.id),
            })
          } else {
            onChange(actor.id, delta)
          }
        })}
        style={place.style}
      />
    )
  }

  /** why: what a seat's grid and table show: each opponent's total from either commander, and, on a 2HG board, the seat's own team and one cell per opposing team, with the head that cell stands for. */
  function commanderView(owner: GamePlayer) {
    const own = {
      first: commanderDamage?.incomingFor(owner.id) ?? NO_INCOMING,
      partner: commanderDamage?.incomingFor(owner.id, PARTNER_COMMANDER) ?? NO_INCOMING,
      source: {} as Record<PlayerId, PlayerId>,
    }
    const shown = teams
      ? opposingTeamTotals(
          teamIndexes.map((members) => members.map((member) => players[member].id)),
          owner.id,
          own.first,
          own.partner,
        )
      : own
    return { ...shown, seats: boardSeats?.seats }
  }

  function renderCommanderTable() {
    if (!openTable) return null
    const index = players.findIndex(({ id }) => id === openTable.playerId)
    const team = teams ? teamIndexes.find((members) => members.includes(index)) : undefined
    const lead = team?.[0] ?? index
    const row = seatedRows.findIndex((cells) => cells.includes(lead))
    const frame = frames[row]?.[seatedRows[row]?.indexOf(lead) ?? -1]
    const player = players[lead]
    if (!commanderDamage || !frame || !player) return null
    const view = commanderView(player)
    if (!view.seats) return null
    // why: CommanderTable pads its tiles by TABLE_PAD on every side, so subtract TABLE_PAD from the home-bar edge before applying a larger corner cutout.
    const tableBaseInsets =
      frame.contentInsets[homeEdge] > 0
        ? {
            ...frame.contentInsets,
            [homeEdge]: Math.max(frame.contentInsets[homeEdge] - TABLE_PAD, 0),
          }
        : frame.contentInsets
    const resolvedTableInsets = clearOfCutout(tableBaseInsets)
    return (
      <CommanderTable
        seat={frame.card}
        insets={resolvedTableInsets}
        grid={openTable.grid}
        rotation={frame.rotation}
        seatNumber={lead + 1}
        color={teamColor(lead)}
        compact={compact}
        ownerPlayerId={player.id}
        players={commanderPlayers}
        seats={view.seats}
        first={view.first}
        partner={teams ? NO_INCOMING : view.partner}
        lethal={commanderDamage.lethal}
        singleCommander={commanderDamage.singleCommander || !!teams}
        deckOf={(id) => {
          const seated = players.find((candidate) => candidate.id === id)
          return seated && getSeatDeck?.(seated)
        }}
        canAdjust={(from) =>
          !disabled && (commanderDamage.canAdjust?.(view.source[from] ?? from) ?? true)
        }
        onAdjust={(from, commander, delta) =>
          commanderDamage.commit(view.source[from] ?? from, [
            { toPlayerId: player.id, ...(commander ? { commander } : {}), delta },
          ])
        }
        onClose={() => setOpenTable(undefined)}
      />
    )
  }

  function openPanelFor(playerId: PlayerId, hasPhone: boolean) {
    return stable(`panel:${playerId}`, (name: SeatNameSpot) => {
      setOpenPanel({ playerId, name, toPhone: hasPhone && pendingOpen === playerId })
      setPendingOpen(undefined)
    })
  }

  function renderDefenderPicker() {
    if (!commanderDamage || teams || attack?.kind !== "picking" || attackAttackerIndex < 0) {
      return null
    }
    const row = seatedRows.findIndex((seats) => seats.includes(attackAttackerIndex))
    const frame = frames[row]?.[seatedRows[row]?.indexOf(attackAttackerIndex) ?? -1]
    const attacker = players[attackAttackerIndex]
    if (!frame || !attacker) return null
    const { card, rotation } = frame
    const inset = 24
    const anchor =
      rotation === 180
        ? { x: card.x + card.width / 2, y: card.y + card.height - inset }
        : rotation === 90
          ? { x: card.x + card.width - inset, y: card.y + card.height / 2 }
          : rotation === -90
            ? { x: card.x + inset, y: card.y + card.height / 2 }
            : { x: card.x + card.width / 2, y: card.y + inset }
    const picker: DefenderPicker = {
      rows: seatedRows.map((seatRow, rowIndex) =>
        seatRow.flatMap((seatIndex, colIndex): DefenderPickerSeat[] => {
          if (seatIndex === null) {
            return [{ kind: "empty", key: `empty-${rowIndex}-${colIndex}` }]
          }
          const candidate = players[seatIndex]
          if (!candidate) return []
          const isSelf = candidate.id === attacker.id
          const isOut =
            !isSelf &&
            (Boolean(outState && outReason(outState, candidate.id)) ||
              !canHit(attacker.id, candidate.id, candidate.id))
          return [
            {
              playerId: candidate.id,
              seatNumber: seatIndex + 1,
              playerName: candidate.name,
              color: teamColor(seatIndex),
              shape: candidate.shape,
              kind: isSelf ? "self" : isOut ? "out" : "defender",
            },
          ]
        }),
      ),
      onPick: (defenderId) => {
        nextPlantId.current += 1
        attackHits.current = 0
        setAttack({
          kind: "planted",
          attacker: attacker.id,
          commander: attack.commander,
          defender: defenderId,
          damageBefore: damageOf(attack, defenderId),
          throwId: nextPlantId.current,
          flying: true,
        })
      },
      onCancel: () => setAttack(undefined),
    }
    return (
      <DefenderPickerOverlay
        seatNumber={attackAttackerIndex + 1}
        anchor={anchor}
        rotation={rotation}
        picker={picker}
      />
    )
  }

  function renderSeatPanel() {
    const index = openIndex
    const content = openContent
    const row = seatedRows.findIndex((seats) => seats.includes(index))
    const frame = frames[row]?.[seatedRows[row]?.indexOf(index) ?? -1]
    if (!openPanel || !content || !frame) return null
    const player = players[index]
    return (
      <SeatPanel
        area={area}
        safe={safe}
        seat={frame.card}
        rotation={frame.rotation}
        name={openPanel.name}
        toPhone={openPanel.toPhone}
        seatNumber={index + 1}
        playerName={player.name}
        color={player.color}
        content={content}
        onClose={() => setOpenPanel(undefined)}
      />
    )
  }

  function renderTeamPanel(slot: number, rowIndex: number, columnIndex: number) {
    const team = teamIndexes[slot]
    const frame = frames[rowIndex]?.[columnIndex]
    if (!team || !frame) return null
    const { rotation, contentInsets, screenEdges, menuCorner, menuEdgeCenter } = frame
    const [lead, second] = team
    const head = (index: number): TeamHead => {
      const player = players[index]
      const playerDisabled = disabled || Boolean(isPlayerDisabled?.(player))
      const seatTable = seatTableState(table, player.id)
      const ownership = seatOwnership(player, { isPlayerOwned, isPlayerDisabled, disabled })
      const bag = ownership === "unowned" || playerDisabled ? undefined : dice?.bag
      return {
        playerId: player.id,
        seatNumber: index + 1,
        name: player.name,
        color: teamColor(lead),
        shape: player.shape,
        foil: isPlayerFoil?.(player),
        staleSince: getStaleSince?.(player),
        ownership,
        seat:
          table && seatTable
            ? {
                ...seatTable,
                editable: !playerDisabled,
                adjustCounter: stable(`counter:${player.id}`, (counterId: string, delta: number) =>
                  table.adjustCounter(player.id, counterId, delta),
                ),
                takeDesignation: stable(`take:${player.id}`, (designationId: string) =>
                  table.takeDesignation(player.id, designationId),
                ),
                releaseDesignation: stable(`release:${player.id}`, (designationId: string) =>
                  table.releaseDesignation(player.id, designationId),
                ),
                ...(tableItemRules && onOpenRule
                  ? { tableItemRules, openRule: stable("openRule", onOpenRule) }
                  : {}),
              }
            : undefined,
        bag: bag && {
          tools: bag.tools,
          rollFor: stable(
            `dice-roll:${player.id}`,
            (tool: DiceTool, options?: { immediate?: boolean }) =>
              bag.rollFor(player, tool, options),
          ),
          ...(bag.openPlane
            ? { openPlane: stable(`open-plane:${player.id}`, () => bag.openPlane?.(player)) }
            : {}),
        },
        roll: teamHeadRollFor(dice, player, !playerDisabled, stable),
        ...(commanderDamage ? { commander: { who: whoFor(player) } } : {}),
      }
    }
    return (
      <View
        key={`team-${slot}`}
        testID={`player-cell-seat-${lead + 1}`}
        style={themed($cell)}
        onLayout={nameBoard.onCellLayout(`team-${slot}`, rowIndex)}
      >
        <CounterNameHostContext.Provider value={nameBoard.hostFor(`team-${slot}`)}>
          {seatCard(
            lead,
            {
              contentRotation: rotation,
              screenEdges,
              contentInsets,
              menuCorner,
              menuEdgeCenter,
              lifeFontSizeFor: zoneLifeFontSizeFor(slot),
              style: getScreenCornerSquaringStyle({
                rows,
                rowIndex,
                columnIndex,
                insets: Platform.OS === "web" ? insets : undefined,
                displayRadii,
              }),
            },
            {
              members: team,
              heads: [head(lead), head(second)],
              shared: (table?.tableRules.counters ?? []).flatMap(({ id, shared }) =>
                shared ? [id] : [],
              ),
            },
          )}
        </CounterNameHostContext.Provider>
      </View>
    )
  }

  const parentLayoutEpoch = useContext(BoardLayoutEpochContext)
  const seatOrderKey = seatedRows
    .map((row) => row.map((slot) => (slot === null ? "_" : slot)).join(","))
    .join(";")
  const gridLayoutEpoch = `${parentLayoutEpoch}|${seatOrderKey}`

  return (
    <BoardLayoutEpochContext.Provider value={gridLayoutEpoch}>
      <View
        ref={frame}
        testID="player-grid-frame"
        pointerEvents={covered ? "none" : "auto"}
        aria-hidden={covered}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? "no-hide-descendants" : "auto"}
        style={$frame}
      >
        <CommanderFling
          plant={
            attack?.kind === "planted" && attackAttackerIndex >= 0
              ? {
                  id: attack.throwId,
                  attacker: attack.attacker,
                  partner: !!attack.commander,
                  defender: attack.defender,
                  color: teamColor(attackAttackerIndex),
                }
              : undefined
          }
          onPlantLand={stable("plant-land", (id: number) =>
            setAttack((current) =>
              current?.kind === "planted" && current.throwId === id && current.flying
                ? { ...current, flying: false }
                : current,
            ),
          )}
          flight={
            // why: the attacker can leave the board while its hit still waits, when a synced board replaces the seats.
            flightAttacker && thrower >= 0
              ? {
                  attacker: flightAttacker.from,
                  partner: !!flightAttacker.commander,
                  color: teamColor(thrower),
                  targets: armedHits?.length
                    ? armedHits.map(({ to, amount }) => ({
                        defender: to,
                        // why: a 2HG grid shows one cell per opposing team, under whichever head it stands for.
                        cells: teamOf(flightAttacker.from)?.map((member) => players[member].id) ?? [
                          flightAttacker.from,
                        ],
                        amount,
                      }))
                    : asking
                      ? [
                          {
                            defender: asking.to,
                            cells: teamOf(flightAttacker.from)?.map(
                              (member) => players[member].id,
                            ) ?? [flightAttacker.from],
                            amount: asking.amount,
                          },
                        ]
                      : [],
                  wait: armedHits?.length ? true : asking?.wait,
                }
              : undefined
          }
          onRelease={armedHits?.length ? commanderWho.clear : undefined}
        >
          <Animated.View
            testID="player-grid"
            accessibilityLabel={translate(`board:grid.label.${systemId}`, {
              count: players.length,
            })}
            onLayout={measureBoard}
            style={[
              themed($grid),
              topEdgeBand ? { paddingTop: topEdgeBand } : null,
              style,
              boardOrientation && $fixedGrid,
              boardOrientation && {
                width,
                height,
                transform: [
                  { translateX: -width / 2 },
                  { translateY: -height / 2 },
                  { rotate: `${boardRotation}deg` },
                ],
              },
              nativeBoardStyle,
              (cellSize.cellWidth <= 0 || cellSize.cellHeight <= 0) && $unmeasured,
            ]}
          >
            {/* why: seats joining later fade in, but initial mount must appear with the center menu pentagon instead of leaving the pentagon alone on black. */}
            <LayoutAnimationConfig skipEntering>
              {rows.map((row, rowIndex) => (
                <View
                  key={rowIndex}
                  testID={`player-grid-row-${rowIndex}`}
                  style={[themed($row), { flex: rowFlexes[rowIndex] }]}
                  onLayout={nameBoard.onRowLayout(rowIndex)}
                >
                  {row.map((slot, columnIndex) => {
                    if (slot !== null && teams) return renderTeamPanel(slot, rowIndex, columnIndex)
                    const index = seatedRows[rowIndex]?.[columnIndex]
                    const frame = frames[rowIndex]?.[columnIndex]
                    if (!frame || index === null || index === undefined) {
                      return (
                        <Animated.View
                          key={`empty-${rowIndex}-${columnIndex}`}
                          testID={`player-grid-empty-${rowIndex}-${columnIndex}`}
                          entering={CELL_IN}
                          exiting={CELL_OUT}
                          style={themed($cell)}
                        />
                      )
                    }
                    const player = players[index]
                    const seatNumber = index + 1
                    const {
                      rotation: contentRotation,
                      screenEdges,
                      contentInsets,
                      menuCorner,
                      menuEdgeCenter,
                    } = frame
                    const corners = getScreenCornerSquaringStyle({
                      rows,
                      rowIndex,
                      columnIndex,
                      insets: Platform.OS === "web" ? insets : undefined,
                      displayRadii,
                    })
                    return (
                      // why: keyed by seat, not player id, so a rematch reuses cards; remounting every seat kept old native animation memory.
                      <Animated.View
                        key={table?.tableRules.pokemon ? player.id : `seat-${index}`}
                        testID={`player-cell-seat-${seatNumber}`}
                        entering={CELL_IN}
                        exiting={CELL_OUT}
                        style={themed($cell)}
                        onLayout={nameBoard.onCellLayout(`seat-${index}`, rowIndex)}
                      >
                        <CounterNameHostContext.Provider value={nameBoard.hostFor(`seat-${index}`)}>
                          {seatCard(index, {
                            contentRotation,
                            screenEdges,
                            contentInsets,
                            menuCorner,
                            menuEdgeCenter,
                            style: corners,
                          })}
                        </CounterNameHostContext.Provider>
                      </Animated.View>
                    )
                  })}
                </View>
              ))}
            </LayoutAnimationConfig>
            {nameBoard.panels}
            {renderCommanderTable()}
            {renderSeatPanel()}
            {renderDefenderPicker()}
          </Animated.View>
        </CommanderFling>
        {covered ? (
          // why: FadeIn would drive this layer's own opacity to 1 and hide the board; the dim lives on the child, the fade on the wrapper.
          <Animated.View
            pointerEvents="none"
            entering={SCRIM_IN}
            exiting={SCRIM_OUT}
            style={$scrimLayer}
          >
            <View style={themed($coverScrim)} />
          </Animated.View>
        ) : null}
      </View>
    </BoardLayoutEpochContext.Provider>
  )
}

interface SeatPlace {
  contentRotation: LifeCardContentRotation
  screenEdges: Record<LifeCardEdge, boolean>
  contentInsets: LifeCardContentInsets
  menuCorner?: LifeCardMenuCorner
  menuEdgeCenter?: LifeCardMenuEdge
  lifeFontSizeFor?: (digits: number) => number | undefined
  style?: ViewStyle
}

export { getPlayerGridLayoutOptions } from "@/features/game/playerLayouts"
export type { PlayerGridLayoutVariant } from "@/features/game/playerLayouts"
export {
  getCornerCutout,
  getPlayerContentRotation,
  getPlayerGridFacings,
  getPlayerGridLayout,
  getPlayerGridMenuAnchor,
  getPlayerGridRowFlex,
  getPlayerGridRows,
} from "./playerGridLayout"

const NO_INCOMING: Record<PlayerId, number> = {}

const LIFE_CONTROL_GUTTER = 32
const LIFE_HEIGHT_RATIO = 0.5

export function getCellSize(input: {
  board: { width: number; height: number }
  layout: ReturnType<typeof getPlayerGridLayout>
  gap: number
}) {
  const { board, layout, gap } = input
  const rowGaps = gap * (layout.rowCount - 1)
  const columnGaps = gap * (layout.columnCount - 1)
  return {
    cellWidth: (board.width - columnGaps) / layout.columnCount,
    cellHeight: (board.height - rowGaps) / layout.rowCount,
  }
}

export function getLifeFontSize(input: {
  cellWidth: number
  cellHeight: number
  digits: number
  fontScale: number
  targetSize: number
  sidewaysGlyphReserve: number
}): number | undefined {
  if (!(input.cellWidth > 0) || !(input.cellHeight > 0)) return undefined
  const targetSpace = getLifeTargetTextSpace(input.targetSize)
  const fit = (availableWidth: number, availableHeight: number) =>
    getLifeFontSizeThatFits({
      availableWidth,
      availableHeight,
      digits: input.digits,
      fontScale: input.fontScale,
    })
  return Math.min(
    fit(
      Math.max(Math.min(input.cellWidth - LIFE_CONTROL_GUTTER * 2, targetSpace), 1),
      Math.max(Math.min(input.cellHeight * LIFE_HEIGHT_RATIO, targetSpace), 1),
    ),
    fit(
      Math.max(Math.min(input.cellHeight - input.sidewaysGlyphReserve, targetSpace), 1),
      Math.max(Math.min(input.cellWidth - LIFE_CONTROL_GUTTER * 2, targetSpace), 1),
    ),
  )
}

/** why: on web, pass insets: the page reaches a rounded screen corner only where the browser reports an inset. */
export function getScreenCornerSquaringStyle(input: {
  rows: (number | null)[][]
  rowIndex: number
  columnIndex: number
  insets?: LifeCardContentInsets
  displayRadii?: CornerRadii | null
}): ViewStyle | undefined {
  const reachesCorner = (edge: LifeCardEdge, side: LifeCardEdge) =>
    !input.insets || input.insets[edge] > 0 || input.insets[side] > 0
  const touchesTopEdge = input.rowIndex === 0
  const touchesBottomEdge = input.rowIndex === input.rows.length - 1
  const touchesLeftEdge = input.columnIndex === 0
  const touchesRightEdge = input.columnIndex === input.rows[input.rowIndex].length - 1
  const glass = (corner: number) => input.displayRadii?.[corner] ?? radius.none
  const squared: ViewStyle = {
    ...(touchesTopEdge && touchesLeftEdge && reachesCorner("top", "left")
      ? { borderTopLeftRadius: glass(0) }
      : null),
    ...(touchesTopEdge && touchesRightEdge && reachesCorner("top", "right")
      ? { borderTopRightRadius: glass(1) }
      : null),
    ...(touchesBottomEdge && touchesRightEdge && reachesCorner("bottom", "right")
      ? { borderBottomRightRadius: glass(2) }
      : null),
    ...(touchesBottomEdge && touchesLeftEdge && reachesCorner("bottom", "left")
      ? { borderBottomLeftRadius: glass(3) }
      : null),
  }
  if (!Object.keys(squared).length) return undefined
  // why: Apple draws its displays with continuous corners, so a circular arc would lift off the glass.
  return input.displayRadii ? { ...squared, borderCurve: "continuous" } : squared
}

const $grid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  width: "100%",
  gap: spacing.xxs,
  paddingHorizontal: 0,
  paddingBottom: 0,
})

const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  gap: spacing.xxs,
})

const $cell: ThemedStyle<ViewStyle> = () => ({ flex: 1 })

const $fixedGrid: ViewStyle = { position: "absolute", left: "50%", top: "50%" }

const $frame: ViewStyle = { flex: 1, width: "100%" }
// why: dims like opacity 0.72 over the screen background, without the full-board offscreen pass a group opacity costs on iOS.
const $coverScrim: ThemedStyle<ViewStyle> = ({ colors }) => ({
  ...StyleSheet.absoluteFill,
  backgroundColor: colors.background,
  opacity: 0.28,
})

const $unmeasured: ViewStyle = { opacity: 0 }

// why: the menu cover and game end used to snap the dim on and off; a fade keeps the board's light steady while chrome moves over it.
const SCRIM_MS = 220
const SCRIM_IN = FadeIn.duration(SCRIM_MS)
const SCRIM_OUT = FadeOut.duration(SCRIM_MS)
const $scrimLayer: ViewStyle = StyleSheet.absoluteFill
// why: seats joining or leaving the grid fade in place instead of popping; fades never move layout, so the name board's cell measures stay exact.
const CELL_IN = FadeIn.duration(SCRIM_MS)
const CELL_OUT = FadeOut.duration(SCRIM_MS)
