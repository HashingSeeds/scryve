import * as Updates from "expo-updates"

import { prereleaseBuild, runningPrereleaseBuild, setBetaUpdates } from "./appUpdate"

jest.mock("expo-updates", () => ({
  channel: "production",
  isEnabled: true,
  isEmbeddedLaunch: false,
  isEmergencyLaunch: false,
  setUpdateRequestHeadersOverride: jest.fn(),
  checkForUpdateAsync: async () => ({ isAvailable: false }),
}))

beforeEach(() => setBetaUpdates(false))
afterEach(() => jest.restoreAllMocks())

it("still counts as production after beta is turned on, until the restart", () => {
  setBetaUpdates(true)
  expect(prereleaseBuild()).toBe(true)
  expect(runningPrereleaseBuild()).toBe(false)
})

it.each([
  ["the store's own bundle", { isEmbeddedLaunch: true }, false],
  ["the store's bundle after a beta crash", { isEmergencyLaunch: true }, false],
  ["a downloaded beta update", {}, true],
])("on the beta channel, checks for %s", (_, launch, expected) => {
  jest.replaceProperty(Updates, "channel", "beta")
  jest.replaceProperty(Updates, "isEmbeddedLaunch", "isEmbeddedLaunch" in launch)
  jest.replaceProperty(Updates, "isEmergencyLaunch", "isEmergencyLaunch" in launch)
  expect(runningPrereleaseBuild()).toBe(expected)
})
