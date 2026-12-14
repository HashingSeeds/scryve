import { fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { SessionRecoveryBanner, SessionRecoveryToast } from "./SessionRecoveryNotice"

const mockReauthenticate = jest.fn()
const mockOpenAuth = jest.fn()
const mockDismiss = jest.fn()
let mockAuth: {
  sessionRecovery?: { kind: "expired" | "rejected"; accountKey: string; handle?: string }
  sessionRecoveryToastVisible?: boolean
  sessionRecoveryBannerVisible?: boolean
  openAuth: jest.Mock
  reauthenticate: jest.Mock
  dismissSessionRecovery: jest.Mock
}

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

jest.mock("./AuthContext", () => ({
  useAuthAccess: () => mockAuth,
}))

describe("SessionRecoveryNotice", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockAuth = {
      sessionRecovery: { kind: "expired", accountKey: "user-1", handle: "@ada" },
      sessionRecoveryToastVisible: true,
      sessionRecoveryBannerVisible: true,
      openAuth: mockOpenAuth,
      reauthenticate: mockReauthenticate,
      dismissSessionRecovery: mockDismiss,
    }
  })

  it("renders a dismissible Play toast that triggers reauthentication without blocking", () => {
    render(
      <ThemeProvider initialContext="light">
        <SessionRecoveryToast />
      </ThemeProvider>,
    )

    expect(screen.getByTestId("session-recovery-toast")).toBeTruthy()
    expect(screen.getByText("Session expired for @ada. Local play still works.")).toBeTruthy()

    fireEvent.press(screen.getByTestId("session-recovery-toast-sign-in"))
    expect(mockReauthenticate).toHaveBeenCalledTimes(1)

    fireEvent.press(screen.getByTestId("session-recovery-toast-dismiss"))
    expect(mockDismiss).toHaveBeenCalledWith("play")
  })

  it("renders quiet restore banners on Decks and History with handle or fallback copy", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <>
          <SessionRecoveryBanner surface="decks" />
          <SessionRecoveryBanner surface="history" />
        </>
      </ThemeProvider>,
    )

    expect(
      screen.getByText("Session expired for @ada. Sign in to restore your synced decks."),
    ).toBeTruthy()
    expect(
      screen.getByText("Session expired for @ada. Sign in to see your cloud history."),
    ).toBeTruthy()

    fireEvent.press(screen.getByTestId("session-recovery-banner-decks-sign-in"))
    expect(mockReauthenticate).toHaveBeenCalledTimes(1)

    fireEvent.press(screen.getByTestId("session-recovery-banner-history-dismiss"))
    expect(mockDismiss).toHaveBeenCalledWith("banner")

    mockAuth = {
      ...mockAuth,
      sessionRecovery: { kind: "expired", accountKey: "user-2" },
    }
    view.rerender(
      <ThemeProvider initialContext="light">
        <>
          <SessionRecoveryBanner surface="decks" />
          <SessionRecoveryBanner surface="history" />
        </>
      </ThemeProvider>,
    )
    expect(
      screen.getByText("Your session expired. Sign in to restore your synced decks."),
    ).toBeTruthy()
    expect(
      screen.getByText("Your session expired. Sign in to see your cloud history."),
    ).toBeTruthy()
  })

  it("renders nothing when recovery is absent or dismissed", () => {
    mockAuth = {
      ...mockAuth,
      sessionRecoveryToastVisible: false,
      sessionRecoveryBannerVisible: false,
    }
    render(
      <ThemeProvider initialContext="light">
        <>
          <SessionRecoveryToast />
          <SessionRecoveryBanner surface="decks" />
        </>
      </ThemeProvider>,
    )

    expect(screen.queryByTestId("session-recovery-toast")).toBeNull()
    expect(screen.queryByTestId("session-recovery-banner-decks")).toBeNull()
  })
})
