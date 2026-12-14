import { Dimensions, StyleSheet } from "react-native"
import { NetworkStateType, useNetworkState } from "expo-network"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react-native"

import { Screen } from "@/components/Screen"
import { SelectField } from "@/components/SelectField"
import * as authAccess from "@/features/auth/AuthContext"
import { ConnectedHostSource } from "@/features/connected/ConnectedHostSource"
import {
  ConnectedProfileProvider,
  resetConnectedProfileBootstrapForTests,
} from "@/features/connected/useConnectedProfile"
import { clearGuestDecks, loadGuestDecks, saveGuestDeck } from "@/features/decks/guestDeck"
import {
  applyGameCommand,
  asDeviceId,
  createLocalGame,
  defaultCommandContext,
} from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { deckFingerprint } from "@/features/stats/deckFingerprint"
import { ThemeProvider } from "@/theme/context"

import { NewGameScreen, type ConnectedHostFeed, type NewGameScreenProps } from "./NewGameScreen"
import { PLANAR_DECKS, SCHEME_DECKS } from "../../convex/lib/modeDecks"
import { NO_SYSTEM_SETTINGS } from "../../test/fixtures/localSettings"
import {
  connectedHarness,
  mockAbandon,
  mockCreateLobby,
  mockLeave,
  mockSyncUser,
  resetConnectedHarness,
  themed,
} from "../../test/support/connectedHarness"

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("@/features/billing/config", () => ({
  ...jest.requireActual<typeof import("@/features/billing/config")>("@/features/billing/config"),
  SIGNED_OUT_PURCHASES: true,
}))
const mockBillingConfig = jest.requireMock<{ SIGNED_OUT_PURCHASES: boolean }>(
  "@/features/billing/config",
)
jest.mock("@clerk/expo", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createClerkMock(),
)
jest.mock("convex/react", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createConvexReactMock(),
)
jest.mock("../../convex/_generated/api", () =>
  jest
    .requireActual<typeof import("../../test/support/connectedHarness")>(
      "../../test/support/connectedHarness",
    )
    .createGeneratedApiMock(),
)

jest.mock("@/features/decks/deckVersionsCache", () => ({
  DeckVersionCacheRepository: jest
    .fn()
    .mockImplementation(() => ({ loadCards: () => undefined, mappedVersionId: () => undefined })),
}))
jest.mock("@/features/decks/decksSync", () => ({
  ...jest.requireActual("@/features/decks/decksSync"),
  DeckSyncRepository: jest.fn().mockImplementation(() => ({ loadShelf: () => [] })),
}))

jest.mock("@/features/stats/deckFingerprint", () => ({
  deckFingerprint: jest.fn(async () => `v1:${"a".repeat(64)}`),
}))

function setup(overrides: Partial<NewGameScreenProps> = {}) {
  return render(
    <ThemeProvider initialContext="light">
      <NewGameScreen
        defaults={NO_SYSTEM_SETTINGS}
        mode="local"
        onModeChange={jest.fn()}
        onBack={jest.fn()}
        onStartLocal={jest.fn()}
        {...overrides}
      />
    </ThemeProvider>,
  )
}

function openOptions() {
  fireEvent.press(screen.getByTestId("setup-change-button"))
}

function closeOptions() {
  fireEvent.press(screen.getByTestId("setup-options-done"))
}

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

/** A two-player local game in progress, which puts the setup screen in its managing state. */
function runningLocalGame() {
  return createLocalGame({
    players: [
      { name: "Ada", color: "#FF0000" },
      { name: "Grace", color: "#0000FF" },
    ],
    startingLife: 20,
    system: "mtg",
    format: "commander",
  })
}

const readyHost: ConnectedHostFeed = {
  ready: true,
  busy: false,
  host: jest.fn(),
  exitGame: jest.fn(async () => true),
}

function hostSetup(onLobbyCreated: (lobby: { publicId: string }) => void) {
  return themed(
    <ConnectedProfileProvider>
      <ConnectedHostSource onLobbyCreated={onLobbyCreated}>
        {(connected) => (
          <NewGameScreen
            defaults={NO_SYSTEM_SETTINGS}
            mode="connected"
            onModeChange={jest.fn()}
            onBack={jest.fn()}
            onStartLocal={jest.fn()}
            connected={connected}
          />
        )}
      </ConnectedHostSource>
    </ConnectedProfileProvider>,
  )
}

