import { useEffect, useState } from "react"

import type { ConnectedBoardView } from "@/features/connected/boardView"

import {
  firstPlayerTool,
  systemDice,
  type DiceSeatView,
  type Die,
  type FirstPlayerMode,
  type MulliganAction,
} from "./dice"
import type { GamePlayer } from "./types"
import {
  keptHandSize,
  maxMulligans,
  mulliganHandSize,
  type FreeMulligans,
} from "../../../convex/lib/mulligans"
import type { SystemId } from "../../../convex/lib/systems"
import { isTeamVariant } from "../../../convex/lib/teamVariants"

type OpenRules = (system: SystemId, ruleId?: string) => void

interface MulliganHand {
  playerId: string
  deck?: string
  free: FreeMulligans
  keep: (taken: number) => void
}

const EMPTY_DRAFT = { taken: 0, help: false, skipped: false }
type MulliganDraft = typeof EMPTY_DRAFT & {
  gameId: string
  playerId: string
  deck: string | undefined
}

export function usePregame({
  gameId,
  system,
  playerCount,
  offerMode,
  rollFirst,
  pickFirst,
  skipFirst,
  hand,
  mulligansOpen,
  onRules,
}: {
  gameId: string
  system: SystemId | undefined
  playerCount: number
  offerMode?: FirstPlayerMode
  rollFirst: (tool: Die | "coin") => void
  pickFirst: (player: GamePlayer) => void
  skipFirst?: () => void
  hand?: MulliganHand
  mulligansOpen: boolean
  onRules?: OpenRules
}) {
  const offer: DiceSeatView | undefined =
    offerMode === "pick"
      ? { kind: "pickOffer" }
      : offerMode === "roll"
        ? { kind: "rollOffer", tool: firstPlayerTool(system, playerCount) }
        : undefined
  const [stored, setDraft] = useState<MulliganDraft>()
  const draft =
    stored?.gameId === gameId && stored.playerId === hand?.playerId && stored.deck === hand?.deck
      ? stored
      : undefined
  if (stored && !draft) setDraft(undefined)

  const { taken, help, skipped } = draft ?? EMPTY_DRAFT
  const handSize = mulligansOpen && hand ? mulliganHandSize(system) : undefined
  const mulliganView =
    hand && handSize !== undefined && !skipped
      ? mulliganStep(taken, hand.free, handSize, help)
      : undefined

  return {
    seatFor: (playerId: string) =>
      offer ?? (playerId === hand?.playerId ? mulliganView : undefined),
    pressOffer: offer
      ? (player: GamePlayer) =>
          offer.kind === "rollOffer" ? rollFirst(offer.tool) : pickFirst(player)
      : undefined,
    skipFirst,
    mulligan: (action: MulliganAction) => {
      if (!hand || handSize === undefined || skipped) return
      if (action === "keep") return hand.keep(taken)
      if (action === "rule") return system && onRules?.(system, "103.5")
      setDraft((current) => {
        const next = current ?? EMPTY_DRAFT
        return {
          ...next,
          gameId,
          playerId: hand.playerId,
          deck: hand.deck,
          ...(action === "mulligan"
            ? { taken: Math.min(maxMulligans(hand.free, handSize), next.taken + 1) }
            : {}),
          ...(action === "skip" ? { skipped: true } : {}),
          ...(action === "help" || action === "close" ? { help: action === "help" } : {}),
        }
      })
    },
  }
}

function mulliganStep(
  taken: number,
  free: FreeMulligans,
  handSize: number,
  help: boolean,
): DiceSeatView {
  const keeps = keptHandSize(taken, free, handSize)
  const before = keptHandSize(taken - 1, free, handSize)
  return {
    kind: "mulligan",
    handSize,
    keeps,
    free,
    help,
    ...(taken > 0
      ? { last: keeps === before ? { free: true } : { free: false, bottom: handSize - keeps } }
      : {}),
  }
}

