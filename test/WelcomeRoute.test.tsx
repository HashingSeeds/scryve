import { act, fireEvent, render } from "@testing-library/react-native"

import { LOCAL_KEYS, localGameRepository } from "@/features/game/localPersistence"
import type { WelcomeBackProps } from "@/features/welcome/WelcomeBack"
import { ThemeProvider } from "@/theme/context"
import { storage } from "@/utils/storage"

import Index from "../src/app/index"

const mockAuth = {
  configured: true,
  isLoaded: true,
  isSignedIn: false,
  userId: undefined as string | undefined,
  openAuth: jest.fn(),
}
const mockRedirect = jest.fn()
let mockWelcomeBack: WelcomeBackProps | undefined

jest.mock("@/features/connected/ConnectedSetupSource", () => ({ ConnectedSetupSource: () => null }))
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: jest.fn(),
  Redirect: ({ href }: { href: string }) => {
    mockRedirect(href)
    return null
  },
}))
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => mockAuth }))
jest.mock("@/screens/CurrentGameScreen", () => {
  const { View } = require("react-native") as typeof import("react-native")
  return { CurrentGameScreen: () => <View testID="board" /> }
})
jest.mock("@/features/welcome/WelcomeBack", () => ({
  WelcomeBack: (props: WelcomeBackProps) => {
    mockWelcomeBack = props
    return null
  },
}))

const mockChooseRulesSearch = jest.fn()
jest.mock("@/features/rules/rulesSearchDownload", () => ({
  ...jest.requireActual<typeof import("@/features/rules/rulesSearchDownload")>(
    "@/features/rules/rulesSearchDownload",
  ),
  rulesSearchSupported: true,
  chooseRulesSearch: (wanted: boolean) => mockChooseRulesSearch(wanted),
}))

const open = () =>
  render(
    <ThemeProvider initialContext="dark">
      <Index />
    </ThemeProvider>,
  )

describe("first launch", () => {
  beforeEach(() => {
    storage.remove(LOCAL_KEYS.settings)
    localGameRepository.clearActiveGame()
    Object.assign(mockAuth, { isSignedIn: false, userId: undefined })
    mockRedirect.mockClear()
    mockChooseRulesSearch.mockClear()
    mockWelcomeBack = undefined
  })

  it("starts a player on the board with the first game picked", () => {
    const view = open()
    fireEvent.press(view.getByTestId("welcome-continue"))
    expect(view.queryByTestId("welcome-opens")).toBeNull()
    fireEvent.press(view.getByTestId("welcome-game-pokemon"))
    fireEvent.press(view.getByTestId("welcome-game-mtg"))
    fireEvent.press(view.getByTestId("welcome-start"))

    expect(view.getByTestId("board")).toBeTruthy()
    expect(localGameRepository.loadSettings()).toMatchObject({
      defaultSystem: "pokemon",
      defaultFormat: "standard",
      defaultPlayerCount: 2,
      playedSystems: ["pokemon", "mtg"],
      launchDestination: "play",
    })
    expect(localGameRepository.loadSettings().askWhatYouPlay).toBeUndefined()
  })

  it("offers smarter rules search only with a game that has it, and downloads on Start", () => {
    const view = open()
    fireEvent.press(view.getByTestId("welcome-continue"))
    fireEvent.press(view.getByTestId("welcome-game-pokemon"))
    expect(view.queryByTestId("welcome-rules-search")).toBeNull()
    fireEvent.press(view.getByTestId("welcome-game-mtg"))
    expect(view.getByTestId("welcome-rules-search")).toBeTruthy()
    expect(mockChooseRulesSearch).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId("welcome-start"))
    expect(mockChooseRulesSearch).toHaveBeenCalledWith(true)
  })

  it("remembers a player who turns smarter rules search off", () => {
    const view = open()
    fireEvent.press(view.getByTestId("welcome-continue"))
    fireEvent.press(view.getByTestId("welcome-game-mtg"))
    fireEvent.press(view.getByTestId("welcome-rules-search"))
    fireEvent.press(view.getByTestId("welcome-start"))
    expect(mockChooseRulesSearch).toHaveBeenCalledWith(false)
  })

  it("opens a vendor who also runs a store to the screen they choose", () => {
    const view = open()
    fireEvent.press(view.getByTestId("welcome-role-play"))
    fireEvent.press(view.getByTestId("welcome-role-decks"))
    fireEvent.press(view.getByTestId("welcome-role-events"))
    fireEvent.press(view.getByTestId("welcome-continue"))
    fireEvent.press(view.getByTestId("welcome-opens-events"))
    fireEvent.press(view.getByTestId("welcome-skip"))

    expect(mockRedirect).toHaveBeenLastCalledWith("/events")
    expect(localGameRepository.loadSettings()).toMatchObject({
      defaultSystem: "mtg",
      defaultFormat: "commander",
      launchDestination: "events",
    })
  })

  it("skips the questions for a returning player and starts from their newest deck", () => {
    Object.assign(mockAuth, { isSignedIn: true, userId: "user_1" })
    const view = open()
    act(() => mockWelcomeBack?.onContinue({ game: "ygo", format: "advanced" }))

    expect(view.getByTestId("board")).toBeTruthy()
    expect(localGameRepository.loadSettings()).toMatchObject({
      defaultSystem: "ygo",
      launchDestination: "play",
    })
  })

  it("asks the questions when the account has nothing in it", () => {
    Object.assign(mockAuth, { isSignedIn: true, userId: "user_2" })
    const view = open()
    act(() => mockWelcomeBack?.onEmpty())

    expect(view.getByTestId("welcome-continue")).toBeTruthy()
    expect(view.queryByTestId("welcome-sign-in")).toBeNull()
  })
})
