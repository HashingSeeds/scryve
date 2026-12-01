import { AppState, Modal } from "react-native"
import { act, fireEvent, render } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import { localGameRepository } from "@/features/game/localPersistence"
import { ThemeProvider } from "@/theme/context"

import Index from "../src/app/index"

const mockFocus: { current?: () => void } = {}
jest.mock("expo-router", () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: () => ({}),
  useFocusEffect: (effect: () => void) => {
    mockFocus.current = effect
    jest.requireActual<typeof import("react")>("react").useEffect(effect, [effect])
  },
  Redirect: () => null,
}))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => ({ isSignedIn: false, openAuth: jest.fn() }),
}))
jest.mock("@/features/connected/ConnectedSetupSource", () => ({ ConnectedSetupSource: () => null }))

function finishFirstMatchGame() {
  const onAppState: ((state: string) => void)[] = []
  jest.spyOn(AppState, "addEventListener").mockImplementation((_, listener) => {
    onAppState.push(listener as (state: string) => void)
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>
  })
  localGameRepository.saveActiveGame(
    createLocalGame({
      players: [
        { name: "Ada", color: "#41476E" },
        { name: "Grace", color: "#39755C" },
      ],
      startingLife: 2,
      match: { bestOf: 3 },
    }),
  )
  const view = render(
    <ThemeProvider>
      <Index />
    </ThemeProvider>,
  )
  fireEvent.press(view.getByTestId("life-seat-1-1"))
  fireEvent.press(view.getByTestId("game-menu-button"))
  fireEvent.press(view.getByTestId("end-game-button"))
  fireEvent.press(view.getByTestId("end-game-winner-0"))
  fireEvent.press(view.getByTestId("confirm-end-game-button"))
  for (const modal of view.UNSAFE_queryAllByType(Modal))
    if (modal.props.visible === false) act(() => modal.props.onDismiss?.())
  const foreground = () => act(() => onAppState.forEach((listener) => listener("active")))
  const lifeShown = () =>
    view.getByTestId("life-total-seat-1", { includeHiddenElements: true }).props.children
  return { view, foreground, lifeShown }
}

it("keeps the finished board through a foreground once the summary is put away, and moves on when the board is returned to", () => {
  const { view, foreground, lifeShown } = finishFirstMatchGame()
  act(() => mockFocus.current?.())
  fireEvent.press(view.getByTestId("sheet-swipe-down"))

  foreground()
  expect(lifeShown()).toBe("3")

  act(() => mockFocus.current?.())
  expect(lifeShown()).toBe("2")
})

it("lands on the next match game when the board is returned to after a foreground under the summary", () => {
  const { view, foreground, lifeShown } = finishFirstMatchGame()
  foreground()
  fireEvent.press(view.getByTestId("sheet-swipe-down"))

  act(() => mockFocus.current?.())

  expect(lifeShown()).toBe("2")
  expect(localGameRepository.loadActiveGame()?.match?.gameNumber).toBe(2)
})
