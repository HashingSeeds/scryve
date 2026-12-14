import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { AccountProfile } from "./AccountControls"

const mockSignOut = jest.fn<Promise<void>, []>(async () => undefined)
const mockUserReload = jest.fn<Promise<void>, []>(async () => undefined)
const mockReportCrash = jest.fn()
jest.mock("@/utils/crashReporting", () => ({
  ErrorType: { HANDLED: "Handled" },
  reportCrash: (...args: unknown[]) => mockReportCrash(...args),
}))
const mockWriteSessionHint = jest.fn()
jest.mock("./sessionHint", () => ({
  writeSessionHint: (hint: unknown) => mockWriteSessionHint(hint),
}))

jest.mock("@clerk/expo", () => ({
  isClerkAPIResponseError: (error: { clerkError?: boolean }) => error.clerkError === true,
  useClerk: () => ({ signOut: mockSignOut }),
  useUser: () => ({
    user: {
      id: "user_ada",
      fullName: "Ada Lovelace",
      username: "ada",
      imageUrl: "https://example.com/ada.png",
      primaryEmailAddress: { emailAddress: "ada@example.com" },
      reload: mockUserReload,
    },
  }),
}))

jest.mock("@clerk/expo/native-components", () => {
  const { View } = jest.requireActual("react-native")
  return {
    UserProfileView: (props: object) => <View testID="native-user-profile" {...props} />,
  }
})

describe("AccountControls", () => {
  beforeEach(() => jest.clearAllMocks())

  const legalProps = {
    onOpenTerms: jest.fn(),
    onOpenPrivacy: jest.fn(),
    onOpenGameContentNotices: jest.fn(),
  }

  it("renders the Scryve account screen before Clerk's profile manager", () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <AccountProfile onBack={jest.fn()} {...legalProps} />
      </ThemeProvider>,
    )

    expect(view.getByText("Ada Lovelace")).toBeTruthy()
    expect(view.getByText("ada@example.com")).toBeTruthy()
    expect(view.queryByTestId("native-user-profile")).toBeNull()

    fireEvent.press(view.getByTestId("manage-profile-item"))

    expect(view.getByTestId("native-user-profile")).toHaveStyle({ flex: 1 })
    expect(view.getByTestId("native-user-profile").props.isDismissible).toBeUndefined()
  })

  it("marks signed-out while Clerk's profile sheet is open and restores the hint on dismiss when the session is still active", async () => {
    const view = render(
      <ThemeProvider initialContext="light">
        <AccountProfile onBack={jest.fn()} {...legalProps} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("manage-profile-item"))
    expect(mockWriteSessionHint).toHaveBeenLastCalledWith({ userId: null, signedOutByUser: true })

    fireEvent(view.getByTestId("native-user-profile"), "dismiss")
    await waitFor(() =>
      expect(mockWriteSessionHint).toHaveBeenLastCalledWith({
        userId: "user_ada",
        lastUserId: "user_ada",
        lastHandle: "@ada",
        signedOutByUser: false,
      }),
    )
    expect(mockUserReload).toHaveBeenCalledTimes(1)
  })

  it("keeps signedOutByUser true when signing out inside Clerk's profile sheet", async () => {
    mockUserReload.mockRejectedValueOnce(new Error("Signed out"))
    const view = render(
      <ThemeProvider initialContext="light">
        <AccountProfile onBack={jest.fn()} {...legalProps} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("manage-profile-item"))
    expect(mockWriteSessionHint).toHaveBeenLastCalledWith({ userId: null, signedOutByUser: true })

    fireEvent(view.getByTestId("native-user-profile"), "dismiss")
    await waitFor(() => expect(mockUserReload).toHaveBeenCalledTimes(1))
    expect(mockWriteSessionHint).toHaveBeenCalledTimes(1)
  })

  it("ignores a stale profile-dismiss reload if sign out starts before reload finishes", async () => {
    let resolveReload!: () => void
    mockUserReload.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveReload = resolve
        }),
    )
    const view = render(
      <ThemeProvider initialContext="light">
        <AccountProfile onBack={jest.fn()} {...legalProps} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("manage-profile-item"))
    fireEvent(view.getByTestId("native-user-profile"), "dismiss")
    fireEvent.press(view.getByTestId("sign-out-button"))
    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))

    resolveReload()
    await Promise.resolve()
    expect(mockWriteSessionHint).toHaveBeenLastCalledWith({ userId: null, signedOutByUser: true })
    expect(
      mockWriteSessionHint.mock.calls.some(
        ([hint]) => (hint as { signedOutByUser?: boolean }).signedOutByUser === false,
      ),
    ).toBe(false)
  })

  it("tells the route a sign out is in flight before Clerk drops the session", async () => {
    const onSigningOut = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AccountProfile onSigningOut={onSigningOut} {...legalProps} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("sign-out-button"))

    await waitFor(() => expect(mockSignOut).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onSigningOut.mock.calls).toEqual([[true], [false]]))
    expect(onSigningOut.mock.invocationCallOrder[0]).toBeLessThan(
      mockSignOut.mock.invocationCallOrder[0],
    )
    expect(mockWriteSessionHint).toHaveBeenCalledWith({ userId: null, signedOutByUser: true })
    expect(mockWriteSessionHint.mock.invocationCallOrder[0]).toBeLessThan(
      mockSignOut.mock.invocationCallOrder[0],
    )
  })

  it("sends a failed sign out to Sentry with Clerk's error codes", async () => {
    const failure = Object.assign(new Error("Unauthorized"), {
      clerkError: true,
      errors: [{ code: "authentication_invalid" }, { code: "session_not_found" }],
    })
    mockSignOut.mockRejectedValueOnce(failure)
    const onSigningOut = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <AccountProfile onSigningOut={onSigningOut} {...legalProps} />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("sign-out-button"))

    await waitFor(() => expect(view.getByText("Could not sign out. Try again.")).toBeTruthy())
    expect(onSigningOut.mock.calls).toEqual([[true], [false]])
    expect(mockReportCrash).toHaveBeenCalledWith(failure, "Handled", {
      tags: { area: "auth.signOut", clerkCodes: "authentication_invalid,session_not_found" },
    })
  })
})
