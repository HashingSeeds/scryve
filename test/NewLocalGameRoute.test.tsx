import { router } from "expo-router"
import { fireEvent, render, waitFor, within } from "@testing-library/react-native"

import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  createNextMatchGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { LOCAL_KEYS, localGameRepository } from "@/features/game/localPersistence"
import { boardAfterEnd, discardMatchGame, finishGame } from "@/features/game/localSession"
import { ThemeProvider } from "@/theme/context"
import * as analytics from "@/utils/analytics"
import { storage } from "@/utils/storage"

import { MAX_GAMES_PER_MATCH } from "../convex/lib/matchResults"
import NewLocalGameRoute from "../src/app/game/new"

let mockSearchParams: { mode?: string; setup?: string; afterDiscard?: string } = {}
let mockConnectedFeed: Record<string, unknown> = {}
let mockLocalConnectFeed: Record<string, unknown> = {}
const mockPublish = jest.fn()
let publishedReporter: ((published: { publicId: string; manualCode: string }) => void) | undefined

let mockSignedInAs: string | undefined
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () =>
    mockSignedInAs
      ? { configured: true, isLoaded: true, isSignedIn: true, userId: mockSignedInAs }
      : { configured: false, isLoaded: true, isSignedIn: false },
}))
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({
  LocalDeckChoicesSource: ({ onChange }: { onChange: (decks: unknown) => void }) => {
    jest
      .requireActual<typeof import("react")>("react")
      .useEffect(
        () =>
          onChange([{ versionId: "v-atraxa", name: "Atraxa", system: "mtg", format: "commander" }]),
        [onChange],
      )
    return null
  },
}))
jest.mock("expo-router", () => ({
  router: {
    back: jest.fn(),
    canGoBack: jest.fn(() => true),
    dismissTo: jest.fn(),
    push: jest.fn(),
    replace: jest.fn(),
    setParams: jest.fn(),
  },
  useLocalSearchParams: () => mockSearchParams,
  useFocusEffect: (effect: () => void) => {
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect])
  },
}))
jest.mock("@/features/connected/ConnectedSetupSource", () => {
  const { memo, useEffect } = jest.requireActual<typeof import("react")>("react")
  return {
    ConnectedSetupSource: memo(function MockSource({
      onChange,
    }: {
      onChange: (feed: object) => void
    }) {
      useEffect(
        () => onChange({ ready: true, busy: false, host: jest.fn(), ...mockConnectedFeed }),
        [onChange],
      )
      return null
    }),
  }
})

// The feed is memoized like the real source: a fresh object per render would loop the
// effect the route reports it through.
jest.mock("@/features/connected/LocalGamePublishSource", () => {
  const { memo, useMemo } = jest.requireActual<typeof import("react")>("react")
  return {
    LocalGamePublishSource: memo(function MockPublishSource({
      onPublished,
      children,
    }: {
      onPublished: (published: { publicId: string; manualCode: string }) => void
      children: (feed: object) => import("react").ReactNode
    }) {
      publishedReporter = onPublished
      const feed = useMemo(
        () => ({ busy: false, publish: mockPublish, ...mockLocalConnectFeed }),
        [],
      )
      return children(feed)
    }),
  }
})

