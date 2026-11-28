import type { ReactNode } from "react"
import { Modal } from "react-native"
import { act, fireEvent, render, screen } from "@testing-library/react-native"

import { createLocalGame } from "@/features/game/domain"
import type { ConnectedHostFeed, LocalConnectFeed } from "@/screens/NewGameScreen"
import { ThemeProvider } from "@/theme/context"

import type { PublishedGame } from "./LocalGamePublishSource"
import { LocalPhoneSeatDialog } from "./LocalPhoneSeatDialog"

jest.mock("expo-router", () => ({ router: { replace: jest.fn() } }))
jest.mock("@/features/auth/AuthContext", () => ({ useAuthAccess: () => ({ configured: true }) }))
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

function renderDialog(game: ReturnType<typeof fourSeats>, onPublished = jest.fn()) {
  render(
    <ThemeProvider>
      <LocalPhoneSeatDialog
        game={game}
        phonePlayerId={game.players[2].id}
        onPublished={onPublished}
        onClose={jest.fn()}
      />
    </ThemeProvider>,
  )
  return onPublished
}

describe("LocalPhoneSeatDialog", () => {
  beforeEach(() => jest.clearAllMocks())

  it("asks which seat hosts, never the phone's, and hands the phone's seat on", () => {
    const game = fourSeats()
    const onPublished = renderDialog(game)
    act(() => mockSetupChange({ ...host, ready: true }))

    expect(screen.queryByTestId("phone-seat-host-3")).toBeNull()
    fireEvent.press(screen.getByTestId("phone-seat-host-1"))
    expect(mockPublish).toHaveBeenCalledWith(game.players[0].id)

    act(() => mockPublished({ publicId: "published", manualCode: "AB12CD" }))
    expect(onPublished).toHaveBeenCalledWith({ publicId: "published", manualCode: "AB12CD" }, 3)
  })

  it("steps aside for sign-in, then publishes as the signed-in seat", () => {
    const game = fourSeats(0)
    renderDialog(game)
    const request = jest.fn()
    act(() => mockSetupChange({ ...host, ready: false, access: { label: "Sign in", request } }))
    fireEvent.press(screen.getByTestId("phone-seat-access"))
    const modal = screen.UNSAFE_getByType(Modal)
    expect(modal.props.visible).toBe(false)
    expect(request).not.toHaveBeenCalled()
    act(() => modal.props.onDismiss())
    expect(request).toHaveBeenCalledTimes(1)
    expect(mockPublish).not.toHaveBeenCalled()

    act(() => mockSetupChange({ ...host, ready: true }))
    act(() => mockSetupChange({ ...host, ready: true, busy: true }))
    expect(mockPublish).toHaveBeenCalledTimes(1)
    expect(mockPublish).toHaveBeenCalledWith(game.players[0].id)
    expect(screen.UNSAFE_getByType(Modal).props.visible).toBe(true)
  })
})
