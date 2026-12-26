import { useState } from "react"
import { Dimensions } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import {
  applyGameCommand,
  commanderDamageBetween,
  createLocalGame,
  defaultCommandContext,
  incomingCommanderDamage,
} from "@/features/game/domain"
import type { LocalGame } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"

import { PlayerGrid } from "./PlayerGrid"

const BOARD = { width: 427, height: 952 }
const context = defaultCommandContext("device-1" as Parameters<typeof defaultCommandContext>[0])

/** why: seat 2 starts at 35 with 5 commander damage from seat 1, dealt before the attack under test. */
function seededGame() {
  const game = createLocalGame({
    players: Array.from({ length: 4 }, (_, seat) => ({
      name: `Player ${seat + 1}`,
      color: "#41476E",
    })),
    startingLife: 40,
    system: "mtg",
    format: "commander",
    now: 1,
  })
  const [attacker, defender] = game.players
  return applyGameCommand(
    game,
    {
      type: "commanderDamage.assign",
      fromPlayerId: attacker.id,
      toPlayerId: defender.id,
      delta: 5,
    },
    context,
  )
}

function renderAttack() {
  act(() => Dimensions.set({ window: { ...BOARD, scale: 3, fontScale: 1 } }))
  let game: LocalGame = seededGame()
  let send: (command: Parameters<typeof applyGameCommand>[1]) => void = () => undefined
  function Board() {
    const [current, setCurrent] = useState(game)
    send = (command) => {
      game = applyGameCommand(game, command, context)
      setCurrent(game)
    }
    return (
      <ThemeProvider>
        <PlayerGrid
          players={current.players}
          system="mtg"
          commanderDamage={{
            incomingFor: (to, commander) => incomingCommanderDamage(current, to, commander),
            lethal: 21,
            commit: (fromPlayerId, changes) =>
              changes.forEach((change) =>
                send({ type: "commanderDamage.assign", fromPlayerId, ...change }),
              ),
          }}
          onChange={(playerId, delta) => send({ type: "life.change", playerId, delta })}
        />
      </ThemeProvider>
    )
  }
  const view = render(<Board />)
  fireEvent(view.getByTestId("player-grid"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, ...BOARD } },
  })
  fireEvent(view.getByTestId("life-card-seat-1"), "layout", {
    nativeEvent: { layout: { x: 0, y: 0, width: 211, height: 474 } },
  })
  const tap = (testID: string) => fireEvent.press(view.getByTestId(testID))
  tap("commander-mark-seat-1")
  tap("commander-pick-defender-2")
  // why: until the sword lands, the defender's − already deals commander damage.
  const hit = () =>
    fireEvent.press(view.getByTestId("life-seat-2--1", { includeHiddenElements: true }))
  const totals = () => {
    const [attacker, defender] = game.players
    return {
      life: defender.life,
      damage: commanderDamageBetween(game, attacker.id, defender.id),
      attacker: attacker.life,
    }
  }
  const hitFromElsewhere = (delta: number) => {
    const [attacker, defender] = game.players
    act(() =>
      send({
        type: "commanderDamage.assign",
        fromPlayerId: attacker.id,
        toPlayerId: defender.id,
        delta,
      }),
    )
  }
  const gain = (step: number) => {
    fireEvent(view.getByTestId("life-seat-2-1"), "longPress")
    tap(`life-editor-step-2-${step}`)
  }
  return {
    tap,
    hit,
    hitFromElsewhere,
    gain,
    totals,
    undo: () => act(() => send({ type: "life.undo" })),
  }
}

describe("a planted commander attack", () => {
  it("takes damage back on the defender's + and keeps attacking", () => {
    const { tap, hit, totals } = renderAttack()
    hit()
    hit()
    hit()
    tap("life-seat-2-1")
    expect(totals()).toEqual({ life: 33, damage: 7, attacker: 40 })
    hit()
    expect(totals()).toEqual({ life: 32, damage: 8, attacker: 40 })
  })

  it("gains plain life once this attack's damage is taken back", () => {
    const { tap, hit, totals } = renderAttack()
    hit()
    tap("life-seat-2-1")
    tap("life-seat-2-1")
    expect(totals()).toEqual({ life: 36, damage: 5, attacker: 40 })
  })

  it("leaves earlier damage alone after an undo", () => {
    const { tap, hit, totals, undo } = renderAttack()
    hit()
    undo()
    tap("life-seat-2-1")
    expect(totals()).toEqual({ life: 36, damage: 5, attacker: 40 })
  })

  it("leaves damage from another device alone", () => {
    const { tap, hit, hitFromElsewhere, totals } = renderAttack()
    hitFromElsewhere(3)
    tap("life-seat-2-1")
    expect(totals()).toEqual({ life: 33, damage: 8, attacker: 40 })
    hit()
    tap("life-seat-2-1")
    tap("life-seat-2-1")
    expect(totals()).toEqual({ life: 34, damage: 8, attacker: 40 })
  })

  it("undoes a larger gain in one step", () => {
    const { hit, gain, totals, undo } = renderAttack()
    hit()
    gain(5)
    expect(totals()).toEqual({ life: 39, damage: 6, attacker: 40 })
    undo()
    expect(totals()).toEqual({ life: 34, damage: 6, attacker: 40 })
  })

  it("counts two fast taps before the board redraws", () => {
    const { tap, hit, totals } = renderAttack()
    hit()
    act(() => {
      tap("life-seat-2-1")
      tap("life-seat-2-1")
    })
    expect(totals()).toEqual({ life: 36, damage: 5, attacker: 40 })
  })

  it("keeps attacking through a life tap on another seat", () => {
    const { tap, hit, totals } = renderAttack()
    hit()
    tap("life-seat-1-1")
    hit()
    expect(totals()).toEqual({ life: 33, damage: 7, attacker: 41 })
  })
})
