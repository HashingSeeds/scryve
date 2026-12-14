import { fireEvent, render, screen, waitFor } from "@testing-library/react-native"
import type { Service } from "react-native-zeroconf"

import { ThemeProvider } from "@/theme/context"

import { nearbyEventServiceName } from "./nearbyEventProtocol"
import { NearbyEventsScreen } from "./NearbyEventsScreen"

function renderScreen(
  unsaved: boolean,
  overrides: Partial<Parameters<typeof NearbyEventsScreen>[0]> = {},
) {
  const onHost = jest.fn()
  const onJoin = jest.fn(async () => "joined" as const)
  render(
    <ThemeProvider>
      <NearbyEventsScreen
        hosted={{ name: "Friday Modern", detail: "Finished", running: false, unsaved }}
        events={[]}
        denied={false}
        name="Ada"
        askName={false}
        onNameChange={jest.fn()}
        onBack={jest.fn()}
        onHost={onHost}
        onOpenHosted={jest.fn()}
        onJoin={onJoin}
        {...overrides}
      />
    </ThemeProvider>,
  )
  return { onHost, onJoin }
}

const service = {
  name: nearbyEventServiceName("AB12CD", "Friday Modern"),
} as Service

it("asks before a new event replaces a finished one that isn't saved", () => {
  const { onHost } = renderScreen(true)
  fireEvent.press(screen.getByTestId("host-nearby-event"))
  expect(onHost).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId("replace-hosted-event"))
  expect(onHost).toHaveBeenCalledTimes(1)
})

it("hosts right away when the finished event is saved", () => {
  const { onHost } = renderScreen(false)
  fireEvent.press(screen.getByTestId("host-nearby-event"))
  expect(onHost).toHaveBeenCalledTimes(1)
})

it("auto-joins a scanned nearby event when a player name is already saved", async () => {
  const { onJoin } = renderScreen(false, {
    initialCode: "ab12cd",
    askName: true,
    name: "Ada",
    events: [service],
  })
  await waitFor(() => expect(onJoin).toHaveBeenCalledTimes(1))
  expect(onJoin).toHaveBeenCalledWith(service)
})

it("waits for the player to finish typing when no name was saved before scanning", () => {
  const { onJoin } = renderScreen(false, {
    initialCode: "AB12CD",
    askName: true,
    name: "",
    events: [service],
  })
  expect(onJoin).not.toHaveBeenCalled()
})

it("cancels pending auto-join once the player manually joins another event", () => {
  const other = { name: nearbyEventServiceName("EF34GH", "Saturday Draft") } as Service
  const onJoin = jest.fn(() => new Promise<"joined">(() => undefined))
  const view = render(
    <ThemeProvider>
      <NearbyEventsScreen
        initialCode="AB12CD"
        hosted={null}
        events={[other]}
        denied={false}
        name="Ada"
        askName
        onNameChange={jest.fn()}
        onBack={jest.fn()}
        onHost={jest.fn()}
        onOpenHosted={jest.fn()}
        onJoin={onJoin}
      />
    </ThemeProvider>,
  )
  fireEvent.press(screen.getByTestId("join-EF34GH"))
  expect(onJoin).toHaveBeenCalledTimes(1)
  expect(onJoin).toHaveBeenCalledWith(other)
  view.rerender(
    <ThemeProvider>
      <NearbyEventsScreen
        initialCode="AB12CD"
        hosted={null}
        events={[other, service]}
        denied={false}
        name="Ada"
        askName
        onNameChange={jest.fn()}
        onBack={jest.fn()}
        onHost={jest.fn()}
        onOpenHosted={jest.fn()}
        onJoin={onJoin}
      />
    </ThemeProvider>,
  )
  expect(onJoin).toHaveBeenCalledTimes(1)
})

it("waits until focused before auto-joining a scanned nearby event", () => {
  const { onJoin } = renderScreen(false, {
    initialCode: "AB12CD",
    focused: false,
    askName: true,
    name: "Ada",
    events: [service],
  })
  expect(onJoin).not.toHaveBeenCalled()
})