describe("NewGameScreen", () => {
  beforeEach(() => {
    mockBillingConfig.SIGNED_OUT_PURCHASES = true
    const {
      freeMulligans: _rules,
      firstPlayer: _modes,
      ...settings
    } = localGameRepository.loadSettings()
    localGameRepository.saveSettings(settings)
    clearGuestDecks()
    jest
      .mocked(deckFingerprint)
      .mockReset()
      .mockResolvedValue(`v1:${"a".repeat(64)}`)
    resetConnectedHarness()
    resetConnectedProfileBootstrapForTests()
  })
  afterEach(() => jest.restoreAllMocks())

  it("gives each 2HG team one color, picked from its swatch, and locks it in each player's sheet", () => {
    const onStartLocal = jest.fn()
    const view = setup({
      defaults: { ...NO_SYSTEM_SETTINGS, defaultSystem: "mtg", defaultFormat: "commander" },
      onStartLocal,
    })
    fireEvent.press(view.getByTestId("game-type-2hg-commander"))
    fireEvent.press(view.getByTestId("team-color-1"))
    expect(view.getByTestId("team-colors-1-39755c")).toBeDisabled()
    fireEvent.press(view.getByTestId("team-color-2"))
    expect(view.queryByTestId("team-colors-1")).toBeNull()
    fireEvent.press(view.getByTestId("team-colors-2-117b9c"))
    expect(view.queryByTestId("team-colors-2")).toBeNull()

    fireEvent.press(view.getByTestId("player-appearance-4"))
    expect(view.getByTestId("appearance-color-a33a52")).toBeDisabled()
    fireEvent.press(view.getByTestId("appearance-team-color"))
    expect(view.queryByTestId("local-appearance-dialog")).toBeNull()
    expect(view.getByTestId("team-colors-2")).toBeTruthy()

    fireEvent.press(view.getByTestId("start-game-button"))
    const [players] = onStartLocal.mock.calls[0]
    expect(players.map(({ color }: { color: string }) => color)).toEqual([
      "#B85636",
      "#B85636",
      "#117B9C",
      "#117B9C",
    ])
  })

  it("keeps arriving games out of the setup form until requested", () => {
    const props = {
      defaults: NO_SYSTEM_SETTINGS,
      mode: "connected" as const,
      onModeChange: jest.fn(),
      onBack: jest.fn(),
      onStartLocal: jest.fn(),
      onResumeConnected: jest.fn(),
    }
    const view = render(themed(<NewGameScreen {...props} connected={readyHost} />))
    const form = view.UNSAFE_getByType(Screen)
    expect(view.queryByTestId("setup-status")).toBeNull()
    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    view.rerender(
      themed(
        <NewGameScreen
          {...props}
          connected={{
            ...readyHost,
            activeGames: [
              {
                publicId: "arriving",
                status: "active",
                isHost: true,
                playerCount: 2,
                ruleset: "standard",
                updatedAt: 1,
              },
            ],
          }}
        />,
      ),
    )
    expect(view.queryByTestId("resume-connected-arriving")).toBeNull()
    expectSetup(within(form), 3, 20)
    expect(within(form).queryByText("Games in progress")).toBeNull()
    fireEvent.press(view.getByTestId("setup-back"))
    expect(props.onResumeConnected).toHaveBeenCalledWith(
      expect.objectContaining({ publicId: "arriving" }),
    )
  })

  it("keeps the Connect label and sends a signed-out host to the account gate, continuing to the seat picker after sign-in", () => {
    const publish = jest.fn()
    const request = jest.fn()
    const localGame = runningLocalGame()
    const baseProps = {
      defaults: NO_SYSTEM_SETTINGS,
      mode: "local" as const,
      onModeChange: jest.fn(),
      onBack: jest.fn(),
      onStartLocal: jest.fn(),
      localGame,
    }
    const view = render(
      themed(
        <NewGameScreen
          {...baseProps}
          localConnect={{ publish, ready: true, access: { label: "Sign in to host", request } }}
        />,
      ),
    )

    const button = view.getByTestId("connect-local-button")
    expect(button).toHaveTextContent("Connect")
    fireEvent.press(button)

    expect(request).toHaveBeenCalledWith("Sign in to move this game online so others can join.")
    expect(view.queryByTestId("host-seat-dialog")).toBeNull()
    expect(publish).not.toHaveBeenCalled()

    view.rerender(themed(<NewGameScreen {...baseProps} localConnect={{ publish, ready: false }} />))
    expect(view.queryByTestId("host-seat-dialog")).toBeNull()

    view.rerender(themed(<NewGameScreen {...baseProps} localConnect={undefined} />))
    expect(view.queryByTestId("host-seat-dialog")).toBeNull()

    view.rerender(themed(<NewGameScreen {...baseProps} localConnect={{ publish, ready: true }} />))
    expect(view.getByTestId("host-seat-dialog")).toBeTruthy()
  })

  it("hides the connect action without a local game to connect", () => {
    expect(
      setup({ localConnect: { publish: jest.fn() } }).queryByTestId("connect-local-button"),
    ).toBeNull()
    expect(
      setup({ localGame: runningLocalGame() }).queryByTestId("connect-local-button"),
    ).toBeNull()
  })

  it("returns to a running game from the header, keeping the footer the same height", () => {
    expect(setup().queryByTestId("setup-status")).toBeNull()
    expect(setup({ mode: "connected" }).queryByTestId("setup-status")).toBeNull()
    expect(setup().getByTestId("setup-back")).toHaveTextContent("Play")
    const onBack = jest.fn()
    const view = setup({ localGame: runningLocalGame(), onBack })
    expect(view.queryByTestId("setup-status")).toBeNull()
    expect(view.getByTestId("setup-back")).toHaveTextContent("Game")
    fireEvent.press(view.getByTestId("setup-back"))
    expect(onBack).toHaveBeenCalledTimes(1)

    const hosted = {
      publicId: "hosted",
      status: "active" as const,
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const connected = { ...readyHost, activeGames: [hosted] }
    const onResumeConnected = jest.fn()
    for (const localGame of [runningLocalGame(), undefined]) {
      const withConnected = setup({ localGame, connected, onResumeConnected })
      expect(withConnected.getByTestId("setup-status")).toHaveTextContent("Games in progress")
    }
  })

  it("surfaces a hosted live game in local setup only", () => {
    const onResumeConnected = jest.fn()
    const hosted = {
      publicId: "hosted-game",
      status: "active" as const,
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const local = setup({
      connected: { ...readyHost, activeGames: [hosted] },
      onResumeConnected,
    })
    fireEvent.press(local.getByTestId("resume-hosted-connected-button"))
    expect(onResumeConnected).toHaveBeenCalledWith(hosted)

    const connected = setup({
      mode: "connected",
      connected: { ...readyHost, activeGames: [hosted] },
      onResumeConnected,
    })
    expect(connected.queryByTestId("resume-hosted-connected-button")).toBeNull()
  })

  it("starts the account seat at its hero deck's life once the deck list loads", async () => {
    const onStartLocal = jest.fn()
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 40,
      system: "fab",
      format: "cc",
      account: { ownerId: "owner-a", meSeat: 1, deckVersionId: "v-hero", deckName: "Dash" },
    })
    const view = setup({ onStartLocal, initialGame, account: { ownerId: "owner-a" } })
    expect(screen.getByTestId("start-game-button")).toBeDisabled()

    view.rerender(
      <ThemeProvider initialContext="light">
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="local"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          initialGame={initialGame}
          account={{
            ownerId: "owner-a",
            decks: [
              { versionId: "v-hero", name: "Dash", system: "fab", format: "cc", startingValue: 36 },
            ],
          }}
        />
      </ThemeProvider>,
    )
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    const [players, startingLife] = onStartLocal.mock.calls[0]
    expect(startingLife).toBe(40)
    expect(players[0].startingLife).toBeUndefined()
    expect(players[1]).toMatchObject({ startingLife: 36 })
  })

  it("starts a picked hero deck at its latest life after the deck list refreshes", async () => {
    const onStartLocal = jest.fn()
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 40,
      system: "fab",
      format: "cc",
      account: { ownerId: "owner-a", meSeat: 0 },
    })
    const screenWith = (startingValue: number) => (
      <ThemeProvider initialContext="light">
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="local"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          initialGame={initialGame}
          account={{
            ownerId: "owner-a",
            decks: [
              { versionId: "v-hero", name: "Dash", system: "fab", format: "cc", startingValue },
            ],
          }}
        />
      </ThemeProvider>
    )
    const view = render(screenWith(36))
    fireEvent.press(screen.getByTestId("me-deck"))
    fireEvent.press(screen.getByTestId("me-deck-option-v-hero"))
    view.rerender(screenWith(30))
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal.mock.calls[0][0][0]).toMatchObject({ startingLife: 30 })
  })

  it("keeps a prepared game's hero life for its deck when the deck list is offline", async () => {
    const onStartLocal = jest.fn()
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000", startingLife: 36 },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 40,
      system: "fab",
      format: "cc",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "v-old", deckName: "Dash" },
    })
    setup({ onStartLocal, initialGame, account: { ownerId: "owner-a", decks: "unavailable" } })
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal.mock.calls[0][0][0]).toMatchObject({ startingLife: 36 })
  })

  it("keeps a running 2HG game's team colors when its setup reopens after a swap", () => {
    const onSavePlayers = jest.fn()
    const initialGame = createLocalGame({
      players: ["Ada", "Grace", "Kim", "Lin"].map((name, seat) => ({
        name,
        color: seat % 2 ? "#41476E" : "#B85636",
      })),
      startingLife: 60,
      system: "mtg",
      format: "commander",
      teams: [
        [3, 1],
        [2, 0],
      ],
    })
    const view = setup({ initialGame, onSavePlayers })
    fireEvent.changeText(view.getByTestId("player-name-1"), "Katherine")
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(onSavePlayers.mock.calls[0][0].map(({ color }: { color: string }) => color)).toEqual(
      initialGame.players.map(({ color }) => color),
    )
  })

  it("saves a cleared seat under the default name no other seat holds", () => {
    const onSavePlayers = jest.fn()
    const initialGame = createLocalGame({
      players: [
        { name: "Player 3", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
        { name: "Kim", color: "#00FF00" },
      ],
      startingLife: 20,
    })
    const view = setup({ initialGame, onSavePlayers })
    fireEvent.changeText(view.getByTestId("player-name-3"), "")
    fireEvent(view.getByTestId("player-name-3"), "blur")
    expect(onSavePlayers).toHaveBeenLastCalledWith(
      ["Player 3", "Grace", "Player 4"].map((name) => expect.objectContaining({ name })),
      undefined,
    )
  })

  it("autosaves valid names on blur and confirmed appearances for existing players", () => {
    const onSavePlayers = jest.fn()
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 20,
    })
    const view = setup({ initialGame, onSavePlayers })
    fireEvent.changeText(view.getByTestId("player-name-1"), "Grace")
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(onSavePlayers).not.toHaveBeenCalled()
    fireEvent.changeText(view.getByTestId("player-name-1"), "Katherine")
    expect(onSavePlayers).not.toHaveBeenCalled()
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(onSavePlayers).toHaveBeenLastCalledWith(
      [expect.objectContaining({ name: "Katherine" }), expect.objectContaining({ name: "Grace" })],
      undefined,
    )

    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("player-appearance-1"))
    fireEvent.press(view.getByTestId("appearance-color-117b9c"))
    expect(onSavePlayers).toHaveBeenCalledTimes(1)
    fireEvent.press(view.getByTestId("save-local-appearance-button"))
    expect(onSavePlayers).toHaveBeenLastCalledWith(
      [
        expect.objectContaining({ name: "Katherine", color: "#117B9C" }),
        expect.objectContaining({ name: "Grace" }),
      ],
      undefined,
    )
    expectSetup(view, 3, 20)
  })

  it("shows an autosave failure and lets the player retry on blur", () => {
    const onSavePlayers = jest.fn().mockImplementationOnce(() => {
      throw new Error("Could not save players.")
    })
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 20,
    })
    const view = setup({ initialGame, onSavePlayers })
    fireEvent.changeText(view.getByTestId("player-name-1"), "Katherine")
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(view.getByText("Could not save players.")).toBeTruthy()
    fireEvent(view.getByTestId("player-name-1"), "blur")
    expect(view.queryByText("Could not save players.")).toBeNull()
    expect(onSavePlayers).toHaveBeenCalledTimes(2)
  })

  it("offers only valid layouts for the player count and submits the selection", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })
    openOptions()

    expect(view.getByTestId("player-layout-auto")).toBeTruthy()
    const { width, height } = Dimensions.get("window")
    expect(
      StyleSheet.flatten(
        view.getByTestId("player-layout-auto-preview", {
          includeHiddenElements: true,
        }).props.style,
      ),
    ).toMatchObject({
      aspectRatio: width / height,
    })
    expect(view.queryByTestId("player-layout-tabletop")).toBeNull()
    fireEvent.press(view.getByTestId("player-count-4"))

    expect(view.getByTestId("player-layout-tabletop")).toBeTruthy()
    expect(view.queryByTestId("player-layout-featured-first")).toBeNull()
    fireEvent.press(view.getByTestId("player-layout-tabletop"))
    closeOptions()
    fireEvent.press(view.getByTestId("start-game-button"))

    expect(onStartLocal).toHaveBeenCalledWith(expect.any(Array), 20, {
      layout: "tabletop",
      lifeStep: 1,
    })
  })

  it("preselects the saved system and format defaults", () => {
    const onStartLocal = jest.fn()
    const view = setup({
      onStartLocal,
      defaults: {
        ...NO_SYSTEM_SETTINGS,
        defaultSystem: "ygo",
        defaultFormat: "advanced",
        defaultStartingLife: 8000,
      },
    })

    expect(view.getByTestId("game-type-ygo-advanced").props.accessibilityState.selected).toBe(true)
    expectSetup(view, 2, 8000)
    fireEvent.press(view.getByTestId("start-game-button"))

    expect(onStartLocal).toHaveBeenCalledWith(expect.any(Array), 8000, {
      format: "advanced",
      layout: "auto",
      lifeStep: 1000,
      system: "ygo",
    })
  })

  it("keeps a No system board's setup instead of the saved system default", () => {
    const initialGame = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 40,
    })
    const view = setup({
      initialGame,
      defaults: { ...NO_SYSTEM_SETTINGS, defaultSystem: "mtg", defaultFormat: "commander" },
    })

    expect(view.getByTestId("game-type-none").props.accessibilityState.selected).toBe(true)
    expectSetup(view, 2, 40)
  })

  it("leaves an untouched setup on Back", () => {
    const untouched = { onBack: jest.fn(), onStartLocal: jest.fn() }
    setup(untouched)
    fireEvent.press(screen.getByTestId("setup-back"))
    expect(untouched.onBack).toHaveBeenCalledTimes(1)
    expect(untouched.onStartLocal).not.toHaveBeenCalled()
  })

  it("starts an edited setup on Back", async () => {
    const edited = { onBack: jest.fn(), onStartLocal: jest.fn() }
    setup(edited)
    openOptions()
    fireEvent.press(screen.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(screen.getByTestId("setup-back"))
    await waitFor(() => expect(edited.onStartLocal).toHaveBeenCalledTimes(1))
    expect(edited.onBack).not.toHaveBeenCalled()
  })

  it("falls back to the placeholder name for seats left blank", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })

    fireEvent.changeText(view.getByTestId("player-name-1"), " Ada ")
    fireEvent.press(view.getByTestId("start-game-button"))

    expect(onStartLocal.mock.calls[0][0].map((player: { name: string }) => player.name)).toEqual([
      "Ada",
      "Player 2",
    ])
  })

  function authAs(isSignedIn: boolean) {
    const openAuth = jest.fn()
    jest.spyOn(authAccess, "useAuthAccess").mockReturnValue({
      configured: true,
      isLoaded: true,
      isSignedIn,
      authVisible: false,
      signingOut: false,
      setSigningOut: jest.fn(),
      openAuth,
      closeAuth: jest.fn(),
    })
    return openAuth
  }

  const crownGame = () =>
    createLocalGame({
      players: [
        { name: "Ada", color: "#B85636", shape: "crown" },
        { name: "Grace", color: "#41476E" },
      ],
      startingLife: 20,
    })

  it("keeps saved Pro marks while a signed-in account's billing is still loading", () => {
    authAs(true)
    const view = setup({ initialGame: crownGame() })

    fireEvent.press(view.getByTestId("player-appearance-1"))
    expect(view.getByTestId("appearance-shape-crown")).toHaveProp("accessibilityState", {
      selected: true,
      disabled: false,
    })
  })

  it("keeps a signed-out phone's saved Pro marks, since it can buy Pro without an account", () => {
    authAs(false)
    const view = setup({ initialGame: crownGame() })

    fireEvent.press(view.getByTestId("player-appearance-1"))
    expect(view.getByTestId("appearance-shape-crown")).toHaveProp("accessibilityState", {
      selected: true,
      disabled: false,
    })
  })

  it("on web, gives a signed-out device free marks and explains sign in before opening it", () => {
    mockBillingConfig.SIGNED_OUT_PURCHASES = false
    const openAuth = authAs(false)
    const view = setup({ initialGame: crownGame() })

    fireEvent.press(view.getByTestId("player-appearance-1"))
    expect(view.getByTestId("appearance-shape-heart")).toHaveProp("accessibilityState", {
      selected: true,
      disabled: false,
    })
    fireEvent.press(view.getByTestId("appearance-shape-flame"))
    expect(openAuth).not.toHaveBeenCalled()
    expect(view.getByTestId("pro-sign-in-note")).toBeTruthy()

    fireEvent.press(view.getByTestId("pro-sign-in"))
    expect(openAuth).toHaveBeenCalledTimes(1)
    expect(view.queryByTestId("local-appearance-dialog")).toBeNull()
  })

  it("edits a local player's color and mark from the mark beside their name", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })

    fireEvent.press(view.getByTestId("player-appearance-1"), {
      nativeEvent: { pageX: 22, pageY: 240 },
    })
    expect(view.getByTestId("local-appearance-dialog")).toBeTruthy()
    fireEvent.press(view.getByTestId("appearance-color-39755c"))
    fireEvent.press(view.getByTestId("appearance-shape-hexagon"))
    fireEvent.press(view.getByTestId("save-local-appearance-button"))
    fireEvent.press(view.getByTestId("start-game-button"))

    expect(onStartLocal).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ name: "Player 1", color: "#39755C", shape: "hexagon" }),
      ]),
      20,
      { layout: "auto", lifeStep: 1 },
    )
  })

  it("does not offer another local player's color or mark", () => {
    const view = setup()

    fireEvent.press(view.getByTestId("player-appearance-2"))
    expect(view.getByTestId("appearance-color-b85636")).toBeDisabled()
    fireEvent.press(view.getByTestId("appearance-color-b85636"))
    expect(view.getByTestId("appearance-shape-heart")).toBeDisabled()
  })

  it("keeps customized appearances when activating seats with conflicting defaults", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })

    fireEvent.press(view.getByTestId("player-appearance-2"))
    fireEvent.press(view.getByTestId("appearance-color-39755c"))
    fireEvent.press(view.getByTestId("appearance-shape-square"))
    fireEvent.press(view.getByTestId("save-local-appearance-button"))
    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("start-game-button"))

    const players = onStartLocal.mock.calls[0][0] as Parameters<
      NewGameScreenProps["onStartLocal"]
    >[0]
    expect(players[1]).toMatchObject({ color: "#39755C", shape: "square" })
    expect(new Set(players.map(({ color }) => color)).size).toBe(3)
    expect(new Set(players.map(({ shape }) => shape)).size).toBe(3)
  })

  it("picks a life preset or types one, using the system tap step without a picker", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })

    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    openOptions()
    expect(view.queryByTestId("starting-counter-50")).toBeNull()
    expect(view.queryByTestId("life-step")).toBeNull()
    fireEvent.press(view.getByTestId("starting-counter-30"))
    fireEvent.press(view.getByTestId("starting-counter-custom"))
    fireEvent.changeText(view.getByTestId("starting-counter-custom-input"), "2a6")
    fireEvent(view.getByTestId("starting-counter-custom-input"), "blur")
    expect(view.getByTestId("starting-counter-custom").props.accessibilityState.selected).toBe(true)
    closeOptions()
    fireEvent.press(view.getByTestId("start-game-button"))

    expect(onStartLocal).toHaveBeenCalledWith(expect.any(Array), 26, {
      format: "standard",
      layout: "auto",
      lifeStep: 1,
      system: "mtg",
    })
  })

  it("shows no life row for a game with one fixed start", () => {
    const view = setup()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    openOptions()
    expect(view.getByTestId("starting-counter-40").props.accessibilityState.selected).toBe(true)
    expect(view.getByTestId("starting-counter-50")).toBeTruthy()
    closeOptions()
    fireEvent.press(view.getByTestId("game-tab-pokemon"))
    fireEvent.press(view.getByTestId("game-type-pokemon-standard"))
    openOptions()
    expect(view.queryByTestId("starting-counter")).toBeNull()
  })

  it("preserves custom life when changing formats", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    openOptions()
    fireEvent.press(view.getByTestId("starting-counter-30"))
    closeOptions()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      30,
      expect.objectContaining({ format: "commander", lifeStep: 1 }),
    )
  })

  it("returns each game to its last format and follows Brawl's life from two players to multiplayer", () => {
    const onStartLocal = jest.fn()
    const view = setup({ onStartLocal })
    expect(view.queryByTestId("game-type-mtg-brawl")).toBeNull()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    expect(view.getByTestId("game-type-commander").props.accessibilityState.selected).toBe(true)
    expect(view.queryByTestId("game-type-ygo-speed")).toBeNull()
    fireEvent.press(view.getByTestId("game-type-mtg-brawl"))
    fireEvent.press(view.getByTestId("game-tab-ygo"))
    expect(view.queryByTestId("game-type-mtg-brawl")).toBeNull()
    expect(view.getByTestId("game-type-ygo-advanced").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    expect(view.getByTestId("game-type-mtg-brawl").props.accessibilityState.selected).toBe(true)
    expectSetup(view, 2, 25)
    openOptions()
    fireEvent.press(view.getByTestId("player-count-4"))
    closeOptions()
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      30,
      expect.objectContaining({ format: "brawl" }),
    )
  })

  it("keeps the start button pinned outside the scrollable form", () => {
    const view = setup()

    const scrollableForm = view.UNSAFE_getByType(Screen)
    expect(within(scrollableForm).queryByTestId("start-game-button")).toBeNull()
    expect(within(scrollableForm).getByTestId("player-name-2")).toBeTruthy()
    expect(view.getByTestId("start-game-button")).toBeTruthy()
  })

  it("reports duplicate names per seat and blocks the start", () => {
    const view = setup()

    fireEvent.changeText(view.getByTestId("player-name-1"), " Ada ")
    fireEvent.changeText(view.getByTestId("player-name-2"), "ada")

    expect(view.getAllByText("Player names must be unique.")).toHaveLength(2)
    expect(view.getByTestId("start-game-button").props.accessibilityState.disabled).toBe(true)
  })

  it("leaves the nearby question to the lobby screen, which knows local network access", () => {
    const onNearby = jest.fn()
    const finishCurrentThen = jest.fn()
    const view = setup({
      mode: "connected",
      localGame: runningLocalGame(),
      connected: readyHost,
      finishCurrentThen,
      onNearby,
    })
    fireEvent.press(view.getByTestId("host-on-nearby"))
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(finishCurrentThen).not.toHaveBeenCalled()
    expect(onNearby).toHaveBeenCalledTimes(1)
  })

  it("hosts nearby from the same setup without waiting on the cloud", () => {
    const onNearby = jest.fn()
    const connected = setup({
      mode: "connected",
      connected: { ...readyHost, ready: false, blockedReason: "Sign in to host" },
      onNearby,
    })

    fireEvent.press(connected.getByTestId("game-tab-mtg"))
    fireEvent.press(connected.getByTestId("game-type-commander"))
    fireEvent.press(connected.getByTestId("host-on-nearby"))
    fireEvent.press(connected.getByTestId("host-connected-button"))
    expect(onNearby).toHaveBeenCalledWith({
      playerCount: 2,
      startingLife: 40,
      lifeStep: 1,
      ruleset: "commander",
      system: "mtg",
      format: "commander",
      layout: "auto",
      freeMulligans: "first",
    })
    fireEvent.press(connected.getByTestId("game-tab-mtg"))
    fireEvent.press(connected.getByTestId("game-type-treachery"))
    fireEvent.press(connected.getByTestId("host-connected-button"))
    expect(onNearby).toHaveBeenLastCalledWith(
      expect.objectContaining({ playerCount: 4, variant: "treachery" }),
    )
    connected.unmount()
    expect(setup({ mode: "local", onNearby }).queryByTestId("host-on")).toBeNull()
    expect(setup({ mode: "connected", connected: readyHost }).queryByTestId("host-on")).toBeNull()
  })

  it("swaps to seats, ruleset, and hosting in connected mode", () => {
    const host = jest.fn()
    const view = setup({ mode: "connected", connected: { ...readyHost, host } })

    expect(view.queryByTestId("player-name-1")).toBeNull()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    openOptions()
    fireEvent.press(view.getByTestId("player-count-4"))
    closeOptions()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    fireEvent.press(view.getByTestId("host-connected-button"))

    expect(host).toHaveBeenCalledWith({
      playerCount: 4,
      startingLife: 40,
      ruleset: "commander",
      system: "mtg",
      format: "commander",
      layout: "tabletop",
      lifeStep: 1,
      freeMulligans: "first",
    })
  })

  it("rolls the archenemy again once its chosen seat is gone", () => {
    const view = setup()
    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-archenemy"))
    openOptions()
    fireEvent.press(view.getByTestId("player-count-4"))
    fireEvent.press(view.getByTestId("archenemy-seat"))
    fireEvent.press(view.getByTestId("archenemy-seat-option-4"))
    fireEvent.press(view.getByTestId("player-count-3"))
    fireEvent.press(view.getByTestId("player-count-4"))
    expect(view.getByTestId("archenemy-seat").props.accessibilityLabel).toContain("Roll at start")
  })

  it("hosts Treachery with 4–6 seats and drops it once the seats no longer fit", () => {
    const host = jest.fn()
    const props = { mode: "connected" as const, connected: { ...readyHost, host } }
    const view = setup(props)
    const rerender = (mode: "local" | "connected") =>
      view.rerender(
        <ThemeProvider initialContext="light">
          <NewGameScreen
            defaults={NO_SYSTEM_SETTINGS}
            onModeChange={jest.fn()}
            onBack={jest.fn()}
            onStartLocal={jest.fn()}
            {...props}
            mode={mode}
          />
        </ThemeProvider>,
      )

    fireEvent.press(view.getByTestId("game-tab-mtg"))
    fireEvent.press(view.getByTestId("game-type-treachery"))
    expect(view.getByTestId("game-type-treachery").props.accessibilityState.selected).toBe(true)
    expectSetup(view, 4, 40)
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(host).toHaveBeenLastCalledWith(
      expect.objectContaining({
        playerCount: 4,
        startingLife: 40,
        ruleset: "commander",
        system: "mtg",
        format: "commander",
        variant: "treachery",
      }),
    )

    rerender("local")
    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    rerender("connected")
    expect(view.getByTestId("game-type-commander").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(host).toHaveBeenLastCalledWith(expect.not.objectContaining({ variant: "treachery" }))
  })

  it("opens resumable games and Join without interrupting setup", () => {
    const onJoin = jest.fn()
    const onResumeConnected = jest.fn()
    const game = {
      publicId: "resume-game",
      status: "lobby" as const,
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const view = setup({
      mode: "connected",
      connected: { ...readyHost, ready: false, activeGames: [game] },
      onJoin,
      onResumeConnected,
    })

    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("join-with-code-button"))
    expect(onJoin).toHaveBeenCalledTimes(1)
    expectSetup(view, 3, 20)
    fireEvent.press(view.getByTestId("setup-status"))
    fireEvent.press(view.getByTestId("resume-connected-resume-game"))

    expect(onResumeConnected).toHaveBeenCalledWith(game)
  })

  it("ends a blocking hosted game from the primary action and keeps the host draft", async () => {
    const host = jest.fn()
    const exitGame = jest.fn(async () => true)
    const game = {
      publicId: "hosted",
      status: "active" as const,
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const props = {
      defaults: NO_SYSTEM_SETTINGS,
      mode: "connected" as const,
      onModeChange: jest.fn(),
      onBack: jest.fn(),
      onStartLocal: jest.fn(),
    }
    const view = render(
      themed(
        <NewGameScreen
          {...props}
          connected={{
            ...readyHost,
            host,
            exitGame,
            activeGames: [game],
            blockedReason: "End your hosted game before hosting another.",
          }}
        />,
      ),
    )
    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(host).not.toHaveBeenCalled()
    expect(exitGame).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId("confirm-connected-game-exit"))
    await waitFor(() => expect(exitGame).toHaveBeenCalledWith(game))
    view.rerender(themed(<NewGameScreen {...props} connected={{ ...readyHost, host }} />))
    expect(view.getByText("Host lobby")).toBeTruthy()
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(host).toHaveBeenCalledWith(expect.objectContaining({ playerCount: 3 }))
  })

  it("asks about a running local game before hosting, then hosts", () => {
    const host = jest.fn()
    const asked: (() => void)[] = []
    const onStartLocal = jest.fn()
    const view = render(
      themed(
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="connected"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          localGame={runningLocalGame()}
          finishCurrentThen={(next) => asked.push(next)}
          connected={{ ...readyHost, host }}
        />,
      ),
    )
    fireEvent.press(view.getByText("Host lobby"))
    expect(host).not.toHaveBeenCalled()
    expect(asked).toHaveLength(1)
    act(() => asked[0]())
    expect(host).toHaveBeenCalledTimes(1)
    expect(onStartLocal).not.toHaveBeenCalled()
  })

  it("changes a running game's type only through the question, keeping the pick if it closes", () => {
    const onStartLocal = jest.fn()
    const asked: (() => void)[] = []
    const view = setup({
      localGame: runningLocalGame(),
      initialGame: runningLocalGame(),
      finishCurrentThen: (next) => asked.push(next),
      onStartLocal,
    })
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    expect(asked).toHaveLength(1)
    expect(view.getByTestId("game-type-mtg-standard").props.accessibilityState.selected).toBe(true)
    expect(onStartLocal).not.toHaveBeenCalled()

    fireEvent.press(view.getByTestId("start-game-button"))
    expect(asked).toHaveLength(2)
    act(() => asked[1]())
    return waitFor(() =>
      expect(onStartLocal).toHaveBeenCalledWith(
        expect.any(Array),
        20,
        expect.objectContaining({ system: "mtg", format: "standard" }),
      ),
    )
  })

  it("keeps the running game, without asking, when the new setup can't start", () => {
    const finishCurrentThen = jest.fn()
    const view = setup({
      localGame: runningLocalGame(),
      initialGame: runningLocalGame(),
      finishCurrentThen,
    })
    fireEvent.changeText(view.getByTestId("player-name-2"), "Ada")
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    expect(view.getByTestId("start-game-button")).toBeDisabled()
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(finishCurrentThen).not.toHaveBeenCalled()
  })

  it("starts a touched draft on Back instead of dropping it", () => {
    const onBack = jest.fn()
    const onStartLocal = jest.fn()
    const view = setup({ onBack, onStartLocal })
    fireEvent.press(view.getByTestId("setup-back"))
    expect(onBack).toHaveBeenCalledTimes(1)

    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("setup-back"))
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(onStartLocal.mock.calls[0][0]).toHaveLength(3)
  })

  it("blocks starting local while a connected game is live and exits it explicitly", async () => {
    const onStartLocal = jest.fn()
    const onResumeConnected = jest.fn()
    const exitGame = jest.fn(async () => true)
    const game = {
      publicId: "live-connected",
      status: "active" as const,
      isHost: false,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const view = setup({
      connected: { ...readyHost, exitGame, activeGames: [game] },
      onStartLocal,
      onResumeConnected,
    })
    expect(view.getByText("End current game…")).toBeTruthy()
    fireEvent.press(view.getByTestId("setup-back"))
    expect(onResumeConnected).toHaveBeenCalledWith(game)

    fireEvent.press(view.getByTestId("start-game-button"))
    expect(onStartLocal).not.toHaveBeenCalled()
    expect(view.getByTestId("connected-game-exit-confirmation")).toBeTruthy()
    fireEvent.press(view.getByTestId("confirm-connected-game-exit"))
    await waitFor(() => expect(exitGame).toHaveBeenCalledWith(game))
  })

  it("confirms host end and participant leave actions without changing setup", async () => {
    const exitGame = jest.fn(async () => true)
    const hosted = {
      publicId: "hosted-game",
      status: "active" as const,
      isHost: true,
      playerCount: 2,
      ruleset: "standard",
      updatedAt: 1,
    }
    const joined = { ...hosted, publicId: "joined-game", isHost: false }
    const view = setup({
      mode: "connected",
      connected: { ...readyHost, activeGames: [hosted, joined], exitGame },
    })

    openOptions()
    fireEvent.press(view.getByTestId("player-count-3"))
    closeOptions()
    fireEvent.press(view.getByTestId("setup-status"))
    fireEvent.press(view.getByTestId("end-connected-hosted-game"))
    expect(view.getByText("Abandon this game?")).toBeTruthy()
    fireEvent.press(view.getByTestId("cancel-connected-game-exit"))
    expectSetup(view, 3, 20)

    fireEvent.press(view.getByTestId("setup-status"))
    fireEvent.press(view.getByTestId("leave-connected-joined-game"))
    expect(view.getByText("Leave this game?")).toBeTruthy()
    fireEvent.press(view.getByTestId("confirm-connected-game-exit"))
    await waitFor(() => expect(exitGame).toHaveBeenCalledWith(joined))
    expect(view.queryByTestId("connected-game-exit-confirmation")).toBeNull()
  })

  it("hides brief preparation and retry flashes, but explains a slow connection", () => {
    jest.useFakeTimers()
    try {
      const view = setup({
        mode: "connected",
        connected: {
          ...readyHost,
          ready: false,
          status: "Checking your games…",
          retry: jest.fn(),
        },
      })
      expect(view.getByTestId("host-connected-button")).toHaveTextContent("Host lobby")
      expect(view.queryByText("Retry connection")).toBeNull()
      expect(view.getByTestId("host-connected-button")).toBeDisabled()
      act(() => jest.advanceTimersByTime(200))
      expect(view.getByTestId("host-connected-button")).toHaveTextContent("Checking your games…")
      expect(view.queryByTestId("setup-status")).toBeNull()
      expect(view.queryByText("Retry connection")).toBeNull()
    } finally {
      jest.useRealTimers()
    }
  })

  it("never reveals preparation when the connection finishes within the delay", () => {
    jest.useFakeTimers()
    try {
      const renderSetup = (connected: ConnectedHostFeed) =>
        themed(
          <NewGameScreen
            defaults={NO_SYSTEM_SETTINGS}
            mode="connected"
            connected={connected}
            onModeChange={jest.fn()}
            onBack={jest.fn()}
            onStartLocal={jest.fn()}
          />,
        )
      const view = render(
        renderSetup({
          ...readyHost,
          ready: false,
          status: "Checking your games…",
          retry: jest.fn(),
        }),
      )
      act(() => jest.advanceTimersByTime(100))
      view.rerender(renderSetup(readyHost))
      act(() => jest.advanceTimersByTime(200))
      expect(view.getByTestId("host-connected-button")).toHaveTextContent("Host lobby")
      expect(view.queryByText("Retry connection")).toBeNull()
      expect(view.getByTestId("host-connected-button")).toBeEnabled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("surfaces a host blocker and refuses to submit while it stands", () => {
    const host = jest.fn()
    const view = setup({
      mode: "connected",
      connected: { ...readyHost, host, blockedReason: "Finish your hosted game first." },
    })

    expect(view.getByText("Finish your hosted game first.")).toBeTruthy()
    fireEvent.press(view.getByTestId("host-connected-button"))
    expect(host).not.toHaveBeenCalled()
  })

  it("hosts from the shared setup screen with validated seats and life presets", async () => {
    const onLobbyCreated = jest.fn()
    render(hostSetup(onLobbyCreated))
    await waitFor(() => expect(screen.getByTestId("host-connected-button")).toBeEnabled())
    expect(mockSyncUser).toHaveBeenCalledTimes(1)
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    fireEvent.press(screen.getByTestId("game-type-mtg-standard"))
    openOptions()
    fireEvent.press(screen.getByTestId("player-count-4"))
    fireEvent.press(screen.getByTestId("starting-counter-30"))
    closeOptions()
    fireEvent.press(screen.getByTestId("host-connected-button"))
    await waitFor(() => expect(onLobbyCreated).toHaveBeenCalled())
    expect(mockCreateLobby).toHaveBeenCalledWith(
      expect.objectContaining({
        playerCount: 4,
        startingLife: 30,
        lifeStep: 1,
        ruleset: "standard",
      }),
    )
    expect(mockSyncUser).toHaveBeenCalledTimes(1)
  })

  it("dispatches connected game exit mutations by player role", async () => {
    connectedHarness.activeGames = [
      { publicId: "hosted-game", status: "active", ruleset: "standard", isHost: true },
      { publicId: "joined-game", status: "active", ruleset: "standard", isHost: false },
    ]
    render(hostSetup(jest.fn()))
    await waitFor(() => expect(screen.getByTestId("setup-status")).toBeEnabled())

    fireEvent.press(screen.getByTestId("setup-status"))
    fireEvent.press(screen.getByTestId("end-connected-hosted-game"))
    fireEvent.press(screen.getByTestId("confirm-connected-game-exit"))
    await waitFor(() => expect(mockAbandon).toHaveBeenCalledWith({ publicId: "hosted-game" }))

    fireEvent.press(screen.getByTestId("setup-status"))
    fireEvent.press(screen.getByTestId("leave-connected-joined-game"))
    fireEvent.press(screen.getByTestId("confirm-connected-game-exit"))
    await waitFor(() =>
      expect(mockLeave).toHaveBeenCalledWith(
        expect.objectContaining({ publicId: "joined-game", deviceId: expect.any(String) }),
      ),
    )
  })

  it("keeps the recovery action available when its mutation fails", async () => {
    connectedHarness.activeGames = [
      { publicId: "joined-game", status: "active", ruleset: "standard", isHost: false },
    ]
    mockLeave.mockRejectedValueOnce(new Error("Could not leave this game."))
    render(hostSetup(jest.fn()))
    await waitFor(() => expect(screen.getByTestId("setup-status")).toBeEnabled())

    fireEvent.press(screen.getByTestId("setup-status"))
    fireEvent.press(screen.getByTestId("leave-connected-joined-game"))
    fireEvent.press(screen.getByTestId("confirm-connected-game-exit"))
    await waitFor(() => expect(screen.getAllByText("Could not leave this game.")).toHaveLength(1))
    expect(screen.getByTestId("connected-game-exit-confirmation")).toBeTruthy()
  })

  it("blocks hosting a second lobby from the setup screen", async () => {
    connectedHarness.activeGames = [
      { publicId: "hosted-lobby", status: "lobby", ruleset: "standard", isHost: true },
    ]
    render(hostSetup(jest.fn()))

    await waitFor(() => expect(screen.getByText("End current game…")).toBeTruthy())
    expect(screen.getByTestId("host-connected-button")).toBeEnabled()
    fireEvent.press(screen.getByTestId("host-connected-button"))
    expect(screen.getByTestId("connected-game-exit-confirmation")).toBeTruthy()
    expect(mockCreateLobby).not.toHaveBeenCalled()
  })

  it("explains the hosted-game check before enabling Host", async () => {
    jest.useFakeTimers()
    try {
      connectedHarness.activeGamesStatus = "LoadingFirstPage"
      render(hostSetup(jest.fn()))

      await waitFor(() => expect(screen.getByText("Checking your games…")).toBeTruthy())
      expect(screen.getByTestId("host-connected-button")).toBeDisabled()
    } finally {
      jest.useRealTimers()
    }
  })

  it("hides the account seat while signed out", () => {
    setup()
    expect(screen.queryByTestId("me-seat")).toBeNull()
  })

  it("pre-marks the account's seat, offers matching decks, and starts the game with both", async () => {
    const onStartLocal = jest.fn()
    setup({
      onStartLocal,
      account: {
        ownerId: "owner-a",
        defaultMeSeat: 1,
        decks: [
          { versionId: "v-commander", name: "Atraxa", system: "mtg", format: "commander" },
          { versionId: "v-standard", name: "Mono Red", system: "mtg", format: "standard" },
        ],
      },
    })
    expect(screen.getByLabelText("This is me, Player 2")).toBeTruthy()
    expect(screen.queryByTestId("me-deck")).toBeNull()

    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    fireEvent.press(screen.getByTestId("game-type-commander"))
    fireEvent.press(screen.getByTestId("me-deck"))
    expect(screen.queryByTestId("me-deck-option-v-standard")).toBeNull()
    fireEvent.press(screen.getByTestId("me-deck-option-v-commander"))
    expect(screen.getByTestId("free-mulligans-first").props.accessibilityState.checked).toBe(true)
    fireEvent.press(screen.getByTestId("free-mulligans-all"))
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      40,
      expect.objectContaining({
        system: "mtg",
        format: "commander",
        account: {
          ownerId: "owner-a",
          meSeat: 1,
          deckVersionId: "v-commander",
          deckName: "Atraxa",
          freeMulligans: "all",
        },
      }),
    )
  })

  it("starts with the deck it was opened for, at that deck's bringing version", async () => {
    const onStartLocal = jest.fn()
    const decks = [
      {
        versionId: "v-atraxa",
        deckId: "deck-atraxa",
        name: "Atraxa",
        system: "mtg",
        format: "commander",
      },
      {
        versionId: "v-red-1",
        versionLabel: "Version 1",
        deckId: "deck-red",
        name: "Mono Red",
        system: "mtg",
        format: "standard",
      },
    ]
    const opened = (account: NewGameScreenProps["account"]) => (
      <ThemeProvider initialContext="light">
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="local"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          initialDeckId="deck-red"
          account={account}
        />
      </ThemeProvider>
    )
    const view = render(opened(undefined))
    view.rerender(opened({ ownerId: "owner-a" }))
    view.rerender(opened({ ownerId: "owner-a", decks }))

    expect(screen.getByLabelText("Your deck, Mono Red · Version 1")).toBeTruthy()
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      20,
      expect.objectContaining({
        system: "mtg",
        format: "standard",
        account: expect.objectContaining({ meSeat: 0, deckVersionId: "v-red-1" }),
      }),
    )
  })

  it("drops the previous account's seat and deck when the signed-in owner changes", () => {
    const onStartLocal = jest.fn()
    const decks = [{ versionId: "v-standard", name: "Mono Red", system: "mtg", format: "standard" }]
    const view = render(
      <ThemeProvider initialContext="light">
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="local"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          account={{ ownerId: "owner-a", defaultMeSeat: 1, decks }}
        />
      </ThemeProvider>,
    )
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    fireEvent.press(screen.getByTestId("game-type-mtg-standard"))
    fireEvent.press(screen.getByTestId("me-deck"))
    fireEvent.press(screen.getByTestId("me-deck-option-v-standard"))
    expect(screen.getByLabelText("Your deck, Mono Red")).toBeTruthy()

    view.rerender(
      <ThemeProvider initialContext="light">
        <NewGameScreen
          defaults={NO_SYSTEM_SETTINGS}
          mode="local"
          onModeChange={jest.fn()}
          onBack={jest.fn()}
          onStartLocal={onStartLocal}
          account={{ ownerId: "owner-b", defaultMeSeat: 0, decks: [] }}
        />
      </ThemeProvider>,
    )
    expect(screen.getByLabelText("This is me, Player 1")).toBeTruthy()
    expect(screen.getByLabelText("Your deck, No matching decks")).toBeTruthy()
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      20,
      expect.objectContaining({ account: { ownerId: "owner-b", meSeat: 0 } }),
    )
  })

  it("keeps a running game's owner when another account renames a player", () => {
    const onSavePlayers = jest.fn()
    const fresh = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 20,
      account: { ownerId: "owner-a", meSeat: 1 },
    })
    const initialGame = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      defaultCommandContext(asDeviceId("device_test")),
    )
    setup({ initialGame, onSavePlayers, account: { ownerId: "owner-b", decks: [] } })
    expect(screen.getByLabelText("This is me, Grace")).toBeTruthy()
    fireEvent.changeText(screen.getByTestId("player-name-1"), "Katherine")
    fireEvent(screen.getByTestId("player-name-1"), "blur")
    expect(onSavePlayers).toHaveBeenLastCalledWith(
      [expect.objectContaining({ name: "Katherine" }), expect.objectContaining({ name: "Grace" })],
      undefined,
    )
  })

  it("saves a changed account seat for a running game instead of pre-marking one", () => {
    const onSavePlayers = jest.fn()
    const fresh = runningLocalGame()
    const initialGame = applyGameCommand(
      fresh,
      { type: "life.change", playerId: fresh.players[0].id, delta: -1 },
      defaultCommandContext(asDeviceId("device_test")),
    )
    setup({ initialGame, onSavePlayers, account: { ownerId: "owner-a", decks: [] } })
    expect(screen.getByLabelText("This is me, No seat")).toBeTruthy()
    fireEvent.press(screen.getByTestId("me-seat"))
    fireEvent.press(screen.getByTestId("me-seat-option-0"))
    expect(onSavePlayers).toHaveBeenLastCalledWith(expect.any(Array), {
      ownerId: "owner-a",
      meSeat: 0,
    })
  })

  describe("deck picks after Start", () => {
    const fingerprint = `v1:${"b".repeat(64)}`

    function existingGame(pin = false) {
      return createLocalGame({
        players: [
          { name: "Ada", color: "#FF0000" },
          { name: "Grace", color: "#0000FF" },
        ],
        startingLife: 40,
        system: "mtg",
        format: "commander",
        account: {
          ownerId: "owner-a",
          meSeat: 0,
          ...(pin
            ? { deckKey: "original", deckName: "Original", deckFingerprint: fingerprint }
            : {}),
        },
      })
    }

    function pick(id: string) {
      fireEvent.press(screen.getByTestId("me-deck"))
      fireEvent.press(screen.getByTestId(`me-deck-option-${id}`))
    }

    it("blocks seat changes until a deck pick has saved its fingerprint", async () => {
      const local = saveGuestDeck({ name: "Burn", game: "mtg", format: "commander", cards: [] })
      let resolvePin!: (fingerprint: string) => void
      jest.mocked(deckFingerprint).mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePin = resolve
        }),
      )
      const onSavePlayers = jest.fn()
      setup({
        initialGame: existingGame(),
        onSavePlayers,
        account: { ownerId: "owner-a", decks: [] },
      })
      pick(local.localId)
      expect(screen.getByTestId("me-seat")).toBeDisabled()
      fireEvent.press(screen.getByTestId("me-seat"))
      expect(screen.queryByTestId("me-seat-option-1")).toBeNull()
      expect(onSavePlayers).not.toHaveBeenCalled()
      await act(async () => resolvePin(fingerprint))
      expect(screen.getByTestId("me-seat")).toBeEnabled()
      fireEvent.press(screen.getByTestId("me-seat"))
      fireEvent.press(screen.getByTestId("me-seat-option-1"))
      expect(onSavePlayers).toHaveBeenCalledTimes(2)
      expect(onSavePlayers.mock.calls.map(([, account]) => account)).toEqual([
        expect.objectContaining({
          meSeat: 0,
          deckKey: local.localId,
          deckFingerprint: fingerprint,
        }),
        expect.objectContaining({
          meSeat: 1,
          deckKey: local.localId,
          deckFingerprint: fingerprint,
        }),
      ])
    })

    it("keeps the existing pin when reselecting its deck", async () => {
      const onSavePlayers = jest.fn()
      const onStartLocal = jest.fn()
      setup({
        initialGame: existingGame(true),
        onSavePlayers,
        onStartLocal,
        account: { ownerId: "owner-a", decks: [] },
      })
      const picker = screen
        .UNSAFE_getAllByType(SelectField)
        .find((field) => field.props.testID === "me-deck")!
      await act(async () => fireEvent(picker, "select", "original"))
      await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
      expect(onStartLocal.mock.calls[0][2].account).toMatchObject({
        deckKey: "original",
        deckName: "Original",
        deckFingerprint: fingerprint,
      })
      expect(deckFingerprint).not.toHaveBeenCalled()
      expect(onSavePlayers).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Your deck, Original")).toBeTruthy()
    })

    it("replaces the pin when picking a different deck", async () => {
      const local = saveGuestDeck({
        name: "Correction",
        game: "mtg",
        format: "commander",
        cards: [],
      })
      const onSavePlayers = jest.fn()
      setup({
        initialGame: existingGame(true),
        onSavePlayers,
        account: { ownerId: "owner-a", decks: [] },
      })
      pick(local.localId)
      await act(async () => undefined)
      expect(onSavePlayers).toHaveBeenCalledWith(
        expect.any(Array),
        expect.objectContaining({
          deckKey: local.localId,
          deckName: "Correction",
          deckFingerprint: `v1:${"a".repeat(64)}`,
        }),
      )
    })

    it.each(["another deck", "clear", "owner change"])(
      "drops a pending pin after %s",
      async (next) => {
        const first = saveGuestDeck({ name: "First", game: "mtg", format: "commander", cards: [] })
        const second = saveGuestDeck({
          name: "Second",
          game: "mtg",
          format: "commander",
          cards: [],
        })
        let resolvePin!: (fingerprint: string) => void
        const pending = new Promise<string>((resolve) => {
          resolvePin = resolve
        })
        jest.mocked(deckFingerprint).mockReturnValueOnce(pending)
        const onSavePlayers = jest.fn()
        const props = {
          initialGame: existingGame(),
          onSavePlayers,
          account: { ownerId: "owner-a", decks: [] },
        }
        const view = setup(props)
        pick(first.localId)
        expect(onSavePlayers).not.toHaveBeenCalled()
        if (next === "owner change") {
          view.rerender(
            <ThemeProvider initialContext="light">
              <NewGameScreen
                defaults={NO_SYSTEM_SETTINGS}
                mode="local"
                onModeChange={jest.fn()}
                onBack={jest.fn()}
                onStartLocal={jest.fn()}
                {...props}
                account={{ ownerId: "owner-b", decks: [] }}
              />
            </ThemeProvider>,
          )
        } else {
          const picker = screen
            .UNSAFE_getAllByType(SelectField)
            .find((field) => field.props.testID === "me-deck")!
          fireEvent(picker, "select", next === "clear" ? undefined : second.localId)
          await act(async () => undefined)
        }
        await act(async () => resolvePin(fingerprint))
        if (next === "owner change") expect(onSavePlayers).not.toHaveBeenCalled()
        else {
          expect(onSavePlayers).toHaveBeenCalledTimes(1)
          expect(onSavePlayers.mock.calls[0][1]).toMatchObject({
            deckKey: next === "clear" ? undefined : second.localId,
            deckFingerprint: next === "clear" ? undefined : `v1:${"a".repeat(64)}`,
          })
        }
      },
    )

    it("shows a pinning error without saving an unknown list", async () => {
      const local = saveGuestDeck({ name: "Burn", game: "mtg", format: "commander", cards: [] })
      jest.mocked(deckFingerprint).mockRejectedValueOnce(new Error("Could not pin deck."))
      const onSavePlayers = jest.fn()
      setup({
        initialGame: existingGame(),
        onSavePlayers,
        account: { ownerId: "owner-a", decks: [] },
      })
      pick(local.localId)
      await act(async () => undefined)
      expect(screen.getByText("Could not pin deck.")).toBeTruthy()
      expect(onSavePlayers).not.toHaveBeenCalled()
      expect(within(screen.getByTestId("me-deck")).queryByText("Burn")).toBeNull()
    })
  })

  it("starts a single game unless match mode is on, defaulting the best of by format", () => {
    const onStartLocal = jest.fn()
    setup({ onStartLocal })
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal.mock.calls[0][2].match).toBeUndefined()

    openOptions()
    fireEvent.press(screen.getByTestId("match-mode-on"))
    expect(screen.getByTestId("match-best-of-3").props.accessibilityState.selected).toBe(true)
    fireEvent.press(screen.getByTestId("match-best-of-5"))
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal.mock.calls[1][2]).toMatchObject({ match: { bestOf: 5 } })

    fireEvent.press(screen.getByTestId("match-mode-off"))
    closeOptions()
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    fireEvent.press(screen.getByTestId("game-type-commander"))
    openOptions()
    fireEvent.press(screen.getByTestId("match-mode-on"))
    expect(screen.getByTestId("match-best-of-1").props.accessibilityState.selected).toBe(true)
  })

  it("starts without a clock unless one is chosen, counting down from the minutes left", () => {
    const onStartLocal = jest.fn()
    setup({ onStartLocal })
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal.mock.calls[0][2].clock).toBeUndefined()

    openOptions()
    fireEvent.press(screen.getByTestId("clock-mode-countdown"))
    fireEvent.press(screen.getByTestId("clock-minutes-decrement"))
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal.mock.calls[1][2].clock).toEqual({ mode: "countdown", minutes: 49 })

    fireEvent.press(screen.getByTestId("clock-mode-stopwatch"))
    fireEvent.press(screen.getByTestId("start-game-button"))
    expect(onStartLocal.mock.calls[2][2].clock).toEqual({ mode: "stopwatch" })
  })

  it("keeps match mode off the form while a game is running", () => {
    setup({ localGame: runningLocalGame() })
    openOptions()
    expect(screen.getByTestId("player-count")).toBeTruthy()
    expect(screen.queryByTestId("match-mode")).toBeNull()
  })

  it("follows the table for the best of until the player picks one", () => {
    setup()
    openOptions()
    fireEvent.press(screen.getByTestId("match-mode-on"))
    expect(screen.getByTestId("match-best-of-3").props.accessibilityState.selected).toBe(true)
    fireEvent.press(screen.getByTestId("player-count-3"))
    expect(screen.getByTestId("match-best-of-1").props.accessibilityState.selected).toBe(true)
    fireEvent.press(screen.getByTestId("match-best-of-5"))
    fireEvent.press(screen.getByTestId("player-count-2"))
    expect(screen.getByTestId("match-best-of-5").props.accessibilityState.selected).toBe(true)
  })

  it("keeps the deck of an unstarted game when the player count drops", async () => {
    const players = ["Ada", "Grace", "Linus", "Ken"].map((name) => ({ name, color: "#FF0000" }))
    const game = createLocalGame({
      players,
      startingLife: 40,
      system: "mtg",
      format: "commander",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "v1", deckName: "Partners" },
    })
    const onStartLocal = jest.fn()
    setup({
      initialGame: game,
      account: { ownerId: "owner-a" },
      onStartLocal,
      recentSetups: [
        {
          savedAt: 1,
          mode: "local",
          game: { players, startingLife: 40, system: "mtg", format: "commander" },
        },
      ],
    })
    openOptions()
    fireEvent.press(screen.getByTestId("player-count-2"))
    closeOptions()

    expect(screen.getByLabelText("Your deck, Partners")).toBeTruthy()
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal).toHaveBeenCalledWith(
      [expect.objectContaining({ name: "Ada" }), expect.objectContaining({ name: "Grace" })],
      40,
      expect.objectContaining({
        account: expect.objectContaining({ meSeat: 0, deckVersionId: "v1" }),
      }),
    )
  })

  it("locks the seat and deck once a match is under way", () => {
    const first = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 20,
      system: "mtg",
      format: "modern",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "v1", deckName: "Burn" },
      match: { bestOf: 3 },
    })
    const second = { ...first, match: { ...first.match!, gameNumber: 2, wins: [1, 0] } }
    setup({
      initialGame: second,
      localGame: second,
      onSavePlayers: jest.fn(),
      account: { ownerId: "owner-a" },
    })
    expect(screen.getByLabelText("This is me, Ada")).toBeTruthy()
    fireEvent.press(screen.getByTestId("me-seat"))
    expect(screen.queryByTestId("me-seat-option-1")).toBeNull()
    fireEvent.press(screen.getByTestId("me-deck"))
    expect(screen.queryByTestId("me-deck-option-none")).toBeNull()
  })

  it("frees the seat once setup ended the match it opened on", () => {
    const first = createLocalGame({
      players: [
        { name: "Ada", color: "#FF0000" },
        { name: "Grace", color: "#0000FF" },
      ],
      startingLife: 20,
      system: "mtg",
      format: "modern",
      account: { ownerId: "owner-a", meSeat: 0, deckVersionId: "v1", deckName: "Burn" },
      match: { bestOf: 3 },
    })
    const second = { ...first, match: { ...first.match!, gameNumber: 2, wins: [1, 0] } }
    setup({ initialGame: second, account: { ownerId: "owner-a" } })
    fireEvent.press(screen.getByTestId("me-seat"))
    expect(screen.getByTestId("me-seat-option-1")).toBeTruthy()
  })

  it("keeps Treachery and Join with code on the Connected tab", () => {
    setup({ onJoin: jest.fn() })
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    expect(screen.queryByTestId("game-type-treachery")).toBeNull()
    expect(screen.queryByTestId("join-with-code-button")).toBeNull()

    setup({ mode: "connected", connected: readyHost, onJoin: jest.fn() })
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    expect(screen.getByTestId("game-type-treachery")).toBeEnabled()
    expect(screen.getByTestId("join-with-code-button")).toBeTruthy()
  })

  it("opens on the recent setup and hosts it unchanged", () => {
    const host = jest.fn()
    const lobby = {
      playerCount: 5,
      startingLife: 40,
      ruleset: "commander",
      system: "mtg" as const,
      format: "commander",
      variant: "treachery" as const,
      layout: "auto" as const,
      lifeStep: 1,
    }
    setup({
      mode: "connected",
      connected: { ...readyHost, host },
      recentSetups: [{ savedAt: 1, mode: "connected", lobby }],
    })
    expect(screen.getByTestId("game-type-treachery").props.accessibilityState.selected).toBe(true)
    expectSetup(screen, 5, 40)
    fireEvent.press(screen.getByTestId("host-connected-button"))
    expect(host).toHaveBeenCalledWith({ ...lobby, freeMulligans: "first" })
  })

  it("restores a recent setup's Planechase and Archenemy choices and starts with them", async () => {
    const planar = PLANAR_DECKS[0]!
    const schemes = SCHEME_DECKS[1]!
    const onStartLocal = jest.fn()
    setup({
      onStartLocal,
      recentSetups: [
        {
          savedAt: 1,
          mode: "local",
          game: {
            players: [
              { name: "Ada", color: "#B85636" },
              { name: "Grace", color: "#41476E" },
            ],
            startingLife: 20,
            system: "mtg",
            format: "constructed",
            modeSetup: { planechase: { decks: [planar.id] } },
          },
        },
      ],
    })
    openOptions()
    expect(screen.getByTestId("planechase").props.accessibilityLabel).toContain(planar.name)
    closeOptions()
    await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
    expect(onStartLocal).toHaveBeenCalledWith(
      expect.any(Array),
      20,
      expect.objectContaining({ modeSetup: { planechase: { decks: [planar.id] } } }),
    )

    const host = jest.fn()
    const lobby = {
      playerCount: 4,
      startingLife: 20,
      ruleset: "constructed",
      system: "mtg" as const,
      format: "constructed",
      variant: "archenemy" as const,
      modeSetup: { archenemy: { seat: 3, deck: schemes.id } },
      layout: "auto" as const,
      lifeStep: 1,
    }
    setup({
      mode: "connected",
      connected: { ...readyHost, host },
      recentSetups: [{ savedAt: 1, mode: "connected", lobby }],
    })
    openOptions()
    expect(screen.getByTestId("archenemy-seat").props.accessibilityLabel).not.toContain(
      "Roll at start",
    )
    expect(screen.getByTestId("scheme-deck").props.accessibilityLabel).toContain(schemes.name)
    closeOptions()
    fireEvent.press(screen.getByTestId("host-connected-button"))
    expect(host).toHaveBeenCalledWith(expect.objectContaining({ modeSetup: lobby.modeSetup }))
  })

  it("keeps an ended game's format selected in the list, not a different recent setup", () => {
    const game = runningLocalGame()
    const props = {
      defaults: NO_SYSTEM_SETTINGS,
      mode: "local" as const,
      onModeChange: jest.fn(),
      onBack: jest.fn(),
      onStartLocal: jest.fn(),
      initialGame: game,
      recentSetups: [
        {
          savedAt: 1,
          mode: "local" as const,
          game: {
            players: [
              { name: "Linus", color: "#B85636" },
              { name: "Ken", color: "#41476E" },
            ],
            startingLife: 20,
            system: "mtg" as const,
            format: "commander",
          },
        },
      ],
    }
    const view = render(themed(<NewGameScreen {...props} localGame={game} />))
    view.rerender(themed(<NewGameScreen {...props} />))

    expect(view.getByTestId("game-type-commander").props.accessibilityState.selected).toBe(true)
    fireEvent.press(view.getByTestId("start-game-button"))
    expect(props.onStartLocal).toHaveBeenCalledWith(
      [expect.objectContaining({ name: "Ada" }), expect.objectContaining({ name: "Grace" })],
      20,
      expect.objectContaining({ format: "commander" }),
    )
  })

  it("summarizes the options and closes their sheet with Done", () => {
    setup({ mode: "connected", connected: readyHost })
    fireEvent.press(screen.getByTestId("game-tab-mtg"))
    fireEvent.press(screen.getByTestId("game-type-commander"))
    openOptions()
    closeOptions()
    expect(screen.queryByTestId("setup-options-dialog")).toBeNull()
    expectSetup(screen, 2, 40)

    setup()
    openOptions()
    fireEvent.press(screen.getByTestId("match-mode-on"))
    fireEvent.press(screen.getByTestId("clock-mode-countdown"))
    closeOptions()
    expectSetup(screen, 2, 20)
    expect(screen.getByText("Best of 3 · 50 min clock")).toBeTruthy()
  })
})

