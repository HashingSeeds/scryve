import { prereleaseBuild, runningPrereleaseBuild, setBetaUpdates } from "./appUpdate"

jest.mock("expo-updates", () => ({
  channel: "production",
  isEnabled: true,
  setUpdateRequestHeadersOverride: jest.fn(),
  checkForUpdateAsync: async () => ({ isAvailable: false }),
}))

it("still counts as production after beta is turned on, until the restart", () => {
  setBetaUpdates(true)
  expect(prereleaseBuild()).toBe(true)
  expect(runningPrereleaseBuild()).toBe(false)
})
