import { useEffect, useState } from "react"

import { CLAIM_CHIP, type DiceSeatChip, type TurnChipState } from "./dice"
import type { BoardTurns } from "./GameBoardStage"
import type { LocalGameRepository } from "./localPersistence"
import type { TableActions } from "./tableRuntime"
import { teamName } from "./teams"
import { PASS_UNDO_MS, type TurnSeat } from "./turnTab"
import {
  nextTurnSeat,
  sharesTurn,
  turnGroupOf,
  turnLead,
  type Turn,
  type TurnGroups,
} from "../../../convex/lib/turns"

interface BoardTurnOptions {
  gameId: string
  enabled: boolean
  turn: Turn | undefined
  groups: TurnGroups | undefined
  seats: readonly TurnSeat[]
  players: readonly { id: string; name: string }[]
  controlled?: ReadonlySet<string>
  orderOf: (clockwiseSlots: number[]) => readonly string[]
  isOut: (playerId: string) => boolean
  actions:
    | Pick<
        TableActions,
        "passTurn" | "undoTurn" | "startTurn" | "pauseTurn" | "setPriority" | "setTurn"
      >
    | undefined
  passLabel: Pick<LocalGameRepository, "passLabelShown" | "notePass">
  onOpen: () => void
}

interface SeatTurnOptions {
  choosingFirst: boolean
  showsFirstChip?: (playerId: string) => boolean
  beside: (playerId: string) => TurnChipState["beside"]
}

export function useBoardTurn({
  gameId,
  enabled,
  turn,
  groups,
  seats,
  players,
  controlled,
  orderOf,
  isOut,
  actions,
  passLabel,
  onOpen,
}: BoardTurnOptions) {
  const [storedUndo, setPassUndo] = useState<{
    gameId: string
    operationId: string
    passerId: string
  }>()
  const passUndo =
    enabled && storedUndo?.gameId === gameId && storedUndo.operationId === turn?.operationId
      ? storedUndo
      : undefined
  if (storedUndo && !passUndo) setPassUndo(undefined)
  useEffect(() => {
    if (!passUndo) return
    const timer = setTimeout(
      () => setPassUndo((current) => (current === passUndo ? undefined : current)),
      PASS_UNDO_MS,
    )
    return () => clearTimeout(timer)
  }, [passUndo])

  function actorFor(playerId: string) {
    return controlled ? turnGroupOf(groups, playerId).find((id) => controlled.has(id)) : playerId
  }
  const actingSeat = turn && actorFor(turn.playerId)
  const undoSeat = turn?.previous && actorFor(turn.previous.playerId)
  const owns = (playerId: string) => controlled?.has(playerId) ?? true
  const canClaim = (playerId: string) => enabled && !turn && owns(playerId)

  function claim(playerId: string) {
    if (canClaim(playerId)) actions?.setTurn(playerId, playerId)
  }
  function clearPassUndo() {
    setPassUndo(undefined)
  }
  function undo(playerId: string, operationId: string) {
    actions?.undoTurn(playerId, operationId)
    clearPassUndo()
  }
  function undoPass() {
    if (passUndo) undo(passUndo.passerId, passUndo.operationId)
  }

  const turnChip: TurnChipState | undefined =
    enabled && turn
      ? {
          turn,
          canPress: actingSeat !== undefined,
          nameOf: (playerId) => teamName(players, groups, playerId),
          seatOf: (playerId) => seats.find((seat) => seat.playerId === playerId),
          passLabelShown: passLabel.passLabelShown(),
          onStart: () => actingSeat && actions?.startTurn(actingSeat),
          onPass: (next) => {
            if (!actingSeat) return
            passLabel.notePass()
            const operationId = actions?.passTurn(actingSeat, next)
            if (operationId) setPassUndo({ gameId, operationId, passerId: actingSeat })
          },
          onPause: () => {
            if (!actingSeat) return
            if (turn.priorityPlayerId) actions?.setPriority(actingSeat, undefined)
            else actions?.pauseTurn(actingSeat, !turn.paused)
          },
          onLongPress: onOpen,
        }
      : undefined
  const boardTurns: BoardTurns | undefined = turnChip && {
    active: turnChip.turn.playerId,
    groups,
    nextOf: (slots) => nextTurnSeat(orderOf(slots), turnChip.turn.playerId, isOut, groups),
  }

  function chipsFor(
    playerId: string,
    chips: readonly DiceSeatChip[],
    { choosingFirst, showsFirstChip, beside }: SeatTurnOptions,
  ): readonly DiceSeatChip[] {
    if (turnChip && sharesTurn(groups, turnChip.turn.playerId, playerId))
      return [
        ...chips.filter(({ kind }) => kind === "roll"),
        { kind: "turn", state: { ...turnChip, beside: beside(playerId) } },
      ]
    if (passUndo && sharesTurn(groups, passUndo.passerId, playerId))
      return [...chips, { kind: "undoPass", onUndo: undoPass }]
    if (turnChip && turn?.bank && !turn.waiting) {
      const active = !!turn.priorityPlayerId && sharesTurn(groups, turn.priorityPlayerId, playerId)
      const actor = owns(playerId) ? playerId : active ? actingSeat : undefined
      return [
        ...chips,
        {
          kind: "priority",
          state: {
            turn,
            playerId: turnLead(groups, playerId),
            active,
            canPress: actor !== undefined,
            onToggle: () => actor && actions?.setPriority(actor, active ? undefined : playerId),
          },
        },
      ]
    }
    const withFirst: readonly DiceSeatChip[] = showsFirstChip?.(playerId)
      ? [...chips, { kind: "first" }]
      : chips
    return !choosingFirst && canClaim(playerId) ? [...withFirst, CLAIM_CHIP] : withFirst
  }

  return { actingSeat, undoSeat, boardTurns, chipsFor, claim, undo, clearPassUndo }
}