it("offers matching local decks alongside synced decks and hashes only the chosen list at Start", async () => {
  clearGuestDecks()
  jest.mocked(deckFingerprint).mockClear()
  const cards = [{ name: "Bolt", oracleId: "bolt", quantity: 4 }]
  const chosen = saveGuestDeck({ name: "Local Burn", game: "mtg", format: "commander", cards })
  saveGuestDeck({ name: "Other system", game: "pokemon", format: "standard", cards: [] })
  const onStartLocal = jest.fn()
  setup({
    onStartLocal,
    account: {
      ownerId: "owner-a",
      defaultMeSeat: 0,
      decks: [
        {
          versionId: "synced",
          deckKey: "synced-key",
          name: "Synced",
          system: "mtg",
          format: "commander",
        },
      ],
    },
  })
  fireEvent.press(screen.getByTestId("game-tab-mtg"))
  fireEvent.press(screen.getByTestId("game-type-commander"))
  fireEvent.press(screen.getByTestId("me-deck"))
  expect(screen.getByTestId("me-deck-option-synced")).toBeTruthy()
  expect(
    within(screen.getByTestId("me-deck-option-synced")).queryByTestId("device-glyph"),
  ).toBeNull()
  expect(screen.getByLabelText("Local Burn, on this device")).toBeTruthy()
  expect(
    within(screen.getByTestId(`me-deck-option-${chosen.localId}`)).getByTestId("device-glyph"),
  ).toBeTruthy()
  expect(screen.queryByText("Other format")).toBeNull()
  expect(screen.queryByText("Other system")).toBeNull()
  expect(deckFingerprint).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId(`me-deck-option-${chosen.localId}`))
  expect(deckFingerprint).not.toHaveBeenCalled()
  await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
  expect(deckFingerprint).toHaveBeenCalledTimes(1)
  expect(deckFingerprint).toHaveBeenCalledWith(cards.map((card) => ({ ...card, game: "mtg" })))
  expect(onStartLocal.mock.calls[0][2].account).toMatchObject({
    ownerId: "owner-a",
    meSeat: 0,
    deckKey: chosen.localId,
    deckName: "Local Burn",
    deckFingerprint: `v1:${"a".repeat(64)}`,
  })
  expect(onStartLocal.mock.calls[0][2].account.deckVersionId).toBeUndefined()
  act(() => clearGuestDecks())
})

