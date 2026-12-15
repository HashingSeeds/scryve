import { AppState, Pressable, StyleSheet } from "react-native"
import { router } from "expo-router"
import { act, fireEvent, render, waitFor } from "@testing-library/react-native"

import { AUTH_LOAD_TIMEOUT_MS } from "@/features/auth/authLoadTimeout"
import type { ResumableGame } from "@/features/connected/connectedCopy"
import { ConnectedGameRepository, connectedDeploymentScope } from "@/features/connected/persistence"
import {
  applyGameCommand,
  asActorId,
  asDeviceId,
  asOperationId,
  createLocalGame,
  PLAYER_COLORS,
} from "@/features/game/domain"
import {
  DEFAULT_LOCAL_SETTINGS,
  LOCAL_KEYS,
  localGameRepository,
} from "@/features/game/localPersistence"
import { i18n } from "@/i18n"
import { ThemeProvider } from "@/theme/context"
import { darkTheme } from "@/theme/theme"
import * as crashReporting from "@/utils/crashReporting"
import { storage } from "@/utils/storage"

import { refuseWrites } from "./support/memoryStorage"
import Index from "../src/app/index"

const mockOpenAuth = jest.fn()
const mockRedirect = jest.fn()
const mockFocusEffects: (() => void)[] = []
let mockSearchParams: Record<string, string> = {}
let mockAuth: {
  isLoaded: boolean
  isSignedIn: boolean
  userId?: string
  sessionHint?: { userId: string | null }
} = {
  isLoaded: true,
  isSignedIn: false,
}

function refocusAfter(mutate: () => void) {
  act(() => {
    mutate()
    mockFocusEffects[mockFocusEffects.length - 1]?.()
  })
}

jest.mock("@/features/connected/ConnectedSetupSource", () => ({ ConnectedSetupSource: () => null }))
jest.mock("@/features/decks/LocalDeckChoicesSource", () => ({ LocalDeckChoicesSource: () => null }))
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockSearchParams,
  useFocusEffect: (effect: () => void) => {
    mockFocusEffects.push(effect)
    require("react").useEffect(effect, [effect])
  },
  Redirect: (props: unknown) => {
    mockRedirect(props)
    return null
  },
}))
let mockStoreUpdate: { labelTx: "play:launch.openAppStore"; url: string } | null = null
const mockUpdateFromStore = jest.fn()
jest.mock("@/features/updates/storeUpdate", () => ({
  ...jest.requireActual("@/features/updates/storeUpdate"),
  useStoreUpdate: () => mockStoreUpdate,
  updateFromStore: () => mockUpdateFromStore(),
}))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ ...mockAuth, openAuth: mockOpenAuth }),
}))

const RESUME_OWNER = "resume-test-user"
const signedInAs = (userId: string) => ({ isLoaded: true, isSignedIn: true, userId })
const RESUME_PUBLIC_IDS = ["resume-newer", "resume-older", "resume-lobby"] as const

function resumeRepository() {
  return new ConnectedGameRepository(undefined, RESUME_OWNER, {}, connectedDeploymentScope())
}

function seedResume(game: ResumableGame) {
  resumeRepository().syncResumeIndex([game], true)
}

function clearResume() {
  const repository = resumeRepository()
  for (const publicId of RESUME_PUBLIC_IDS) repository.removeResumeEntry(publicId)
}