describe("new local game route", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSearchParams = {}
    mockConnectedFeed = {}
    mockLocalConnectFeed = {}
    mockSignedInAs = undefined
    publishedReporter = undefined
    storage.remove(LOCAL_KEYS.recentSetups)
  })
  afterEach(() => {
    localGameRepository.restoreDiscarded()
    localGameRepository.clearActiveGame()
    localGameRepository.savePendingMatchEnd(undefined)
  })

  it("opens on the newest setup for the tab and swaps in the other tab's, so Start replays it", () => {
    const game = {
      players: [
        { name: "Ada", color: "#B85636" },
        { name: "Grace", color: "#41476E" },
      ],
      startingLife: 40,
      system: "mtg" as const,
      format: "commander",
      layout: "auto" as const,
      lifeStep: 1,
    }
    localGameRepository.rememberSetup({ mode: "local", game }, 1)
    localGameRepository.rememberSetup(
      {
        mode: "connected",
        lobby: {
          playerCount: 5,
          startingLife: 40,
          ruleset: "commander",
          system: "mtg",
          format: "commander",
          variant: "treachery",
          layout: "auto",
          lifeStep: 1,
        },
      },
      2,
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )

    expect(view.getByTestId("game-picker-title").props.children).toBe("Commander")
    fireEvent.press(view.getByTestId("mode-connected"))
    expect(view.getByTestId("game-picker-title").props.children).toBe("Treachery")
    expectSetup(view, 5, 40)
    fireEvent.press(view.getByTestId("mode-local"))
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(router.dismissTo).toHaveBeenCalled()
    expect(localGameRepository.loadRecentSetups()[0]).toMatchObject({ mode: "local", game })
  })

  it("loads the target tab's recent setup when a warm quick action switches mode", () => {
    const game = {
      players: [
        { name: "Ada", color: "#B85636" },
        { name: "Grace", color: "#41476E" },
      ],
      startingLife: 40,
      system: "mtg" as const,
      format: "commander",
      layout: "auto" as const,
      lifeStep: 1,
    }
    localGameRepository.rememberSetup({ mode: "local", game }, 1)
    localGameRepository.rememberSetup(
      {
        mode: "connected",
        lobby: {
          playerCount: 5,
          startingLife: 40,
          ruleset: "commander",
          system: "mtg",
          format: "commander",
          variant: "treachery",
          layout: "auto",
          lifeStep: 1,
        },
      },
      2,
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-picker-title").props.children).toBe("Commander")

    mockSearchParams = { mode: "connected" }
    view.rerender(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-picker-title").props.children).toBe("Treachery")
    expectSetup(view, 5, 40)
  })

  it("keeps a picked format instead of the other tab's setup when switching tabs", () => {
    localGameRepository.rememberSetup(
      {
        mode: "connected",
        lobby: {
          playerCount: 5,
          startingLife: 40,
          ruleset: "commander",
          system: "mtg",
          format: "commander",
          layout: "auto",
          lifeStep: 1,
        },
      },
      1,
    )
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("game-picker-trigger"))
    fireEvent.press(view.getByTestId("game-tab-ygo"))
    fireEvent.press(view.getByTestId("game-type-ygo-advanced"))
    fireEvent.press(view.getByTestId("mode-connected"))
    expect(view.getByTestId("game-picker-title").props.children).toBe("Advanced")
    expectSetup(view, 2, 8000)
  })

  it("connects setup to persisted current-game navigation", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(localGameRepository.loadActiveGame()).toMatchObject({
      status: "active",
      events: [],
      players: [{ name: "Player 1" }, { name: "Player 2" }],
    })
    expect(router.dismissTo).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: "/",
        params: expect.objectContaining({ destination: "play" }),
      }),
    )
  })

  it("returns from Connected to setup for an untouched saved board", () => {
    const game = createLocalGame({
      startingLife: 40,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    localGameRepository.saveActiveGame(game)
    mockSearchParams = { setup: "1" }
    const renderRoute = () => (
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>
    )
    const view = render(renderRoute())
    fireEvent.press(view.getByTestId("mode-connected"))
    mockSearchParams = { mode: "connected" }
    view.rerender(renderRoute())
    fireEvent.press(view.getByTestId("mode-local"))
    mockSearchParams = {}
    view.rerender(renderRoute())
    expect(view.queryByTestId("guard-resume-game-button")).toBeNull()
    expect(view.getByTestId("starting-counter-40").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(view.queryByText("Reset this game?")).toBeNull()
    const started = localGameRepository.loadActiveGame()
    expect(started).not.toBeNull()
    expect(started?.id).not.toBe(game.id)
  })

  it("does not replace an existing active game", () => {
    localGameRepository.saveActiveGame(
      createLocalGame({
        startingLife: 20,
        players: [
          { name: "One", color: "#000" },
          { name: "Two", color: "#111" },
        ],
      }),
    )
    const active = localGameRepository.loadActiveGame()!
    active.players[0].life -= 1
    localGameRepository.saveActiveGame(active)
    const view = render(
      <ThemeProvider initialContext="light">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    expect(view.getByText("New game")).toBeTruthy()
    fireEvent.press(view.getByTestId("setup-back"))
    expect(router.back).toHaveBeenCalledTimes(1)
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("continues an unfinished match from setup instead of replacing it, and can end it", () => {
    const first = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
      now: 1,
    })
    const firstDone = applyGameCommand(
      first,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [first.players[0].id] } },
      { ...defaultCommandContext(asDeviceId("device_test")), now: () => 2 },
    )
    localGameRepository.archiveGame(firstDone)
    localGameRepository.saveActiveGame(createNextMatchGame(firstDone, 3))
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    expect(view.getByText("Continue match")).toBeTruthy()
    expect(view.getByText("Game 2 · 1-0 · Best of 3")).toBeTruthy()
    expect(view.queryByTestId("setup-change-button")).toBeNull()
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(router.back).toHaveBeenCalledTimes(1)
    expect(localGameRepository.loadActiveGame()?.match).toMatchObject({
      id: first.match?.id,
      gameNumber: 2,
    })

    fireEvent.press(view.getByTestId("end-match-setup-button"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    expect(localGameRepository.loadActiveGame()).toBeNull()
    expect(localGameRepository.loadHistory()[0]).toMatchObject({
      id: firstDone.id,
      match: { result: { outcomes: ["win", "loss"] } },
    })
    expect(view.getByTestId("start-game-button")).toBeEnabled()
  })

  it("holds Start over a match waiting for its result until End match", () => {
    const fresh = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    // why: the last game a match allows leaves its result to End match.
    const last = { ...fresh, match: { ...fresh.match!, gameNumber: MAX_GAMES_PER_MATCH } }
    const done = applyGameCommand(
      last,
      { type: "game.finish", result: { kind: "win", winnerPlayerIds: [last.players[0].id] } },
      defaultCommandContext(asDeviceId("device_test")),
    )
    localGameRepository.archiveGame(done)
    localGameRepository.savePendingMatchEnd(last.match!.id)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(view.getByText("End current match?")).toBeTruthy()
    fireEvent.press(view.getByText("Keep playing"))
    expect(view.queryByTestId("end-match-dialog")).toBeNull()
    expect(localGameRepository.loadActiveGame()).toBeNull()

    fireEvent.press(view.getByTestId("start-game-button"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    expect(localGameRepository.loadHistory()[0]).toMatchObject({
      id: done.id,
      match: { result: { outcomes: ["win", "loss"] } },
    })
    expect(localGameRepository.loadActiveGame()).not.toBeNull()
    expect(router.dismissTo).toHaveBeenCalledTimes(1)
  })

  it("re-reads the board when Keep playing closes the End match step after a match game finished", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    mockSearchParams = { mode: "connected" }
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("host-connected-button"))
    fireEvent.press(view.getByTestId("end-game-winner-0"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    fireEvent.press(view.getByTestId("cancel-end-match-button"))
    expect(localGameRepository.loadActiveGame()?.match?.gameNumber).toBe(2)

    fireEvent.press(view.getByTestId("mode-local"))
    expect(view.getByText("Continue match")).toBeTruthy()
    // why: the finished game 1 must not stay connectable, or publishing it would clear game 2.
    expect(view.queryByTestId("connect-local-button")).toBeNull()
  })

  it("keeps a discarded match game's Undo on the board Start opens after setup's End match", () => {
    const first = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    first.players[0].life = 19
    const done = finishGame(first, { kind: "win", winnerPlayerIds: [first.players[0].id] }, {})
    const second = boardAfterEnd(done)!
    second.players[0].life = 19
    localGameRepository.saveActiveGame(second)
    localGameRepository.saveActiveGame(discardMatchGame(second, "game_menu"))
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("end-match-setup-button"))
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(router.dismissTo).toHaveBeenCalledTimes(1)
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(second.id)
  })

  it("leaves setup when Keep playing answers Back over a match waiting for End match", () => {
    const fresh = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    const last = { ...fresh, match: { ...fresh.match!, gameNumber: MAX_GAMES_PER_MATCH } }
    localGameRepository.archiveGame(
      applyGameCommand(
        last,
        { type: "game.finish", result: { kind: "win", winnerPlayerIds: [last.players[0].id] } },
        defaultCommandContext(asDeviceId("device_test")),
      ),
    )
    localGameRepository.savePendingMatchEnd(last.match.id)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("player-count-3"))
    fireEvent.press(view.getByTestId("setup-back"))
    expect(view.getByText("End current match?")).toBeTruthy()
    fireEvent.press(view.getByText("Keep playing"))
    expect(router.back).toHaveBeenCalledTimes(1)
    expect(router.dismissTo).not.toHaveBeenCalled()
  })

  it("keeps a deck page's discarded match game for Undo when hosting ends its match first", () => {
    const first = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
      match: { bestOf: 3 },
    })
    first.players[0].life = 19
    const done = finishGame(first, { kind: "win", winnerPlayerIds: [first.players[0].id] }, {})
    const second = boardAfterEnd(done)!
    second.players[0].life = 19
    localGameRepository.saveActiveGame(second)
    localGameRepository.saveActiveGame(discardMatchGame(second, "new_game_prompt"))
    mockSearchParams = { mode: "connected", afterDiscard: "1" }
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(view.getByText("End current match?")).toBeTruthy()
    fireEvent.press(view.getByTestId("confirm-end-match-button"))
    fireEvent.press(view.getByTestId("mode-local"))
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(router.dismissTo).toHaveBeenCalledTimes(1)
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(second.id)
  })

  it("keeps the Undo offer on the board started after a deck page's Discard", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    localGameRepository.discardActiveGame("new_game_prompt")
    mockSearchParams = { afterDiscard: "1" }
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    // why: a later reload of the same URL on web must not carry the flag to another board.
    expect(router.setParams).toHaveBeenCalledWith({ afterDiscard: undefined })
    fireEvent.press(view.getByTestId("start-game-button"))
    const started = localGameRepository.loadActiveGame()?.id
    expect(started).toEqual(expect.any(String))
    expect(started).not.toBe(game.id)
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(game.id)
  })

  it("keeps the Undo offer when the first Start after a Discard can't save and is tried again", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    localGameRepository.discardActiveGame("new_game_prompt")
    mockSearchParams = { afterDiscard: "1" }
    const save = localGameRepository.saveActiveGame.bind(localGameRepository)
    const refuse = jest
      .spyOn(localGameRepository, "saveActiveGame")
      .mockImplementationOnce(() => {
        throw new Error("quota")
      })
      .mockImplementation(save)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(view.getByText("quota")).toBeTruthy()
    fireEvent.press(view.getByTestId("start-game-button"))
    refuse.mockRestore()
    const started = localGameRepository.loadActiveGame()?.id
    expect(started).toEqual(expect.any(String))
    expect(started).not.toBe(game.id)
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(game.id)
  })

  it("stages a setup change over a running game until New game, and keeps it through a closed end prompt", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("player-name-1"), "Alex")
    fireEvent.press(view.getByTestId("player-count-3"))
    expect(view.queryByTestId("end-game-dialog")).toBeNull()
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(view.getByTestId("end-game-dialog")).toBeTruthy()
    fireEvent.press(view.getByTestId("end-game-backdrop"))
    expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
    expectSetup(view, 3)

    fireEvent.press(view.getByTestId("start-game-button"))
    fireEvent.press(view.getByTestId("end-game-winner-1"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    expect(localGameRepository.loadHistoryDetail(game.id)?.game.result).toEqual({
      kind: "win",
      winnerPlayerIds: [game.players.find((player) => player.seat === 1)!.id],
    })
    const started = localGameRepository.loadActiveGame()
    expect(started?.id).not.toBe(game.id)
    expect(started?.players.map(({ name }) => name)).toEqual(["Alex", "Two", "Player 3"])
    expect(router.dismissTo).toHaveBeenCalledTimes(1)
  })

  it("starts a fresh game with the same setup from New game", () => {
    const game = createLocalGame({
      startingLife: 40,
      players: Array.from({ length: 4 }, (_, index) => ({
        name: `P${index + 1}`,
        color: `#00000${index}`,
      })),
      system: "mtg",
      format: "commander",
    })
    game.players[0].life = 31
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("start-game-button"))
    fireEvent.press(view.getByTestId("discard-game-button"))
    expect(localGameRepository.loadHistoryDetail(game.id)?.game.status).toBe("abandoned")
    const started = localGameRepository.loadActiveGame()
    expect(started?.id).not.toBe(game.id)
    expect(started).toMatchObject({ startingLife: 40, format: "commander" })
    expect(started?.players).toHaveLength(4)
    expect(started?.players[0].life).toBe(40)
  })

  it("keeps the Undo offer for the board Discard starts, and ends it when setup starts another game", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    const report = jest.spyOn(analytics, "captureGame").mockImplementation(() => undefined)
    const discardView = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(discardView.getByTestId("start-game-button"))
    fireEvent.press(discardView.getByTestId("discard-game-button"))
    expect(localGameRepository.recentlyDiscarded()?.id).toBe(game.id)
    expect(localGameRepository.loadHistory()[0]).toMatchObject({ id: game.id, status: "abandoned" })
    expect(report).not.toHaveBeenCalledWith(
      "game_abandoned",
      expect.anything(),
      "local",
      expect.anything(),
    )
    discardView.unmount()

    const nextView = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(nextView.getByTestId("start-game-button"))
    expect(localGameRepository.recentlyDiscarded()).toBeUndefined()
    expect(report).toHaveBeenCalledWith(
      "game_abandoned",
      expect.objectContaining({ id: game.id }),
      "local",
      "new_game_prompt",
    )
    report.mockRestore()
  })

  it("keeps the current game and confirmation when saving its result fails", () => {
    const game = createLocalGame({
      startingLife: 20,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    const archive = jest.spyOn(localGameRepository, "archiveGame").mockImplementationOnce(() => {
      throw new Error("Could not save result")
    })
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("start-game-button"))
    fireEvent.press(view.getByTestId("end-game-result-draw"))
    fireEvent.press(view.getByTestId("confirm-end-game-button"))
    expect(view.getByText("Could not save result")).toBeTruthy()
    expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
    expect(view.getByTestId("end-game-dialog")).toBeTruthy()
    archive.mockRestore()
    fireEvent.press(view.getByTestId("discard-game-button"))
    const started = localGameRepository.loadActiveGame()?.id
    expect(started).toEqual(expect.any(String))
    expect(started).not.toBe(game.id)
    expect(localGameRepository.loadHistoryDetail(game.id)?.game.status).toBe("abandoned")
  })

  it("saves player identity without resetting the active game", () => {
    const game = createLocalGame({
      startingLife: 40,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 17
    localGameRepository.saveActiveGame(game)
    mockSearchParams = { setup: "1" }
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.changeText(view.getByTestId("player-name-1"), "Alex")
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(localGameRepository.loadActiveGame()).toMatchObject({
      id: game.id,
      startingLife: 40,
      players: [
        { id: game.players[0].id, name: "Alex", life: 17 },
        { id: game.players[1].id, name: "Two", life: 40 },
      ],
    })
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("uses the shared setup route for connected games", () => {
    mockSearchParams = { mode: "connected" }
    mockConnectedFeed = {
      activeGames: [
        {
          publicId: "active-game",
          status: "active",
          isHost: false,
          playerCount: 2,
          ruleset: "commander",
          updatedAt: Date.now(),
        },
      ],
    }
    const view = render(
      <ThemeProvider initialContext="light">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )

    expect(view.getByTestId("host-connected-button")).toBeTruthy()
    fireEvent.press(view.getByTestId("join-with-code-button"))
    expect(router.push).toHaveBeenCalledWith("/connected/join")
    fireEvent.press(view.getByTestId("setup-status"))
    fireEvent.press(view.getByTestId("resume-connected-active-game"))
    expect(router.replace).toHaveBeenCalledWith({
      pathname: "/connected/game/[gameId]",
      params: { gameId: "active-game" },
    })
    fireEvent.press(view.getByTestId("mode-local"))
    expect(view.getByTestId("start-game-button")).toBeTruthy()
  })

  it("publishes the running local game under the chosen seat, then hands it to the server", () => {
    const game = createLocalGame({
      startingLife: 40,
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 38
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="dark">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("connect-local-button"))
    fireEvent.press(view.getByTestId("host-seat-2"))
    expect(mockPublish).toHaveBeenCalledWith(game.players[1].id)

    publishedReporter?.({ publicId: "published-public-id", manualCode: "AB12CD" })
    // The server owns the game once it is published, so the local copy must not linger.
    expect(localGameRepository.loadActiveGame()).toBeNull()
    expect(router.replace).toHaveBeenCalledWith({
      pathname: "/connected/game/[gameId]",
      params: { gameId: "published-public-id", invite: "1" },
    })
  })
})

describe("new local game route while signed in", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockSearchParams = {}
    mockSignedInAs = "owner-a"
  })
  afterEach(() => {
    localGameRepository.clearActiveGame()
    localGameRepository.saveMeSeat(undefined)
  })

  it("carries the picked seat and deck from a fresh New Game into the started game", async () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("game-picker-trigger"))
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    fireEvent.press(view.getByTestId("me-seat"))
    fireEvent.press(view.getByTestId("me-seat-option-1"))
    fireEvent.press(view.getByTestId("me-deck"))
    fireEvent.press(view.getByTestId("me-deck-option-v-atraxa"))
    fireEvent.press(view.getByTestId("start-game-button"))

    await waitFor(() => expect(router.dismissTo).toHaveBeenCalled())
    const call = (router.dismissTo as jest.Mock).mock.calls.at(-1)?.[0] as {
      params: { prepared: string }
    }
    const prepared = JSON.parse(call.params.prepared) as Parameters<typeof createLocalGame>[0]
    expect(prepared).toMatchObject({
      system: "mtg",
      format: "commander",
      account: { ownerId: "owner-a", meSeat: 1, deckVersionId: "v-atraxa", deckName: "Atraxa" },
    })
    const game = createLocalGame(prepared)
    expect(game.account).toEqual({
      ownerId: "owner-a",
      mePlayerId: game.players[1].id,
      deckVersionId: "v-atraxa",
      deckName: "Atraxa",
      freeMulligans: "first",
    })
    expect(localGameRepository.loadMeSeat()).toBe(1)
  })

  it("persists seat and deck picks for a running game opened without the setup flag", async () => {
    const game = createLocalGame({
      startingLife: 40,
      system: "mtg",
      format: "commander",
      players: [
        { name: "One", color: "#000" },
        { name: "Two", color: "#111" },
      ],
    })
    game.players[0].life = 37
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="light">
        <NewLocalGameRoute />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("me-seat"))
    fireEvent.press(view.getByTestId("me-seat-option-0"))
    fireEvent.press(view.getByTestId("me-deck"))
    fireEvent.press(view.getByTestId("me-deck-option-v-atraxa"))
    await waitFor(() =>
      expect(localGameRepository.loadActiveGame()?.account).toEqual({
        ownerId: "owner-a",
        mePlayerId: game.players[0].id,
        deckVersionId: "v-atraxa",
        deckName: "Atraxa",
      }),
    )
    fireEvent.changeText(view.getByTestId("player-name-2"), "Grace")
    fireEvent(view.getByTestId("player-name-2"), "blur")
    expect(localGameRepository.loadActiveGame()).toMatchObject({
      players: [{ name: "One", life: 37 }, { name: "Grace" }],
      account: { ownerId: "owner-a", mePlayerId: game.players[0].id },
    })
  })
})

function expectSetup(
  view: Pick<ReturnType<typeof within>, "getByTestId" | "queryByTestId">,
  players: number,
  life?: number,
) {
  expect(view.getByTestId(`player-count-${players}`).props.accessibilityState.selected).toBe(true)
  if (life === undefined) return
  const chip =
    view.queryByTestId(`starting-counter-${life}`) ?? view.getByTestId("starting-counter-custom")
  expect(chip.props.accessibilityState.selected).toBe(true)
}