it("keeps local decks selectable while synced decks are unavailable", () => {
  clearGuestDecks()
  const local = saveGuestDeck({ name: "Offline Burn", game: "mtg", format: "commander", cards: [] })
  setup({ account: { ownerId: "owner-a", defaultMeSeat: 0, decks: "unavailable" } })
  fireEvent.press(screen.getByTestId("game-tab-mtg"))
  fireEvent.press(screen.getByTestId("game-type-commander"))
  fireEvent.press(screen.getByTestId("me-deck"))
  expect(screen.getByTestId(`me-deck-option-${local.localId}`)).toBeTruthy()
  act(() => clearGuestDecks())
})

it("offers device decks under a device owner and starts the game with it", async () => {
  clearGuestDecks()
  const local = saveGuestDeck({ name: "Offline Burn", game: "mtg", format: "commander", cards: [] })
  const onStartLocal = jest.fn()
  setup({
    onStartLocal,
    account: { ownerId: "device_abc", defaultMeSeat: 0, decks: [] },
  })
  fireEvent.press(screen.getByTestId("game-tab-mtg"))
  fireEvent.press(screen.getByTestId("game-type-commander"))
  fireEvent.press(screen.getByTestId("me-deck"))
  fireEvent.press(screen.getByTestId(`me-deck-option-${local.localId}`))
  await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
  expect(onStartLocal).toHaveBeenCalledWith(
    expect.any(Array),
    40,
    expect.objectContaining({
      account: expect.objectContaining({
        ownerId: "device_abc",
        meSeat: 0,
        deckKey: local.localId,
        deckName: "Offline Burn",
      }),
    }),
  )
  act(() => clearGuestDecks())
})

