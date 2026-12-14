import type { ReactNode } from "react"
import { Modal } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import type { ConnectedHostFeed, LocalConnectFeed } from "@/screens/NewGameScreen"
import { ThemeProvider } from "@/theme/context"

import type { PublishedGame } from "./LocalGamePublishSource"
import { LocalPhoneSeatDialog } from "./LocalPhoneSeatDialog"

let mockAuth = { configured: true, authVisible: false, authDismissing: false, authAttempt: 0 }
jest.mock("expo-router", () => ({ router: { replace: jest.fn() } }))
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => mockAuth }))
let mockSetupChange: (feed: ConnectedHostFeed) => void
jest.mock("./ConnectedSetupSource", () => ({
  ConnectedSetupSource: ({ onChange }: { onChange: (feed: ConnectedHostFeed) => void }) => {
    mockSetupChange = onChange
    return null
  },
}))
const mockPublish = jest.fn()
let mockPublished: (published: PublishedGame) => void
jest.mock("./LocalGamePublishSource", () => ({
  LocalGamePublishSource: ({
    onPublished,
    children,
  }: {
    onPublished: (published: PublishedGame) => void
    children: (feed: LocalConnectFeed) => ReactNode
  }) => {
    mockPublished = onPublished
    return children({ publish: mockPublish })
  },
}))

const host = { busy: false, host: jest.fn(), exitGame: async () => false }

function fourSeats(meSeat?: number) {
  return createLocalGame({
    players: ["Ada", "Grace", "Linus", "Barbara"].map((name, index) => ({
      name,
      color: ["#FF0000", "#00FF00", "#0000FF", "#FFFF00"][index],
    })),
    startingLife: 40,
    ...(meSeat === undefined ? {} : { account: { ownerId: "user-1", meSeat } }),
  })
}

function renderDialog(
  game: ReturnType<typeof fourSeats>,
  onPublished = jest.fn(),
  onClose = jest.fn(),
) {
  render(
    <ThemeProvider>
      <LocalPhoneSeatDialog
        game={game}
        phonePlayerId={game.players[2].id}
        onPublished={onPublished}
        onClose={onClose}
      />
    </ThemeProvider>,
  )
  return { onPublished, onClose }
}

describe("LocalPhoneSeatDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuth = { configured: true, authVisible: false, authDismissing: false, authAttempt: 0 }
  })

  it("asks which seat hosts, never the phone's, and hands the phone's seat on", () => {
    const game = fourSeats()
    const { onPublished } = renderDialog(game)
    act(() => mockSetupChange({ ...host, ready: true }))

    expect(screen.queryByTestId("phone-seat-host-3")).toBeNull()
    fireEvent.press(screen.getByTestId("phone-seat-host-1"))
    expect(mockPublish).toHaveBeenCalledWith(game.players[0].id)

    act(() => mockPublished({ publicId: "published", manualCode: "AB12CD" }))
    expect(onPublished).toHaveBeenCalledWith({ publicId: "published", manualCode: "AB12CD" }, 3)
  })

  it("explains why sign-in is needed, steps aside, and publishes as the signed-in seat", () => {
    const game = fourSeats(0)
    renderDialog(game)
    const request = jest.fn()
    act(() =>
      mockSetupChange({
        ...host,
        ready: false,
        access: { kind: "signIn", label: "Sign in to host", active: false, request },
      }),
    )
    expect(screen.getByText("Connect to another device")).toBeTruthy()
    expect(
      screen.getByText("Sign in to move this game online so Linus can play from their phone."),
    ).toBeTruthy()
    expect(screen.getByTestId("phone-seat-access")).toHaveTextContent("Sign in")

    fireEvent.press(screen.getByTestId("phone-seat-access"))
    const modal = screen.UNSAFE_getByType(Modal)
    expect(modal.props.visible).toBe(false)
    expect(request).not.toHaveBeenCalled()
    act(() => modal.props.onDismiss())
    expect(request).toHaveBeenCalledWith("Sign in to connect this seat to another device.")
    expect(mockPublish).not.toHaveBeenCalled()

    act(() => mockSetupChange({ ...host, ready: true }))
    act(() => mockSetupChange({ ...host, ready: true, busy: true }))
    expect(mockPublish).toHaveBeenCalledTimes(1)
    expect(mockPublish).toHaveBeenCalledWith(game.players[0].id)
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true)
  })

  it("closes cleanly when sign-in is cancelled after stepping aside", () => {
    jest.useFakeTimers()
    try {
      const game = fourSeats(0)
      const { onClose } = renderDialog(game)
      const request = jest.fn()
      const access = { kind: "signIn" as const, label: "Sign in to host", active: false, request }
      act(() => mockSetupChange({ ...host, ready: false, access }))
      fireEvent.press(screen.getByTestId("phone-seat-access"))
      act(() => screen.UNSAFE_getByType(Modal).props.onDismiss())

      act(() => mockSetupChange({ ...host, ready: false, access: { ...access, active: true } }))
      act(() => mockSetupChange({ ...host, ready: false, access: { ...access, active: false } }))
      expect(onClose).not.toHaveBeenCalled()

      act(() => jest.advanceTimersByTime(5000))
      expect(onClose).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it("closes and never publishes if a separate sign-in attempt starts after cancellation", () => {
    const game = fourSeats(0)
    const onClose = jest.fn()
    const request = jest.fn(() => {
      mockAuth = { ...mockAuth, authVisible: true, authAttempt: mockAuth.authAttempt + 1 }
    })
    const ui = () => (
      <ThemeProvider>
        <LocalPhoneSeatDialog
          game={game}
          phonePlayerId={game.players[2].id}
          onPublished={jest.fn()}
          onClose={onClose}
        />
      </ThemeProvider>
    )
    const view = render(ui())
    const access = { kind: "signIn" as const, label: "Sign in to host", active: false, request }
    act(() => mockSetupChange({ ...host, ready: false, access }))
    fireEvent.press(screen.getByTestId("phone-seat-access"))
    act(() => screen.UNSAFE_getByType(Modal).props.onDismiss())
    view.rerender(ui())

    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 1 }
    view.rerender(ui())
    mockAuth = { ...mockAuth, authVisible: true, authAttempt: 2 }
    view.rerender(ui())
    expect(onClose).toHaveBeenCalledTimes(1)

    mockAuth = { ...mockAuth, authVisible: false, authAttempt: 2 }
    act(() => mockSetupChange({ ...host, ready: true }))
    view.rerender(ui())
    expect(mockPublish).not.toHaveBeenCalled()
  })
})
