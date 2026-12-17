import { fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { InviteCard } from "@/features/connected/InviteCard"
import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { boardAfterEnd, finishGame } from "@/features/game/localSession"
import { ThemeProvider } from "@/theme/context"

import { EventScreen } from "./EventScreen"
import type { EventSource, EventTableView, EventView } from "./eventSource"

const openTable: EventTableView = {
  id: "t1",
  table: 4,
  playerIds: ["grace", "ada"],
  status: "open",
  result: null,
  reportedBy: null,
}

function view(overrides: Partial<EventView> = {}): EventView {
  return {
    id: "e1",
    code: "ABC123",
    name: "Friday Modern",
    system: "mtg",
    format: "modern",
    structure: "swiss",
    bestOf: 3,
    points: { win: 3, draw: 1, loss: 0 },
    plannedRounds: 3,
    roundMinutes: 50,
    status: "active",
    round: 1,
    clock: { startedAt: Date.now(), durationMs: 50 * 60_000 },
    isOrganizer: false,
    myPlayerId: "ada",
    players: [
      { id: "ada", name: "Ada", guest: false, dropped: false },
      { id: "grace", name: "Grace", guest: false, dropped: false },
    ],
    tables: [openTable],
    ...overrides,
  }
}

function source(eventView: EventView): EventSource {
  const done = () => jest.fn(() => Promise.resolve())
  return {
    view: eventView,
    standings: [],
    update: done(),
    addGuest: done(),
    dropPlayer: done(),
    undropPlayer: done(),
    startNextRound: done(),
    report: done(),
    confirm: done(),
    adjustClock: done(),
    finish: done(),
    remove: done(),
  }
}

jest.mock("expo-router", () => ({ router: { push: jest.fn(), dismissTo: jest.fn() } }))
// why: the standings test counts how many rows the real list mounts.
jest.unmock("@legendapp/list/react-native")

// why: the row list draws nothing until it knows its size, which only a device's layout pass reports.
function renderEvent(events: EventSource, props: Partial<Parameters<typeof EventScreen>[0]> = {}) {
  const rendered = render(
    <ThemeProvider initialContext="dark">
      <EventScreen source={events} onBack={jest.fn()} onRemoved={jest.fn()} {...props} />
    </ThemeProvider>,
  )
  const rows = screen.queryByTestId("event-rows")
  if (rows)
    fireEvent(rows, "layout", { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } })
  return rendered
}