it("offers an add-deck entry when no decks match", () => {
  clearGuestDecks()
  const onAddDeck = jest.fn()
  setup({
    account: { ownerId: "device_abc", defaultMeSeat: 0, decks: [] },
    onAddDeck,
  })
  fireEvent.press(screen.getByTestId("game-tab-mtg"))
  fireEvent.press(screen.getByTestId("game-type-commander"))
  expect(screen.getByLabelText("Your deck, No matching decks")).toBeTruthy()
  fireEvent.press(screen.getByTestId("me-deck-add"))
  expect(onAddDeck).toHaveBeenCalledTimes(1)
})

it("pins a typed deck name without creating an empty deck", async () => {
  clearGuestDecks()
  const onStartLocal = jest.fn()
  setup({
    onStartLocal,
    account: { ownerId: "device_abc", defaultMeSeat: 0, decks: "unavailable" },
  })
  fireEvent.press(screen.getByTestId("game-tab-mtg"))
  fireEvent.press(screen.getByTestId("game-type-commander"))
  expect(screen.getByTestId("me-deck-name")).toBeEnabled()
  fireEvent.changeText(screen.getByTestId("me-deck-name"), "Borrowed Rowan")
  await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
  expect(onStartLocal).toHaveBeenCalledWith(
    expect.any(Array),
    40,
    expect.objectContaining({
      account: expect.objectContaining({
        ownerId: "device_abc",
        meSeat: 0,
        deckName: "Borrowed Rowan",
        deckKey: expect.stringMatching(/^placeholder-/),
      }),
    }),
  )
  expect(onStartLocal.mock.calls[0][2].account.deckFingerprint).toBeUndefined()
  expect(loadGuestDecks()).toHaveLength(0)
})