export interface PregameActions {
  rollFirst: () => void
  chooseFirst: (playerId: string) => void
  skipFirst?: () => void
  keepHand: (seat: number, mulligans: number) => void
}

export function useConnectedPregame({
  publicId,
  game,
  controlled,
  actions,
  onRules,
}: {
  publicId: string
  game: Pick<
    ConnectedBoardView,
    "system" | "firstPlayer" | "status" | "played" | "players" | "freeMulligans" | "variant"
  >
  controlled: ReadonlySet<string>
  actions?: PregameActions
  onRules?: OpenRules
}) {
  const { system, firstPlayer, freeMulligans, players } = game
  const firstPlayerId = firstPlayer?.playerId
  const pregameOpen = game.status === "active" && !game.played && actions !== undefined
  const chooser = pregameOpen && !firstPlayerId ? firstPlayer?.chooser : undefined
  const seatsInOrder = [...players].sort((left, right) => left.seat - right.seat)
  const mulliganSeat = freeMulligans
    ? seatsInOrder.find(
        (seat) =>
          controlled.has(seat.playerId) && seat.deckVersionId && seat.mulligans === undefined,
      )
    : undefined
  const pregame = usePregame({
    gameId: publicId,
    system,
    playerCount: players.length,
    offerMode: pregameOpen && !firstPlayerId && !chooser ? firstPlayer?.mode : undefined,
    rollFirst: () => actions?.rollFirst(),
    pickFirst: (player) => actions?.chooseFirst(player.id),
    skipFirst: actions?.skipFirst,
    hand:
      mulliganSeat && freeMulligans
        ? {
            playerId: mulliganSeat.playerId,
            deck: mulliganSeat.deckVersionId,
            free: freeMulligans,
            keep: (taken) => actions?.keepHand(mulliganSeat.seat, taken),
          }
        : undefined,
    mulligansOpen:
      pregameOpen && !isTeamVariant(game.variant) && !(firstPlayer?.mode && !firstPlayerId),
    onRules,
  })
  const rollsShown = useRollsShown(pregameOpen ? firstPlayer?.rolls : undefined)

  return {
    ...pregame,
    seatFor: (playerId: string): DiceSeatView | undefined => {
      const rolled = rollsShown ? firstPlayer?.rolls?.[playerId] : undefined
      if (rolled !== undefined) {
        const winner = firstPlayerId ?? firstPlayer?.chooser?.playerId
        return {
          kind: "rolloff",
          die: systemDice(system).die,
          value: rolled,
          attempt: 1,
          status: playerId !== winner ? "lost" : firstPlayerId ? "won" : "chooses",
        }
      }
      if (chooser)
        return chooser.playerId === playerId && controlled.has(playerId)
          ? { kind: "choice", reason: chooser.reason }
          : undefined
      return pregame.seatFor(playerId)
    },
    choose: chooser
      ? (playerId: string, order: "first" | "second") => {
          const index = seatsInOrder.findIndex((seat) => seat.playerId === playerId)
          const next = seatsInOrder[(index + 1) % seatsInOrder.length]
          actions?.chooseFirst(order === "first" ? playerId : (next?.playerId ?? playerId))
        }
      : undefined,
    showsFirstChip: (playerId: string) => pregameOpen && playerId === firstPlayerId && !rollsShown,
    choosingFirst: Boolean(pregame.pressOffer || chooser),
  }
}

const ROLLS_SHOWN_MS = 2500

function useRollsShown(rolls: Readonly<Record<string, number>> | undefined) {
  const key = rolls ? JSON.stringify(rolls) : undefined
  const [expired, setExpired] = useState<string>()
  useEffect(() => {
    if (!key) {
      setExpired(undefined)
      return
    }
    const timer = setTimeout(() => setExpired(key), ROLLS_SHOWN_MS)
    return () => clearTimeout(timer)
  }, [key])
  return key !== undefined && expired !== key
}