describe("shipping index route", () => {
  beforeEach(() => {
    localGameRepository.restoreDiscarded()
    localGameRepository.clearActiveGame()
    localGameRepository.saveSettings(DEFAULT_LOCAL_SETTINGS)
    mockFocusEffects.length = 0
    mockSearchParams = {}
    mockAuth = signedInAs(RESUME_OWNER)
    jest.clearAllMocks()
    clearResume()
  })

  afterEach(() => act(clearResume))

  it("launches directly into an ephemeral play mat", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(localGameRepository.loadActiveGame()).toBeNull()
  })

  it("names the default seats in the player's language", async () => {
    const language = i18n.language
    await i18n.changeLanguage("es")
    try {
      const view = render(
        <ThemeProvider initialContext="light">
          <Index />
        </ThemeProvider>,
      )
      for (const card of view.getAllByTestId(/^life-card-seat-\d+$/))
        fireEvent(card, "layout", { nativeEvent: { layout: { width: 300, height: 400 } } })
      expect(view.getAllByText("Jugador 1").length).toBeGreaterThan(0)
    } finally {
      await i18n.changeLanguage(language)
    }
  })

  it("asks a fresh install what they play before the first board", () => {
    localGameRepository.saveSettings({ ...DEFAULT_LOCAL_SETTINGS, askWhatYouPlay: true })
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    expect(view.getByText("What do you play?")).toBeTruthy()
    expect(view.queryByTestId("game-board")).toBeNull()

    fireEvent.press(view.getByTestId("game-type-pokemon-standard"))
    fireEvent.press(view.getByTestId("what-you-play-start"))

    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(localGameRepository.loadSettings()).toEqual({
      ...DEFAULT_LOCAL_SETTINGS,
      defaultSystem: "pokemon",
      defaultFormat: "standard",
      defaultPlayerCount: 2,
      defaultStartingLife: 6,
    })
  })

  it.each(["Continue", "Finish game", "Discard"])(
    "handles %s from the themed stale game page",
    (choice) => {
      const game = createLocalGame({
        players: [
          { name: "Player 1", color: PLAYER_COLORS[0] },
          { name: "Player 2", color: PLAYER_COLORS[1] },
        ],
        startingLife: 20,
      })
      game.players[0].life = 19
      game.updatedAt = Date.now() - 25 * 60 * 60 * 1000
      localGameRepository.saveActiveGame(game)

      const view = render(
        <ThemeProvider initialContext="dark">
          <Index />
        </ThemeProvider>,
      )

      expect(view.getByText("Continue game?")).toBeTruthy()
      expect(view.getByRole("button", { name: "Continue" })).toHaveStyle({
        backgroundColor: darkTheme.colors.tint,
      })
      expect(view.queryByTestId("game-board")).toBeNull()
      fireEvent.press(view.getByRole("button", { name: choice }))
      expect(view.queryByText("Continue game?")).toBeNull()
      expect(view.getByTestId("game-board")).toBeTruthy()
      if (choice === "Discard") {
        expect(localGameRepository.loadActiveGame()).toBeNull()
      } else {
        expect(localGameRepository.loadActiveGame()?.id).toBe(game.id)
        expect(view.getByText("19")).toBeTruthy()
        if (choice === "Finish game") expect(view.getByTestId("end-game-dialog")).toBeTruthy()
      }
    },
  )

  it("still leaves a stale game and reports the crash when Discard cannot write history", () => {
    const crash = jest.spyOn(crashReporting, "reportCrash").mockImplementation(() => undefined)
    const game = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    game.players[0].life = 19
    game.updatedAt = Date.now() - 25 * 60 * 60 * 1000
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    const refuse = refuseWrites(storage, LOCAL_KEYS.historyIndex)
    fireEvent.press(view.getByRole("button", { name: "Discard" }))
    refuse.mockRestore()

    expect(view.queryByText("Continue game?")).toBeNull()
    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(view.queryByTestId("game-discarded-toast")).toBeNull()
    expect(localGameRepository.loadActiveGame()).toBeNull()
    expect(crash).toHaveBeenCalledTimes(1)
    crash.mockRestore()
  })

  it("files a stale game Discard sets aside, and Undo brings it back without asking again", async () => {
    const game = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    game.players[0].life = 19
    game.updatedAt = Date.now() - 25 * 60 * 60 * 1000
    localGameRepository.saveActiveGame(game)
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByRole("button", { name: "Discard" }))
    expect(localGameRepository.loadHistory()[0]).toMatchObject({ id: game.id, status: "abandoned" })
    await waitFor(() => expect(view.getByTestId("game-discarded-toast")).toBeTruthy())
    fireEvent.press(view.getByTestId("game-discarded-undo-button"))

    expect(localGameRepository.loadActiveGame()).toEqual(game)
    expect(localGameRepository.loadHistory()).toEqual([])
    refocusAfter(() => undefined)
    expect(view.queryByText("Continue game?")).toBeNull()
    expect(view.getByText("19")).toBeTruthy()
  })

  it("asks about the game in play, not the one loaded at launch, when reopened a day later", () => {
    const game = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    const appState = jest.spyOn(AppState, "addEventListener")
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByLabelText("Seat 1, Player 1, subtract 1 life"))

    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60 * 1000)
    act(() => appState.mock.calls.forEach(([, listener]) => listener("active")))
    view.rerender(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByRole("button", { name: "Continue" }))

    expect(view.getByText("18")).toBeTruthy()
    jest.restoreAllMocks()
  })

  it("asks about an untouched game when the app comes back a day later", () => {
    const game = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    game.players[0].life = 19
    localGameRepository.saveActiveGame(game)
    const appState = jest.spyOn(AppState, "addEventListener")
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-board")).toBeTruthy()

    jest.spyOn(Date, "now").mockReturnValue(Date.now() + 25 * 60 * 60 * 1000)
    act(() => appState.mock.calls.forEach(([, listener]) => listener("active")))

    expect(view.getByText("Continue game?")).toBeTruthy()
    jest.restoreAllMocks()
  })

  it("keeps a game saved by a newer version until the player confirms deleting it", async () => {
    storage.set(
      LOCAL_KEYS.active,
      JSON.stringify({ schemaVersion: 3, game: {}, eventChunkCount: 0 }),
    )

    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )

    expect(view.getByText("This game needs an update")).toBeTruthy()
    expect(view.queryByTestId("game-board")).toBeNull()
    await act(async () => {
      fireEvent.press(view.getByRole("button", { name: "Check for updates" }))
    })
    expect(view.getByText(/No update is available yet/)).toBeTruthy()

    fireEvent.press(view.getByRole("button", { name: "Contact Support" }))
    expect(router.push).toHaveBeenCalledWith("/support")

    fireEvent.press(view.getByRole("button", { name: "Delete game" }))
    fireEvent.press(view.getByTestId("newer-game-delete-cancel"))
    expect(localGameRepository.hasNewerActiveGame()).toBe(true)

    fireEvent.press(view.getByRole("button", { name: "Delete game" }))
    fireEvent.press(view.getByTestId("newer-game-delete-confirm"))
    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(localGameRepository.hasNewerActiveGame()).toBe(false)
  })

  it("sends a game saved by a newer version to the store once the store has a newer build", async () => {
    storage.set(
      LOCAL_KEYS.active,
      JSON.stringify({ schemaVersion: 3, game: {}, eventChunkCount: 0 }),
    )
    const screen = () => (
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>
    )
    const view = render(screen())
    await act(async () => {
      fireEvent.press(view.getByRole("button", { name: "Check for updates" }))
    })
    expect(view.getByText(/No update is available yet/)).toBeTruthy()

    mockStoreUpdate = { labelTx: "play:launch.openAppStore", url: "https://apps.example/scryve" }
    view.rerender(screen())

    expect(view.queryByText(/No update is available yet/)).toBeNull()
    expect(view.queryByRole("button", { name: "Check for updates" })).toBeNull()
    fireEvent.press(view.getByRole("button", { name: "Open App Store" }))
    expect(mockUpdateFromStore).toHaveBeenCalled()
    mockStoreUpdate = null
  })

  it("uses saved system defaults on the immediate play mat", () => {
    localGameRepository.saveSettings({
      ...DEFAULT_LOCAL_SETTINGS,
      defaultSystem: "ygo",
      defaultFormat: "advanced",
      defaultPlayerCount: 2,
      defaultStartingLife: 8000,
    })

    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )

    expect(view.getAllByText("8000")).toHaveLength(2)
  })

  it("shows the newly prepared game when setup returns to the mounted board", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )
    expect(view.getByLabelText("4 player life grid")).toBeTruthy()

    mockSearchParams = {
      destination: "play",
      prepared: JSON.stringify({
        players: PLAYER_COLORS.slice(0, 3).map((color, index) => ({
          name: `Player ${index + 1}`,
          color,
        })),
        startingLife: 30,
      }),
    }
    view.rerender(
      <ThemeProvider initialContext="dark">
        <Index />
      </ThemeProvider>,
    )

    expect(view.getByLabelText("3 player life grid")).toBeTruthy()
    expect(view.getAllByText("30")).toHaveLength(3)
  })

  it("picks up a launch destination saved while it stayed mounted", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )
    expect(view.getByTestId("game-board")).toBeTruthy()

    refocusAfter(() =>
      localGameRepository.saveSettings({
        ...DEFAULT_LOCAL_SETTINGS,
        launchDestination: "decks",
      }),
    )

    expect(view.queryByTestId("game-board")).toBeNull()
  })

  it("changes a fresh board from the Game sheet without leaving it", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )
    jest.mocked(router.push).mockClear()

    fireEvent.press(view.getByTestId("game-menu-button"))
    fireEvent.press(view.getByTestId("setup-button"))
    expect(view.queryByTestId("game-sheet-new-game")).toBeNull()
    fireEvent.press(view.getByTestId("player-count-3"))
    expect(router.push).not.toHaveBeenCalled()
    expect(view.getAllByTestId(/^life-card-seat-\d+$/)).toHaveLength(3)
  })

  function seedStartedLocal(updatedAt: number) {
    const fresh = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    const started = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      {
        actorId: asActorId("local"),
        deviceId: asDeviceId("device"),
        now: () => Date.now(),
        operationId: () => asOperationId("op-1"),
      },
    )
    localGameRepository.saveActiveGame({ ...started, updatedAt })
  }

  function renderIndex() {
    return render(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )
  }

  it("resumes the connected board when its resume is newer than the local game", () => {
    const now = Date.now()
    seedStartedLocal(now - 60_000)
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: now,
    })

    const view = renderIndex()

    expect(view.queryByTestId("game-board")).toBeNull()
    expect(mockRedirect).toHaveBeenCalledWith({
      href: {
        pathname: "/connected/game/[gameId]",
        params: { gameId: "resume-newer" },
      },
    })
  })

  it("sends a lobby resume to the lobby instead of the board", () => {
    seedResume({
      publicId: "resume-lobby",
      status: "lobby",
      isHost: false,
      playerCount: 3,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    renderIndex()

    expect(mockRedirect).toHaveBeenCalledWith({
      href: {
        pathname: "/connected/lobby/[gameId]",
        params: { gameId: "resume-lobby" },
      },
    })
  })

  it("keeps the local game when it is newer than the connected resume", () => {
    const now = Date.now()
    seedStartedLocal(now)
    seedResume({
      publicId: "resume-older",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: now - 60_000,
    })

    const view = renderIndex()

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(view.getByTestId("game-board")).toBeTruthy()
  })

  it("redirects when a newer connected resume lands while play is open", () => {
    const now = Date.now()
    seedStartedLocal(now)
    const view = renderIndex()
    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(mockRedirect).not.toHaveBeenCalled()

    act(() => {
      seedResume({
        publicId: "resume-newer",
        status: "active",
        isHost: true,
        playerCount: 2,
        ruleset: "standard",
        updatedAt: now + 60_000,
      })
    })

    expect(mockRedirect).toHaveBeenCalledWith({
      href: {
        pathname: "/connected/game/[gameId]",
        params: { gameId: "resume-newer" },
      },
    })
  })

  it.each([
    ["nobody is signed in", { isLoaded: true, isSignedIn: false }],
    ["another account is signed in", signedInAs("someone-else")],
  ])("stays on local play when %s", (_, auth) => {
    mockAuth = auth
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    const view = renderIndex()

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(view.getByTestId("game-board")).toBeTruthy()
  })

  it("waits for the session to restore before resuming instead of flashing local play", () => {
    mockAuth = { isLoaded: false, isSignedIn: false }
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    const view = renderIndex()
    expect(view.queryByTestId("game-board")).toBeNull()
    expect(mockRedirect).not.toHaveBeenCalled()

    mockAuth = signedInAs(RESUME_OWNER)
    view.rerender(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )

    expect(mockRedirect).toHaveBeenCalledWith({
      href: {
        pathname: "/connected/game/[gameId]",
        params: { gameId: "resume-newer" },
      },
    })
  })

  it("resumes the hinted account's game on the first render while Clerk loads", () => {
    mockAuth = { isLoaded: false, isSignedIn: false, sessionHint: { userId: RESUME_OWNER } }
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    renderIndex()

    expect(mockRedirect).toHaveBeenCalledWith({
      href: {
        pathname: "/connected/game/[gameId]",
        params: { gameId: "resume-newer" },
      },
    })
  })

  it("shows local play at once when the last session signed out, even with saved games", () => {
    mockAuth = { isLoaded: false, isSignedIn: false, sessionHint: { userId: null } }
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    const view = renderIndex()

    expect(view.getByTestId("game-board")).toBeTruthy()
    expect(mockRedirect).not.toHaveBeenCalled()
  })

  it.each([
    ["never loads", { isLoaded: false, isSignedIn: false }],
    ["never reports a user id", { isLoaded: true, isSignedIn: true }],
  ])("falls back to local play when the session %s", (_, auth) => {
    jest.useFakeTimers()
    try {
      mockAuth = auth
      seedResume({
        publicId: "resume-newer",
        status: "active",
        isHost: true,
        playerCount: 2,
        ruleset: "standard",
        updatedAt: Date.now(),
      })

      const view = renderIndex()
      expect(view.queryByTestId("game-board")).toBeNull()

      act(() => void jest.advanceTimersByTime(AUTH_LOAD_TIMEOUT_MS))

      expect(view.getByTestId("game-board")).toBeTruthy()
      expect(mockRedirect).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("shows local play while the session restores when no game can be resumed", () => {
    mockAuth = { isLoaded: false, isSignedIn: false }

    expect(renderIndex().getByTestId("game-board")).toBeTruthy()
  })

  it("never redirects explicit play intent", () => {
    mockSearchParams = { destination: "play" }
    seedResume({
      publicId: "resume-newer",
      status: "active",
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: Date.now(),
    })

    const view = renderIndex()

    expect(mockRedirect).not.toHaveBeenCalled()
    expect(view.getByTestId("game-board")).toBeTruthy()
  })

  it("styles stale-game prompt actions with the themed choice treatment", () => {
    const fresh = createLocalGame({
      players: [
        { name: "Player 1", color: PLAYER_COLORS[0] },
        { name: "Player 2", color: PLAYER_COLORS[1] },
      ],
      startingLife: 20,
    })
    const started = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      {
        actorId: asActorId("local"),
        deviceId: asDeviceId("device"),
        now: () => Date.now(),
        operationId: () => asOperationId("operation-test-0001"),
      },
    )
    localGameRepository.saveActiveGame({
      ...started,
      updatedAt: Date.now() - 25 * 60 * 60 * 1000,
    })

    const view = render(
      <ThemeProvider initialContext="light">
        <Index />
      </ThemeProvider>,
    )
    for (const [label, borderWidth] of [
      ["Continue", undefined],
      ["Finish game", 2],
      ["Discard", 2],
    ] as const) {
      let node = view.getByText(label)
      while (node && node.type !== Pressable) node = node.parent as typeof node
      const style =
        typeof node.props.style === "function"
          ? node.props.style({ pressed: false })
          : node.props.style
      const flat = StyleSheet.flatten(style)
      expect(flat.borderRadius).toBe(darkTheme.radius.xl)
      if (borderWidth !== undefined) expect(flat.borderWidth).toBe(borderWidth)
    }
  })
})
