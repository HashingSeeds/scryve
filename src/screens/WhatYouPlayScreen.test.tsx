import { fireEvent, render, screen } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { WhatYouPlayScreen } from "./WhatYouPlayScreen"

const mockOpenAuth = jest.fn()
let mockAuth = { configured: true, isSignedIn: false, openAuth: mockOpenAuth }

jest.mock("expo-router", () => ({ router: { push: jest.fn() } }))
jest.mock("@/features/auth/AuthContext", () => ({
  useAuthAccess: () => mockAuth,
}))
jest.mock("@/features/legal/useFirstUseSharing", () => ({
  useFirstUseSharing: () => ({
    configured: false,
    sharing: false,
    setSharing: jest.fn(),
    saveFailed: false,
    saveSharing: () => true,
  }),
}))

describe("WhatYouPlayScreen", () => {
  beforeEach(() => {
    mockOpenAuth.mockClear()
    mockAuth = { configured: true, isSignedIn: false, openAuth: mockOpenAuth }
  })

  it("offers a returning-player Sign in link when signed out", () => {
    render(
      <ThemeProvider initialContext="dark">
        <WhatYouPlayScreen onChoose={jest.fn()} />
      </ThemeProvider>,
    )
    const button = screen.getByTestId("what-you-play-sign-in")
    expect(button).toHaveTextContent("Already have an account? Sign in")
    fireEvent.press(button)
    expect(mockOpenAuth).toHaveBeenCalledTimes(1)
  })

  it("hides the Sign in link when already signed in or cloud auth is unconfigured", () => {
    mockAuth = { configured: true, isSignedIn: true, openAuth: mockOpenAuth }
    const { rerender } = render(
      <ThemeProvider initialContext="dark">
        <WhatYouPlayScreen onChoose={jest.fn()} />
      </ThemeProvider>,
    )
    expect(screen.queryByTestId("what-you-play-sign-in")).toBeNull()

    mockAuth = { configured: false, isSignedIn: false, openAuth: mockOpenAuth }
    rerender(
      <ThemeProvider initialContext="dark">
        <WhatYouPlayScreen onChoose={jest.fn()} />
      </ThemeProvider>,
    )
    expect(screen.queryByTestId("what-you-play-sign-in")).toBeNull()
  })
})
