import { act, fireEvent, render, screen, waitFor } from "@testing-library/react-native"

import { InviteScannerScreen } from "@/screens/InviteScannerScreen"
import { ThemeProvider } from "@/theme/context"

import { JoinEventScreen } from "./JoinEventScreen"

jest.mock("@/screens/InviteScannerScreen", () => ({
  InviteScannerScreen: () => null,
}))

const access = {
  ready: true,
  loading: false,
  signedIn: true,
  ownerId: "user-1",
  request: jest.fn(),
} as const

function renderJoin(onJoin = jest.fn(async () => "joined" as const), onOtherInvite = jest.fn()) {
  return {
    onJoin,
    onOtherInvite,
    view: render(
      <ThemeProvider initialContext="light">
        <JoinEventScreen
          access={access}
          onBack={jest.fn()}
          onJoin={onJoin}
          onOtherInvite={onOtherInvite}
        />
      </ThemeProvider>,
    ),
  }
}

describe("JoinEventScreen", () => {
  it("joins a scanned cloud event QR and legacy bare code", async () => {
    const first = renderJoin()
    fireEvent.press(screen.getByTestId("scan-event-button"))
    act(() =>
      first.view
        .UNSAFE_getByType(InviteScannerScreen)
        .props.onInvite({ kind: "event", code: "AB12CD" }),
    )
    await waitFor(() => expect(first.onJoin).toHaveBeenCalledWith("AB12CD"))
    first.view.unmount()

    const second = renderJoin()
    fireEvent.press(screen.getByTestId("scan-event-button"))
    act(() =>
      second.view
        .UNSAFE_getByType(InviteScannerScreen)
        .props.onInvite({ kind: "code", code: "EF34GH", bare: true }),
    )
    await waitFor(() => expect(second.onJoin).toHaveBeenCalledWith("EF34GH"))
  })

  it("forwards nearby event and tagged game QRs to the caller", () => {
    const first = renderJoin()
    fireEvent.press(screen.getByTestId("scan-event-button"))
    act(() =>
      first.view
        .UNSAFE_getByType(InviteScannerScreen)
        .props.onInvite({ kind: "event", code: "AB12CD", nearby: true }),
    )
    expect(first.onJoin).not.toHaveBeenCalled()
    expect(first.onOtherInvite).toHaveBeenCalledWith({
      kind: "event",
      code: "AB12CD",
      nearby: true,
    })
    first.view.unmount()

    const second = renderJoin()
    fireEvent.press(screen.getByTestId("scan-event-button"))
    act(() =>
      second.view
        .UNSAFE_getByType(InviteScannerScreen)
        .props.onInvite({ kind: "code", code: "CD56EF" }),
    )
    expect(second.onJoin).not.toHaveBeenCalled()
    expect(second.onOtherInvite).toHaveBeenCalledWith({ kind: "code", code: "CD56EF" })
  })
})
