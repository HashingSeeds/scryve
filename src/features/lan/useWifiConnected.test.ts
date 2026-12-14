import { Platform } from "react-native"
import { NetworkStateType, useNetworkState } from "expo-network"
import { renderHook } from "@testing-library/react-native"

import { useWifiConnected } from "./useWifiConnected"

const mockUseNetworkState = jest.mocked(useNetworkState)

describe("useWifiConnected", () => {
  const originalOS = Platform.OS

  afterEach(() => {
    Platform.OS = originalOS
    mockUseNetworkState.mockReset()
  })

  it("returns true on Wi-Fi and Ethernet", () => {
    mockUseNetworkState.mockReturnValue({ isConnected: true, type: NetworkStateType.WIFI })
    expect(renderHook(() => useWifiConnected()).result.current).toBe(true)

    mockUseNetworkState.mockReturnValue({ isConnected: true, type: NetworkStateType.ETHERNET })
    expect(renderHook(() => useWifiConnected()).result.current).toBe(true)
  })

  it("returns false on cellular or when offline", () => {
    mockUseNetworkState.mockReturnValue({ isConnected: true, type: NetworkStateType.CELLULAR })
    expect(renderHook(() => useWifiConnected()).result.current).toBe(false)

    mockUseNetworkState.mockReturnValue({ isConnected: false, type: NetworkStateType.WIFI })
    expect(renderHook(() => useWifiConnected()).result.current).toBe(false)
  })

  it("returns undefined when unknown or on web", () => {
    mockUseNetworkState.mockReturnValue({ isConnected: undefined, type: NetworkStateType.UNKNOWN })
    expect(renderHook(() => useWifiConnected()).result.current).toBeUndefined()

    Platform.OS = "web"
    mockUseNetworkState.mockReturnValue({ isConnected: true, type: NetworkStateType.WIFI })
    expect(renderHook(() => useWifiConnected()).result.current).toBeUndefined()
  })
})
