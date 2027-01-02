import { useNetworkState } from "expo-network"
import { act, fireEvent, render } from "@testing-library/react-native"

import { ThemeProvider } from "@/theme/context"

import { createGameFiles, type GameFiles, type GameFilesDownload } from "./gameFiles"
import { GameFilesProgress } from "./GameFilesProgress"
import { GAME_FILE_FOLDERS, type GameFilesManifest } from "../../../convex/lib/gameFiles"

let mockInstalled: GameFilesManifest | undefined
let mockDownload: GameFilesDownload
const mockDownloadOnce = jest.fn()
const mockMeasure = jest.fn()
const file = { id: "0".repeat(32), bytes: 1 }
const installed = { model: file, games: { mtg: file } }
const files: GameFiles = {
  ...createGameFiles({ key: "test", published: GAME_FILE_FOLDERS.scanModel, folder: undefined }),
  useInstalled: () => mockInstalled,
  useDownload: () => mockDownload,
  downloadOnce: mockDownloadOnce,
  measureWaiting: mockMeasure,
}

const at = (step: "paused" | "downloading" | "failed", done = 0): GameFilesDownload => ({
  step,
  games: ["mtg"],
  done,
  total: 38_800_000,
})
const strip = (game = "mtg") => (
  <ThemeProvider initialContext="dark">
    <GameFilesProgress
      files={files}
      game={game}
      copy={{
        downloading: "play:rules.smarter.downloading",
        needsWifi: "play:rules.smarter.needsWifi",
        ready: "play:rules.smarter.ready",
      }}
      colors={{ text: "white", dim: "gray", track: "gray" }}
      style={{}}
    />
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
  expect(view.getByText("Better search: 42%")).toBeTruthy()

  mockInstalled = installed
  view.rerender(strip())
  mockDownload = { step: "idle" }
  view.rerender(strip())
  expect(view.getByText("Better search ready")).toBeTruthy()
  act(() => jest.advanceTimersByTime(2_000))
  expect(view.queryByTestId("game-files-ready")).toBeNull()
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
  fireEvent.press(view.getByTestId("game-files-use-mobile-data"))
  expect(mockDownloadOnce).toHaveBeenCalledTimes(1)
})

it("looks up the size for a game opened while another one waits", () => {
  mockDownload = at("paused")
  render(strip("pokemon"))
  expect(mockMeasure).toHaveBeenCalledWith("pokemon")
})

it("retries a download that stopped", () => {
  mockDownload = at("failed", 5)
  fireEvent.press(render(strip()).getByTestId("game-files-retry"))
  expect(mockDownloadOnce).toHaveBeenCalledTimes(1)
})

it("stays away for a game that has its files or never gets any", () => {
  mockDownload = at("downloading")
  expect(render(strip("lorcana")).queryByTestId("game-files-progress")).toBeNull()
  mockInstalled = installed
  const view = render(strip())
  expect(view.queryByTestId("game-files-progress")).toBeNull()
  expect(view.queryByTestId("game-files-ready")).toBeNull()
})
