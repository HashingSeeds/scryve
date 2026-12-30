import { useNetworkState } from "expo-network"
import { act, fireEvent, render } from "@testing-library/react-native"

import type { GameFilesDownload } from "@/features/downloads/gameFiles"
import { ThemeProvider } from "@/theme/context"

import { ScanModelDownload } from "./ScanModelDownload"

let mockInstalled: { games: Record<string, object> } | undefined
let mockDownload: GameFilesDownload
const mockDownloadOnce = jest.fn()
const mockSync = jest.fn()
const mockMeasure = jest.fn()
jest.mock("./scanModel", () => ({
  scanModelFiles: {
    useInstalled: () => mockInstalled,
    useDownload: () => mockDownload,
    downloadOnce: () => mockDownloadOnce(),
    sync: () => mockSync(),
    measureWaiting: (game: string) => mockMeasure(game),
  },
}))

const at = (step: "paused" | "downloading" | "failed", done = 0): GameFilesDownload => ({
  step,
  games: ["mtg"],
  done,
  total: 38_800_000,
})
const strip = (game = "mtg") => (
  <ThemeProvider initialContext="dark">
    <ScanModelDownload game={game} />
  </ThemeProvider>
)

beforeEach(() => {
  jest.useFakeTimers()
  jest.clearAllMocks()
  mockInstalled = undefined
  mockDownload = { step: "idle" }
})

it("shows the percent, then ready for a moment, then nothing", () => {
  mockDownload = at("downloading", 16_400_000)
  const view = render(strip())
  expect(view.getByText("Better matching: 42%")).toBeTruthy()

  mockInstalled = { games: { mtg: {} } }
  view.rerender(strip())
  mockDownload = { step: "idle" }
  view.rerender(strip())
  expect(view.getByText("Better matching ready")).toBeTruthy()
  act(() => jest.advanceTimersByTime(2_000))
  expect(view.queryByTestId("scan-model-ready")).toBeNull()
})

it("offers mobile data with the size when it waits for Wi-Fi", () => {
  jest.mocked(useNetworkState).mockReturnValue({ isConnected: false })
  const view = render(strip())
  expect(mockMeasure).not.toHaveBeenCalled()
  jest.mocked(useNetworkState).mockReturnValue({ isConnected: true })
  view.rerender(strip())
  expect(mockMeasure).toHaveBeenCalledWith("mtg")
  mockDownload = at("paused")
  view.rerender(strip())
  expect(view.getByText("Use mobile data (39 MB)")).toBeTruthy()
  fireEvent.press(view.getByTestId("scan-model-use-mobile-data"))
  expect(mockDownloadOnce).toHaveBeenCalledTimes(1)
})

it("looks up the size for a game opened while another one waits", () => {
  mockDownload = at("paused")
  render(strip("pokemon"))
  expect(mockMeasure).toHaveBeenCalledWith("pokemon")
})

it("retries a download that stopped", () => {
  mockDownload = at("failed", 5)
  fireEvent.press(render(strip()).getByTestId("scan-model-retry"))
  expect(mockSync).toHaveBeenCalledTimes(1)
})

it("stays away for a game that has its files or never gets any", () => {
  mockDownload = at("downloading")
  expect(render(strip("lorcana")).queryByTestId("scan-model-progress")).toBeNull()
  mockInstalled = { games: { mtg: {} } }
  const view = render(strip())
  expect(view.queryByTestId("scan-model-progress")).toBeNull()
  expect(view.queryByTestId("scan-model-ready")).toBeNull()
})