describe("EventScreen", () => {
  it("mounts a screenful of a big event's rows instead of all of them", async () => {
    const players = Array.from({ length: 96 }, (_, index) => ({
      id: `p${index}`,
      name: `Player ${index}`,
      guest: false,
      dropped: false,
    }))
    const big = source(
      view({
        isOrganizer: true,
        myPlayerId: null,
        round: 2,
        players,
        tables: Array.from({ length: 48 }, (_, index) => ({
          ...openTable,
          id: `t${index}`,
          table: index + 1,
          playerIds: [`p${index * 2}`, `p${index * 2 + 1}`],
        })),
      }),
    )
    const events: EventSource = {
      ...big,
      standings: players.map((player, index) => ({
        playerId: player.id,
        rank: index + 1,
        points: 3,
        wins: 1,
        losses: 0,
        draws: 0,
        tiebreakers: [0.5],
      })),
    }
    renderEvent(events)
    const mounted = (pattern: RegExp) => screen.queryAllByTestId(pattern).length

    await waitFor(() => expect(mounted(/^table-\d+$/)).toBeGreaterThan(0))
    expect(mounted(/^table-\d+$/)).toBeLessThan(40)
    fireEvent.press(screen.getByText("Standings"))
    await waitFor(() => expect(mounted(/^standing-p\d+$/)).toBeGreaterThan(0))
    expect(mounted(/^standing-p\d+$/)).toBeLessThan(40)
  })

  it("lets a player report their table in seat order", async () => {
    const events = source(view())
    renderEvent(events)

    expect(screen.getByTestId("my-table-number")).toHaveTextContent("Table 4")
    expect(screen.queryByTestId("start-round-button")).toBeNull()
    fireEvent.press(screen.getByTestId("report-button"))
    fireEvent.press(screen.getByLabelText("Increase Ada by 1"))
    fireEvent.press(screen.getByLabelText("Increase Ada by 1"))
    fireEvent.press(screen.getByLabelText("Increase Grace by 1"))
    fireEvent.press(screen.getByTestId("save-result-button"))

    await waitFor(() =>
      expect(events.report).toHaveBeenCalledWith("t1", {
        kind: "match",
        gamesWon: [1, 2],
        gamesDrawn: 0,
      }),
    )
    await waitFor(() => expect(screen.queryByTestId("result-dialog")).toBeNull())
  })

  it("offers a double loss where the game allows one", async () => {
    const events = source(view({ system: "ygo", format: "advanced" }))
    renderEvent(events)

    fireEvent.press(screen.getByTestId("report-button"))
    fireEvent.press(screen.getByLabelText("Increase Ada by 1"))
    fireEvent.press(screen.getByTestId("double-loss"))
    fireEvent.press(screen.getByTestId("double-loss"))
    expect(screen.getByLabelText("Ada, 1")).toBeTruthy()
    fireEvent.press(screen.getByTestId("double-loss"))
    fireEvent.press(screen.getByLabelText("Increase Grace by 1"))
    fireEvent.press(screen.getByTestId("save-result-button"))

    await waitFor(() => expect(events.report).toHaveBeenCalledWith("t1", { kind: "doubleLoss" }))
  })

  it("shows the loser their loss before they confirm", async () => {
    const events = source(
      view({
        tables: [
          {
            ...openTable,
            status: "reported",
            reportedBy: "grace",
            result: { kind: "match", gamesWon: [2, 0], gamesDrawn: 0 },
          },
        ],
      }),
    )
    renderEvent(events)

    expect(screen.getByTestId("my-table-result")).toHaveTextContent("You lost 0-2")
    fireEvent.press(screen.getByText("Confirm result"))

    expect(events.confirm).toHaveBeenCalledWith("t1")
    await waitFor(() => expect(screen.getByTestId("confirm-button")).toBeEnabled())
  })

  it("lets a player drop from the event's actions", async () => {
    const events = source(view())
    renderEvent(events)

    fireEvent.press(screen.getByTestId("event-actions-button"))
    fireEvent.press(await screen.findByTestId("deck-action-drop"))
    fireEvent.press(await screen.findByTestId("event-confirm-button"))

    await waitFor(() => expect(events.dropPlayer).toHaveBeenCalledWith("ada"))
  })

  it("gives open play only its sign-ups and a way to finish", async () => {
    const events = source(
      view({
        isOrganizer: true,
        myPlayerId: null,
        system: "none",
        gameName: "One Piece",
        format: "",
        structure: "open",
        bestOf: 1,
        plannedRounds: 0,
        status: "registration",
        round: 0,
        clock: null,
        tables: [],
      }),
    )
    renderEvent(events)

    expect(screen.getByText(/One Piece · Open play/)).toBeTruthy()
    expect(screen.queryByTestId("event-tabs")).toBeNull()
    expect(screen.queryByTestId("planned-rounds")).toBeNull()
    expect(screen.queryByTestId("start-round-button")).toBeNull()
    fireEvent.press(screen.getByTestId("finish-event-footer-button"))
    fireEvent.press(screen.getByTestId("event-confirm-button"))
    await waitFor(() => expect(events.finish).toHaveBeenCalled())
  })

  it("opens the event page from the organizer's sign-up tools", () => {
    const onOpenPage = jest.fn()
    renderEvent(
      source(
        view({ isOrganizer: true, myPlayerId: null, status: "registration", round: 0, tables: [] }),
      ),
      { onOpenPage },
    )

    fireEvent.press(screen.getByTestId("event-page-button"))
    expect(onOpenPage).toHaveBeenCalled()
  })

  it("holds the organizer's next round until every table has a result", () => {
    const events = source(view({ isOrganizer: true, myPlayerId: null }))
    renderEvent(events)

    expect(screen.getByText("Enter every result first")).toBeTruthy()
    expect(screen.getByTestId("start-round-button")).toBeDisabled()
    expect(screen.getByTestId("table-4")).toHaveTextContent(/Grace vs Ada/)
  })

  it.each([
    ["after the last planned round", view().players],
    [
      "after a drop leaves too few to pair",
      [
        { id: "ada", name: "Ada", guest: false, dropped: true },
        { id: "grace", name: "Grace", guest: false, dropped: false },
      ],
    ],
  ])("offers the organizer Finish instead of another round %s", (_case, players) => {
    const done = {
      ...openTable,
      status: "confirmed" as const,
      result: { kind: "match" as const, gamesWon: [2, 1], gamesDrawn: 0 },
    }
    renderEvent(
      source(view({ isOrganizer: true, myPlayerId: null, round: 3, tables: [done], players })),
    )

    expect(screen.queryByTestId("start-round-button")).toBeNull()
    expect(screen.getByTestId("finish-event-footer-button")).toBeEnabled()
  })

  describe("Start match over a local game", () => {
    afterEach(() => {
      localGameRepository.restoreDiscarded()
      localGameRepository.clearActiveGame()
    })

    function saveGame(played: boolean) {
      const fresh = createLocalGame({
        startingLife: 20,
        players: [
          { name: "Sam", color: "#000" },
          { name: "Lee", color: "#111" },
        ],
      })
      const game = played
        ? applyGameCommand(
            fresh,
            { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
            defaultCommandContext(asDeviceId("device")),
          )
        : fresh
      localGameRepository.saveActiveGame(game)
      return game
    }

    it("asks about a game in play, keeps it on Keep playing, and starts the match after Discard", () => {
      const game = saveGame(true)
      const onStartMatch = jest.fn(() => true)
      renderEvent(source(view()), { onStartMatch })

      fireEvent.press(screen.getByTestId("start-match-button"))
      expect(screen.getByText("Finish current game?")).toBeTruthy()
      fireEvent.press(screen.getByText("Keep playing"))
      expect(screen.queryByTestId("end-game-dialog")).toBeNull()
      expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
      expect(onStartMatch).not.toHaveBeenCalled()

      fireEvent.press(screen.getByTestId("start-match-button"))
      fireEvent.press(screen.getByTestId("discard-game-button"))
      expect(onStartMatch).toHaveBeenCalledWith(
        expect.objectContaining({ id: "e1" }),
        openTable,
        expect.objectContaining({ how: "discarded" }),
      )
      expect(localGameRepository.loadHistory()[0]).toMatchObject({
        id: game.id,
        status: "abandoned",
      })
    })

    it("starts the match straight over an unplayed board", () => {
      saveGame(false)
      const onStartMatch = jest.fn(() => true)
      renderEvent(source(view()), { onStartMatch })

      fireEvent.press(screen.getByTestId("start-match-button"))
      expect(screen.queryByTestId("end-game-dialog")).toBeNull()
      expect(onStartMatch).toHaveBeenCalledWith(
        expect.objectContaining({ id: "e1" }),
        openTable,
        undefined,
      )
    })

    it("tells the player when a game still holds the board after all", () => {
      saveGame(false)
      renderEvent(source(view()), { onStartMatch: () => false })

      fireEvent.press(screen.getByTestId("start-match-button"))
      expect(
        screen.getByText(
          "A game is still in play on this device. Finish it, then start the match.",
        ),
      ).toBeTruthy()
    })

    it("files a game nobody claimed under the signed-in owner when Finish settles it", () => {
      const fresh = createLocalGame({
        startingLife: 40,
        system: "mtg",
        format: "commander",
        players: [
          { name: "Sam", color: "#000" },
          { name: "Lee", color: "#111" },
        ],
      })
      localGameRepository.saveActiveGame({
        ...fresh,
        players: fresh.players.map((player, seat) => (seat ? player : { ...player, life: 31 })),
      })
      renderEvent(source(view()), { ownerId: "owner-1", onStartMatch: () => true })

      fireEvent.press(screen.getByTestId("start-match-button"))
      fireEvent.press(screen.getByTestId("end-game-winner-1"))
      fireEvent.press(screen.getByTestId("confirm-end-game-button"))
      expect(localGameRepository.loadHistory()[0]).toMatchObject({
        id: fresh.id,
        account: { ownerId: "owner-1" },
      })
    })

    it("closes the question without settling the game when the table's result comes in", () => {
      const game = saveGame(true)
      const onStartMatch = jest.fn(() => true)
      const events = source(view())
      const rendered = renderEvent(events, { onStartMatch })

      fireEvent.press(screen.getByTestId("start-match-button"))
      expect(screen.getByTestId("end-game-dialog")).toBeTruthy()
      const reported = view({
        tables: [
          {
            ...openTable,
            status: "confirmed",
            result: { kind: "match", gamesWon: [2, 0], gamesDrawn: 0 },
          },
        ],
      })
      rendered.rerender(
        <ThemeProvider initialContext="dark">
          <EventScreen
            source={{ ...events, view: reported }}
            onBack={jest.fn()}
            onRemoved={jest.fn()}
            onStartMatch={onStartMatch}
          />
        </ThemeProvider>,
      )
      expect(screen.queryByTestId("end-game-dialog")).toBeNull()
      expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
      expect(onStartMatch).not.toHaveBeenCalled()
    })

    it("hands a match game discarded before End match to the event match for Undo", () => {
      const first = createLocalGame({
        startingLife: 20,
        players: [
          { name: "Sam", color: "#000" },
          { name: "Lee", color: "#111" },
        ],
        match: { bestOf: 3 },
      })
      const done = finishGame(
        applyGameCommand(
          first,
          { type: "life.change", playerId: first.players[0].id, delta: -1 },
          defaultCommandContext(asDeviceId("device")),
        ),
        { kind: "win", winnerPlayerIds: [first.players[0].id] },
        {},
      )
      const second = boardAfterEnd(done)!
      localGameRepository.saveActiveGame(
        applyGameCommand(
          second,
          { type: "life.change", playerId: second.players[0].id, delta: -1 },
          defaultCommandContext(asDeviceId("device")),
        ),
      )
      const onStartMatch = jest.fn(() => true)
      renderEvent(source(view()), { onStartMatch })

      fireEvent.press(screen.getByTestId("start-match-button"))
      fireEvent.press(screen.getByTestId("discard-game-button"))
      fireEvent.press(screen.getByTestId("confirm-end-match-button"))
      expect(onStartMatch).toHaveBeenCalledWith(
        expect.objectContaining({ id: "e1" }),
        openTable,
        expect.objectContaining({
          how: "discarded",
          game: expect.objectContaining({ id: second.id }),
        }),
      )
      expect(localGameRepository.recentlyDiscarded()?.id).toBe(second.id)
    })

    it("starts the match from the event as it is when the player answers", () => {
      saveGame(true)
      const onStartMatch = jest.fn(() => true)
      const events = source(view())
      const rendered = renderEvent(events, { onStartMatch })

      fireEvent.press(screen.getByTestId("start-match-button"))
      const later = view({ clock: { startedAt: 1_000, durationMs: 37 * 60_000 } })
      rendered.rerender(
        <ThemeProvider initialContext="dark">
          <EventScreen
            source={{ ...events, view: later }}
            onBack={jest.fn()}
            onRemoved={jest.fn()}
            onStartMatch={onStartMatch}
          />
        </ThemeProvider>,
      )
      fireEvent.press(screen.getByTestId("discard-game-button"))
      expect(onStartMatch).toHaveBeenCalledWith(
        expect.objectContaining({ clock: { startedAt: 1_000, durationMs: 37 * 60_000 } }),
        openTable,
        expect.objectContaining({ how: "discarded" }),
      )
    })
  })

  it("tags cloud and nearby event QR payloads so one scanner can route both", () => {
    const organizer = source(view({ isOrganizer: true, status: "registration", round: 0 }))
    const cloud = renderEvent(organizer)
    expect(cloud.UNSAFE_getByType(InviteCard).props.qrPayload).toBe("scryve://event/ABC123")
    cloud.unmount()

    const nearby = renderEvent(organizer, { nearby: true, showStoreScreen: false })
    expect(nearby.UNSAFE_getByType(InviteCard).props.qrPayload).toBe("scryve://event/ABC123?nearby")
  })
})
