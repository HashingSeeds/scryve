import { act, fireEvent, render, screen, within } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { resetAutoAssignUsernameForTests } from "./autoAssignUsername"
import { ChangeUsernameDialog } from "./ChangeUsernameDialog"

const mockUserReload = jest.fn(async () => undefined)
const mockUserUpdate = jest.fn(async ({ username }: { username: string }) => ({ username }))
const mockConvexAction = jest.fn(async (_ref: unknown, args: { username?: string }) => ({
  status: "saved",
  username: args.username ?? "swift-falcon-09",
}))
const mockUsernameCheck = jest.fn(async () => ({ acceptable: true }))
let mockUsername: string | null = "clever-otter-42"
let mockOnline = true

jest.mock("@clerk/expo", () => ({
  useUser: () => ({
    user: {
      id: "user-1",
      username: mockUsername,
      reload: mockUserReload,
      update: mockUserUpdate,
    },
  }),
}))
jest.mock("convex/react", () => ({
  useConvex: () => ({ action: mockConvexAction, query: mockUsernameCheck }),
  useConvexAuth: () => ({ isAuthenticated: true }),
}))
jest.mock("./useConvexOnline", () => ({
  useConvexOnline: () => mockOnline,
}))
jest.mock("../../../convex/_generated/api", () => ({
  api: {
    users: { setUsername: "users.setUsername" },
    moderation: { usernameIsAcceptable: "moderation.usernameIsAcceptable" },
  },
}))

describe("ChangeUsernameDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks()
    resetAutoAssignUsernameForTests()
    mockUsername = "clever-otter-42"
    mockOnline = true
    mockUsernameCheck.mockResolvedValue({ acceptable: true })
    mockConvexAction.mockImplementation(async (_ref, args) => ({
      status: "saved",
      username: args.username ?? "swift-falcon-09",
    }))
    mockUserUpdate.mockImplementation(async ({ username }: { username: string }) => ({ username }))
  })

  it("rejects moderated names and saves acceptable ones through Convex", async () => {
    const onClose = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={onClose} />
      </ThemeProvider>,
    )

    expect(screen.getByTestId("change-username-input").props.value).toBe("clever-otter-42")
    mockConvexAction.mockResolvedValueOnce({ status: "not_allowed" } as never)
    fireEvent.changeText(screen.getByTestId("change-username-input"), "sh1t-lord")
    await act(async () => {
      fireEvent.press(screen.getByTestId("change-username-save"))
    })
    expect(screen.getByTestId("change-username-error")).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.changeText(screen.getByTestId("change-username-input"), "swift-falcon-09")
    await act(async () => {
      fireEvent.press(screen.getByTestId("change-username-save"))
    })
    expect(mockConvexAction).toHaveBeenCalledWith("users.setUsername", {
      username: "swift-falcon-09",
      expectedClerkUserId: "user-1",
    })
    expect(mockUserReload).toHaveBeenCalledTimes(1)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("closes without writing when the username is unchanged", async () => {
    const onClose = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={onClose} />
      </ThemeProvider>,
    )
    await act(async () => {
      fireEvent.press(screen.getByTestId("change-username-save"))
    })
    expect(mockConvexAction).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("keeps the dialog open with an error when fallback save returns the old username", async () => {
    mockConvexAction.mockResolvedValueOnce({ status: "unavailable" } as never)
    mockUserUpdate.mockResolvedValueOnce({ username: "clever-otter-42" })
    const onClose = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={onClose} />
      </ThemeProvider>,
    )
    fireEvent.changeText(screen.getByTestId("change-username-input"), "swift-falcon-09")
    await act(async () => {
      fireEvent.press(screen.getByTestId("change-username-save"))
    })
    expect(screen.getByTestId("change-username-error")).toBeTruthy()
    expect(onClose).not.toHaveBeenCalled()
  })

  it("shows reconnect error offline and keeps Cancel usable", async () => {
    mockOnline = false
    const onClose = jest.fn()
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={onClose} />
      </ThemeProvider>,
    )
    fireEvent.changeText(screen.getByTestId("change-username-input"), "swift-falcon-09")
    await act(async () => {
      fireEvent.press(screen.getByTestId("change-username-save"))
    })
    expect(screen.getByTestId("change-username-error")).toHaveTextContent("Reconnect to continue.")
    expect(mockConvexAction).not.toHaveBeenCalled()
    fireEvent.press(screen.getByText("Cancel"))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it("scrolls the field and checklist while keeping its actions below the scroll area", () => {
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={jest.fn()} />
      </ThemeProvider>,
    )

    const scroll = screen.getByTestId("change-username-scroll")
    expect(scroll.props.keyboardShouldPersistTaps).toBe("handled")
    expect(within(scroll).getByTestId("change-username-input")).toBeTruthy()
    expect(within(scroll).queryByTestId("change-username-suggest")).toBeNull()
    expect(screen.getByTestId("change-username-suggest")).toBeTruthy()
    expect(screen.getByTestId("change-username-save")).toBeTruthy()
  })

  it("prevents a late action response from closing or reloading after Cancel", async () => {
    const onClose = jest.fn()
    let resolveSave!: (value: unknown) => void
    mockConvexAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        }) as never,
    )
    render(
      <ThemeProvider initialContext="dark">
        <ChangeUsernameDialog onClose={onClose} />
      </ThemeProvider>,
    )
    fireEvent.changeText(screen.getByTestId("change-username-input"), "lucky-griffin-07")
    fireEvent.press(screen.getByTestId("change-username-save"))
    expect(screen.getByTestId("change-username-input").props.editable).toBe(false)
    fireEvent.press(screen.getByText("Cancel"))
    expect(onClose).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveSave({ status: "saved", username: "lucky-griffin-07" })
    })
    expect(mockUserReload).not.toHaveBeenCalled()
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
