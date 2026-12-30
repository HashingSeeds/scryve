import { type NetworkState, NetworkStateType, useNetworkState } from "expo-network"
import { act, render } from "@testing-library/react-native"

import { DEFAULT_LOCAL_SETTINGS, localGameRepository } from "@/features/game/localPersistence"

import { GameFilesSync } from "./GameFilesSync"

const mockAllow = jest.fn()
const mockSync = jest.fn()
const mockScanAllow = jest.fn()
const mockScanSync = jest.fn()
let mockMobileData = false
jest.mock("@/features/rules/rulesSearchFiles", () => ({
  rulesSearchFiles: { allow: (allowed: boolean) => mockAllow(allowed), sync: () => mockSync() },
}))
jest.mock("@/features/decks/scanModel", () => ({
  scanModelFiles: {
    allow: (allowed: boolean) => mockScanAllow(allowed),
    sync: () => mockScanSync(),
  },
}))
jest.mock("./mobileData", () => ({ useDownloadsOnMobileData: () => mockMobileData }))

const WIFI = { isConnected: true, type: NetworkStateType.WIFI }
const CELLULAR = { isConnected: true, type: NetworkStateType.CELLULAR }
const OFFLINE = { isConnected: false, type: NetworkStateType.NONE }

function allowedOn(state: NetworkState, mobileData: boolean) {
  jest.mocked(useNetworkState).mockReturnValue(state)
  mockMobileData = mobileData
  render(<GameFilesSync />)
  expect(mockScanAllow.mock.lastCall).toEqual(mockAllow.mock.lastCall)
  return mockAllow.mock.lastCall?.[0]
}

it("uses mobile data only when the player allows it", () => {
  expect(allowedOn(WIFI, false)).toBe(true)
  expect(allowedOn(CELLULAR, false)).toBe(false)
  expect(allowedOn(CELLULAR, true)).toBe(true)
  expect(allowedOn(OFFLINE, true)).toBe(false)
})

it("looks for files when the games someone plays change", () => {
  allowedOn(WIFI, false)
  mockSync.mockClear()
  mockScanSync.mockClear()
  act(() => localGameRepository.saveSettings({ ...DEFAULT_LOCAL_SETTINGS, defaultSystem: "fab" }))
  expect(mockSync).toHaveBeenCalledTimes(1)
  expect(mockScanSync).toHaveBeenCalledTimes(1)
})

it("ends a one-time mobile data download when the connection changes", () => {
  jest.mocked(useNetworkState).mockReturnValue(CELLULAR)
  mockMobileData = false
  const view = render(<GameFilesSync />)
  mockScanAllow.mockClear()
  view.rerender(<GameFilesSync />)
  expect(mockScanAllow).not.toHaveBeenCalled()
  jest.mocked(useNetworkState).mockReturnValue(OFFLINE)
  view.rerender(<GameFilesSync />)
  expect(mockScanAllow).toHaveBeenCalledWith(false)
})
