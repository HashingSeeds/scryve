import { act, fireEvent, render, screen } from "@testing-library/react-native"
import type { Service } from "react-native-zeroconf"

import { nearbyEventClient, type JoinOutcome } from "@/features/events/nearby/nearbyEventClient"
import { nearbyEventServiceName } from "@/features/events/nearby/nearbyEventProtocol"
import { saveLanName } from "@/features/lan/lanAvailability"
import { ThemeProvider } from "@/theme/context"

import NearbyEventsRoute from "./NearbyEventsRoute"

const mockPush = jest.fn()
const mockBack = jest.fn()
const mockReplace = jest.fn()
let mockCode: string | undefined = "AB12CD"
let mockEvents: Service[] = []

jest.mock("expo-router", () => {
  const React = require("react")
  return {
    router: {
      push: (...args: unknown[]) => mockPush(...args),
      back: () => mockBack(),
      replace: (...args: unknown[]) => mockReplace(...args),
      canGoBack: () => true,
    },
    useLocalSearchParams: () => ({ code: mockCode }),
    useFocusEffect: (effect: () => void | (() => void)) => {
      React.useEffect(effect, [effect])
    },
  }
})

jest.mock("@/features/events/nearby/nearbyEventClient", () => ({
  nearbyEventClient: { join: jest.fn(), leave: jest.fn() },
}))

jest.mock("@/features/events/nearby/nearbyEventHost", () => ({
  useNearbyEventHost: () => ({ event: null, importedFor: null }),
}))

jest.mock("@/features/events/nearby/useNearbyEvents", () => ({
  useNearbyEvents: () => ({ events: mockEvents, denied: false }),
}))

jest.mock("@/features/events/nearby/useNearbyImport", () => ({
  useNearbyImport: jest.fn(),
}))

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe("NearbyEventsRoute", () => {
  const firstService = { name: nearbyEventServiceName("AB12CD", "Friday Modern") } as Service
  const secondService = { name: nearbyEventServiceName("EF34GH", "Saturday Draft") } as Service

  beforeEach(() => {
    jest.clearAllMocks()
    saveLanName("Ada")
    mockCode = "AB12CD"
    mockEvents = [firstService, secondService]
  })

  it("cancels a pending auto-join when Host is pressed and ignores its late result", async () => {
    const first = deferred<JoinOutcome>()
    ;(nearbyEventClient.join as jest.Mock).mockReturnValueOnce(first.promise)

    render(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )

    expect(nearbyEventClient.join).toHaveBeenCalledTimes(1)
    fireEvent.press(screen.getByTestId("host-nearby-event"))
    expect(nearbyEventClient.leave).toHaveBeenCalledTimes(1)
    expect(mockPush).toHaveBeenCalledWith("/events/nearby/new")

    await act(async () => {
      first.resolve("joined")
      await first.promise
    })
    expect(mockPush).toHaveBeenCalledTimes(1)
  })

  it("cancels an earlier join when a second invite code arrives and ignores the stale result", async () => {
    const first = deferred<JoinOutcome>()
    const second = deferred<JoinOutcome>()
    ;(nearbyEventClient.join as jest.Mock)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)

    const view = render(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    expect(nearbyEventClient.join).toHaveBeenCalledWith(firstService, "AB12CD", "Ada")

    mockCode = "EF34GH"
    view.rerender(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    expect(nearbyEventClient.join).toHaveBeenCalledWith(secondService, "EF34GH", "Ada")

    await act(async () => {
      first.resolve("joined")
      await first.promise
    })
    expect(mockPush).not.toHaveBeenCalled()

    await act(async () => {
      second.resolve("joined")
      await second.promise
    })
    expect(mockPush).toHaveBeenCalledWith({
      pathname: "/events/nearby/[code]",
      params: { code: "EF34GH" },
    })
  })

  it("cancels a pending join right away when a new undiscovered invite code arrives", () => {
    const first = deferred<JoinOutcome>()
    ;(nearbyEventClient.join as jest.Mock).mockReturnValueOnce(first.promise)

    const view = render(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    expect(nearbyEventClient.join).toHaveBeenCalledTimes(1)

    mockCode = "ZZ99ZZ"
    view.rerender(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    expect(nearbyEventClient.leave).toHaveBeenCalledTimes(1)
  })

  it("does not auto-submit an unsaved typed draft when a nearby invite arrives", () => {
    saveLanName("")
    mockCode = undefined
    const view = render(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    fireEvent.changeText(screen.getByTestId("nearby-name-input"), "A")

    mockCode = "AB12CD"
    view.rerender(
      <ThemeProvider initialContext="light">
        <NearbyEventsRoute />
      </ThemeProvider>,
    )
    expect(nearbyEventClient.join).not.toHaveBeenCalled()
  })
})
