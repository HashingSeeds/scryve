import { useNetworkState } from "expo-network"
import { act, renderHook } from "@testing-library/react-native"

import { resetDevNetwork, setDevNetworkOffline } from "@/devtools/devNetwork"

import { useConvexOnline } from "./useConvexOnline"

jest.mock("convex/react", () => ({
  useConvexConnectionState: () => ({ isWebSocketConnected: true }),
}))

describe("useConvexOnline", () => {
  afterEach(() => resetDevNetwork())

  it("goes offline when the device loses its network, before the socket notices", () => {
    jest.mocked(useNetworkState).mockReturnValue({})
    const { result, rerender } = renderHook(useConvexOnline)
    expect(result.current).toBe(true)

    jest.mocked(useNetworkState).mockReturnValue({ isConnected: false })
    rerender({})
    expect(result.current).toBe(false)
  })

  it("goes offline when dev network offline mode is active", () => {
    jest.mocked(useNetworkState).mockReturnValue({ isConnected: true })
    const { result } = renderHook(useConvexOnline)
    expect(result.current).toBe(true)

    act(() => setDevNetworkOffline(true))
    expect(result.current).toBe(false)

    act(() => setDevNetworkOffline(false))
    expect(result.current).toBe(true)
  })
})