it("does not wait for synced hero metadata to start with a local deck", async () => {
  clearGuestDecks()
  const local = saveGuestDeck({ name: "Local Dash", game: "fab", format: "cc", cards: [] })
  const onStartLocal = jest.fn()
  setup({
    onStartLocal,
    initialGame: createLocalGame({
      players: [
        { name: "Ada", color: "#000" },
        { name: "Grace", color: "#111" },
      ],
      startingLife: 40,
      system: "fab",
      format: "cc",
    }),
    account: { ownerId: "owner-a", defaultMeSeat: 0 },
  })
  fireEvent.press(screen.getByTestId("me-deck"))
  fireEvent.press(screen.getByTestId(`me-deck-option-${local.localId}`))
  expect(screen.getByTestId("start-game-button")).toBeEnabled()
  await act(async () => fireEvent.press(screen.getByTestId("start-game-button")))
  expect(onStartLocal.mock.calls[0][2].account.deckKey).toBe(local.localId)
  act(() => clearGuestDecks())
})

it("explains Cloud vs Nearby under Run game on using Wi-Fi state", () => {
  const mockNetwork = jest.mocked(useNetworkState)
  mockNetwork.mockReturnValue({ isConnected: true, type: NetworkStateType.WIFI })
  const view = setup({ mode: "connected", onNearby: jest.fn() })
  expect(view.getByTestId("host-on-hint")).toHaveTextContent(
    "Play across devices anywhere without an account. Sign in to sync history and use decks.",
  )
  fireEvent.press(view.getByTestId("host-on-nearby"))
  expect(view.getByTestId("host-on-hint")).toHaveTextContent(
    "Same Wi-Fi, no account or internet needed.",
  )

  mockNetwork.mockReturnValue({ isConnected: true, type: NetworkStateType.CELLULAR })
  view.rerender(
    themed(
      <NewGameScreen
        defaults={NO_SYSTEM_SETTINGS}
        mode="connected"
        onModeChange={jest.fn()}
        onBack={jest.fn()}
        onStartLocal={jest.fn()}
        connected={readyHost}
        onNearby={jest.fn()}
      />,
    ),
  )
  expect(view.getByTestId("host-on-hint")).toHaveTextContent(
    "Connect to Wi-Fi to host a nearby game.",
  )
  mockNetwork.mockReturnValue({
    isConnected: true,
    isInternetReachable: true,
    type: NetworkStateType.WIFI,
  })
})

