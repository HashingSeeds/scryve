import type { ReactNode } from "react"
import { fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { asPlayerId } from "@/features/game/domain"
import { localGameRecap } from "@/features/game/localRecap"
import { counterChangeLabel } from "@/features/game/playSystems"
import type { GameEvent, LocalGame } from "@/features/game/types"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"
import { recordReviewCompletion } from "@/utils/storeReview"

import type { ConnectedSummaryDocument } from "./gameSummary"
import {
  connectedChanges,
  connectedSummaryModel,
  localChanges,
  localSummaryModel,
  recapDetail,
  standings,
} from "./gameSummary"
import { GameSummaryScreen } from "./GameSummaryScreen"

const CREATED_AT = new Date("2026-08-10T22:50:00Z").getTime()
const FINISHED_AT = CREATED_AT + 34 * 60 * 1000

function themed(children: ReactNode) {
  return <ThemeProvider initialContext="light">{children}</ThemeProvider>
}

function lifeChange(index: number, overrides: Record<string, unknown> = {}): GameEvent {
  return {
    type: "life.changed",
    operationId: `op-${index}`,
    gameId: "game-1",
    actorId: "actor-1",
    deviceId: "device-1",
    clientCreatedAt: CREATED_AT + index * 1000,
    playerId: "p1",
    delta: -1,
    ...overrides,
  } as GameEvent
}

function localGame(overrides: Partial<LocalGame> = {}): LocalGame {
  return {
    schemaVersion: 1,
    id: "game-1",
    status: "finished",
    startingLife: 20,
    createdAt: CREATED_AT,
    updatedAt: FINISHED_AT,
    finishedAt: FINISHED_AT,
    players: [
      { id: "p1", name: "Ada", color: "#7C3AED", life: 3, seat: 0 },
      { id: "p2", name: "Grace", color: "#2563EB", life: 20, seat: 1 },
    ],
    events: [],
    ...overrides,
  } as LocalGame
}

function connectedSummary(
  overrides: Partial<ConnectedSummaryDocument> = {},
): ConnectedSummaryDocument {
  return {
    terminalStatus: "finished",
    startingLife: 40,
    ruleset: "commander",
    eventCount: 48,
    finishedAt: FINISHED_AT,
    players: [
      {
        playerId: "cp1",
        seat: 1,
        displayName: "Player",
        usernameAtFinish: "mchisolm0",
        color: "#2563EB",
        finalLife: -1,
        outcome: "loss",
      },
      {
        playerId: "cp2",
        seat: 2,
        displayName: "Player",
        usernameAtFinish: "token",
        deckNameAtFinish: "Krenko",
        deckVersionNumber: 3,
        color: "#7C3AED",
        finalLife: 7,
        outcome: "win",
      },
    ],
    ...overrides,
  }
}

function renderLocal(game = localGame(), eventsTruncated = false) {
  const model = localSummaryModel(game)
  render(
    themed(
      <GameSummaryScreen
        summary={{ status: "ready", value: model }}
        timeline={{
          status: "ready",
          items: localChanges(game),
          nextPage: { status: "exhausted" },
          olderEventsDropped: eventsTruncated,
        }}
        onBack={jest.fn()}
      />,
    ),
  )
}

describe("game summary", () => {
  it("offers help after the second game and opens the existing support screen", () => {
    storage.clearAll()
    recordReviewCompletion("local:first")
    recordReviewCompletion("local:game-1")
    const onOpenSupport = jest.fn()
    const model = localSummaryModel(localGame())
    const view = render(
      themed(
        <GameSummaryScreen
          gameId="game-1"
          onOpenSupport={onOpenSupport}
          summary={{ status: "ready", value: model }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(view.getByTestId("second-game-help")).toBeTruthy()
    expect(view.getByText("Having trouble?")).toBeTruthy()
    expect(view.queryByTestId("second-game-help-details")).toBeNull()
    fireEvent.press(view.getByText("Open Support"))
    expect(onOpenSupport).toHaveBeenCalledTimes(1)
    expect(view.queryByText("Having trouble?")).toBeNull()
    view.unmount()

    renderLocal()
    expect(screen.queryByText("Having trouble?")).toBeNull()
    storage.clearAll()
  })

  it("rereads the rating ask after its sheet closes, so not now keeps the row away", async () => {
    storage.clearAll()
    for (const id of ["local:a", "local:b", "local:c"]) recordReviewCompletion(id)
    const view = render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: localSummaryModel(localGame()) }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(view.getByTestId("rating-ask-row"))
    fireEvent.press(await view.findByTestId("rating-ask-later"))
    await waitFor(() => expect(view.queryByTestId("rating-ask-sheet")).toBeNull())
    expect(view.queryByTestId("rating-ask-row")).toBeNull()
    storage.clearAll()
  })

  it("uses the system's singular lowercase counter noun in change metadata", () => {
    expect(counterChangeLabel("ygo", 1)).toBe("1 life point change")
    expect(counterChangeLabel("ygo", -1)).toBe("−1 life point change")
    expect(counterChangeLabel("pokemon", 2)).toBe("2 prize cards changes")
  })

  it("summarises a local game with each seat's final life", () => {
    renderLocal()

    expect(screen.getByText("Finished")).toBeTruthy()
    expect(screen.getByText(/ · 20 life · 34 min$/)).toBeTruthy()
    expect(screen.getByText("3")).toBeTruthy()
    expect(screen.getByText("No life changes were recorded.")).toBeTruthy()
    expect(screen.getByTestId("summary-timeline-toggle").props.accessibilityState.disabled).toBe(
      true,
    )
  })

  it("keeps a no-system local summary on generic starting-life copy", () => {
    const model = localSummaryModel(localGame({ format: "standard" }))

    expect(model.system).toBeUndefined()
    expect(model.format).toBe("20 life")
  })

  it("keeps the life-change timeline collapsed until asked for", () => {
    renderLocal(localGame({ events: [lifeChange(1, { delta: -2 })] }))

    expect(screen.getByText("Life changes · 1")).toBeTruthy()
    expect(screen.queryByText("−2")).toBeNull()

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))

    expect(screen.getByText("−2")).toBeTruthy()
  })

  it("marks undo entries once the timeline is open", () => {
    renderLocal(
      localGame({
        events: [
          lifeChange(1, { delta: -2 }),
          lifeChange(2, { delta: 2, compensatesOperationId: "op-1" }),
        ],
      }),
    )

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))

    expect(screen.getByText("undo")).toBeTruthy()
    expect(screen.getByText(/Undo stays in the record/)).toBeTruthy()
  })

  it("counts commander damage as a life change for the player who took it", () => {
    const game = localGame({
      events: [
        {
          type: "commanderDamage.assigned",
          operationId: "op-1",
          gameId: "game-1",
          actorId: "actor-1",
          deviceId: "device-1",
          clientCreatedAt: CREATED_AT,
          fromPlayerId: "p2",
          toPlayerId: "p1",
          delta: 21,
        } as GameEvent,
      ],
    })

    expect(localChanges(game)).toEqual([{ id: "op-1", playerId: "p1", delta: -21, undo: false }])
    expect(localSummaryModel(game).changeCount).toBe(1)
  })

  it("ranks a local game by the winner its host recorded", () => {
    renderLocal(localGame({ result: { kind: "win", winnerPlayerIds: [asPlayerId("p2")] } }))

    expect(screen.getByText("Grace won")).toBeTruthy()
    expect(screen.getByLabelText("Winner, Grace, 20 life")).toBeTruthy()
    expect(screen.getByLabelText("Loss, Ada, 3 life")).toBeTruthy()
  })

  it("lists seats that went out after the seat still in, latest out first", () => {
    const game = localGame({
      players: [
        { id: "p1", name: "Ada", color: "#7C3AED", life: 0, seat: 0 },
        { id: "p2", name: "Grace", color: "#2563EB", life: 12, seat: 1 },
        { id: "p3", name: "Linus", color: "#16A34A", life: 9, seat: 2 },
      ] as LocalGame["players"],
      result: { kind: "win", winnerPlayerIds: [asPlayerId("p3")] },
    })
    const model = localSummaryModel(game, {
      lives: [
        [20, 20, 20],
        [20, 12, 20],
        [0, 12, 20],
        [0, 12, 9],
      ],
      outs: [
        { seat: 0, cause: "life" },
        { seat: 1, cause: "commanderDamage", from: 2, total: 21 },
      ],
    })

    expect(standings(model).map(({ name }) => name)).toEqual(["Linus", "Ada", "Grace"])
    expect(recapDetail(model, model.players[0])).toBe("out: life")
    expect(recapDetail(model, model.players[1])).toBe("out: 21 commander damage from Linus")
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: model }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )
    expect(
      screen.getByLabelText("Loss, Grace, 20 life to 12 life, out: 21 commander damage from Linus"),
    ).toBeTruthy()
  })

  it("stores no recap for a logged game, which has no life changes", () => {
    expect(
      localGameRecap(
        localGame({ logged: true, result: { kind: "win", winnerPlayerIds: [asPlayerId("p2")] } }),
      ),
    ).toBeUndefined()
  })

  it("shows a local draw as a draw for everyone", () => {
    renderLocal(localGame({ result: { kind: "draw" } }))

    expect(screen.getByLabelText("Draw, Ada, 3 life")).toBeTruthy()
    expect(screen.getByLabelText("Draw, Grace, 20 life")).toBeTruthy()
  })

  it("ranks a connected game by recorded result and names the winner's deck", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{ status: "ready", items: [], nextPage: { status: "exhausted" } }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(screen.getByText("Winner · @token · Krenko v3")).toBeTruthy()
    expect(screen.getByLabelText("Winner, Player, 7 life, @token · Krenko v3")).toBeTruthy()
    expect(screen.getByLabelText("Loss, Player, −1 life, @mchisolm0")).toBeTruthy()
    expect(screen.getByText(/ · Commander$/)).toBeTruthy()
  })

  it.each([
    ["host_finished", undefined],
    ["host_abandoned", "Abandoned by the host"],
    ["stale_inactivity", "Ended after inactivity"],
    ["some_future_reason", undefined],
  ])("describes a %s ending in words, never as its code", (terminalReason, copy) => {
    expect(connectedSummaryModel(connectedSummary({ terminalReason })).terminalReason).toBe(copy)
  })

  it("keeps a no-system connected summary on generic starting-life copy", () => {
    const model = connectedSummaryModel(
      connectedSummary({ system: "none", format: "none", ruleset: "none" }),
    )

    expect(model.system).toBeUndefined()
    expect(model.format).toBe("40 life")
  })

  it("says when a connected game finished without a recorded winner", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{
            status: "ready",
            value: connectedSummaryModel(
              connectedSummary({
                players: connectedSummary().players.map((player) => ({
                  ...player,
                  outcome: "unknown" as const,
                })),
              }),
            ),
          }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(screen.getByText("No winner was recorded for this game.")).toBeTruthy()
  })

  it("requests connected events only when the timeline is expanded", () => {
    const onExpand = jest.fn()
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{ status: "idle", request: onExpand }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(onExpand).not.toHaveBeenCalled()

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))

    expect(onExpand).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("summary-timeline-loading")).toBeTruthy()
  })

  it("maps connected life events onto their players", () => {
    const changes = connectedChanges([
      { operationId: "e1", playerId: "cp2", kind: "life.changed", delta: -3 },
      { operationId: "e2", playerId: "cp2", kind: "game.finished" },
    ])
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{
            status: "ready",
            items: changes,
            nextPage: { status: "exhausted" },
          }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))

    expect(changes).toHaveLength(1)
    expect(screen.getByText("−3")).toBeTruthy()
  })

  it("waits for a connected summary before claiming the game is missing", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "loading" }}
          timeline={{ status: "loading" }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(screen.getByTestId("summary-loading-shell")).toBeTruthy()
    expect(screen.getAllByTestId("summary-skeleton-standing")).toHaveLength(2)
    expect(screen.queryByText("Game not found")).toBeNull()
  })

  it("keeps a deleted game recoverable with an explanation", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: null }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    expect(screen.getByText("Game not found")).toBeTruthy()
  })

  it("retries an unavailable summary", () => {
    const retry = jest.fn()
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "unavailable", retry }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(screen.getByTestId("summary-retry"))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it("keeps the summary visible when its timeline fails and retries in place", () => {
    const retry = jest.fn()
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{ status: "error", retry }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))

    expect(screen.getByText("Player won")).toBeTruthy()
    expect(screen.getByTestId("summary-timeline-error")).toBeTruthy()
    fireEvent.press(screen.getByTestId("summary-timeline-retry"))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it("labels a timeline that is unavailable", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{ status: "unavailable" }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))
    expect(screen.getByText("Life change details are unavailable.")).toBeTruthy()
  })

  it("labels and locks timeline pagination while older changes load", () => {
    render(
      themed(
        <GameSummaryScreen
          summary={{ status: "ready", value: connectedSummaryModel(connectedSummary()) }}
          timeline={{ status: "ready", items: [], nextPage: { status: "loading" } }}
          onBack={jest.fn()}
        />,
      ),
    )

    fireEvent.press(screen.getByTestId("summary-timeline-toggle"))
    const button = screen.getByTestId("summary-load-more")
    expect(screen.getByText("Loading older changes…")).toBeTruthy()
    expect(button).toBeDisabled()
  })
})