it("continues hosting automatically once sign-in finishes", () => {
  const host = jest.fn()
  const request = jest.fn()
  const props = {
    defaults: NO_SYSTEM_SETTINGS,
    mode: "connected" as const,
    onModeChange: jest.fn(),
    onBack: jest.fn(),
    onStartLocal: jest.fn(),
  }
  const view = render(
    themed(
      <NewGameScreen
        {...props}
        connected={{
          ...readyHost,
          ready: false,
          host,
          access: { kind: "signIn", label: "Sign in to host", request },
        }}
      />,
    ),
  )

  fireEvent.press(view.getByTestId("host-connected-button"))
  expect(request).toHaveBeenCalledWith("Sign in to host an online game. Your setup stays ready.")
  expect(host).not.toHaveBeenCalled()

  view.rerender(themed(<NewGameScreen {...props} connected={{ ...readyHost, host }} />))
  expect(host).toHaveBeenCalledTimes(1)
})

it("hosts a guest Cloud lobby directly and shows the guest limit card only when rate-limited", () => {
  const host = jest.fn()
  const request = jest.fn()
  const clearGuestLimit = jest.fn()
  const onNearby = jest.fn()
  const props = {
    defaults: NO_SYSTEM_SETTINGS,
    mode: "connected" as const,
    onModeChange: jest.fn(),
    onBack: jest.fn(),
    onStartLocal: jest.fn(),
    onNearby,
  }
  const view = render(
    themed(
      <NewGameScreen
        {...props}
        connected={{
          ...readyHost,
          guest: true,
          host,
          clearGuestLimit,
          signInToHost: request,
        }}
      />,
    ),
  )

  expect(view.queryByTestId("host-guest-rate-limit-card")).toBeNull()
  fireEvent.changeText(view.getByTestId("guest-host-name-input"), "Taylor")
  fireEvent.press(view.getByTestId("host-connected-button"))
  expect(request).not.toHaveBeenCalled()
  expect(host).toHaveBeenCalledWith(expect.objectContaining({ hostDisplayName: "Taylor" }))

  view.rerender(
    themed(
      <NewGameScreen
        {...props}
        connected={{
          ...readyHost,
          guest: true,
          guestRateLimited: true,
          host,
          clearGuestLimit,
          signInToHost: request,
        }}
      />,
    ),
  )

  expect(view.getByTestId("host-guest-rate-limit-card")).toBeTruthy()
  fireEvent.press(view.getByTestId("host-guest-limit-sign-in"))
  expect(request).toHaveBeenCalledWith("Sign in to host an online game. Your setup stays ready.")

  view.rerender(themed(<NewGameScreen {...props} connected={{ ...readyHost, host }} />))
  expect(host).toHaveBeenCalledTimes(2)
})

it("switches to Nearby from the guest host limit card on Wi-Fi", () => {
  const mockNetwork = jest.mocked(useNetworkState)
  mockNetwork.mockReturnValue({ isConnected: true, type: NetworkStateType.WIFI })
  const clearGuestLimit = jest.fn()
  const view = render(
    themed(
      <NewGameScreen
        defaults={NO_SYSTEM_SETTINGS}
        mode="connected"
        onModeChange={jest.fn()}
        onBack={jest.fn()}
        onStartLocal={jest.fn()}
        onNearby={jest.fn()}
        connected={{
          ...readyHost,
          guest: true,
          guestRateLimited: true,
          clearGuestLimit,
          access: { kind: "signIn", label: "Sign in to host", request: jest.fn() },
        }}
      />,
    ),
  )

  fireEvent.press(view.getByTestId("host-guest-limit-nearby"))
  expect(clearGuestLimit).toHaveBeenCalledTimes(1)
  expect(view.getByTestId("host-on-nearby").props.accessibilityState.selected).toBe(true)
})
