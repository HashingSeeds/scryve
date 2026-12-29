import * as Updates from "expo-updates"

import { prereleaseBuild, runningPrereleaseBuild, setBetaUpdates } from "./appUpdate"

jest.mock("expo-updates", () => ({
  channel: "production",
  isEnabled: true,
  isEmbeddedLaunch: false,
  setUpdateRequestHeadersOverride: jest.fn(),
  checkForUpdateAsync: async () => ({ isAvailable: false }),
}))

it("still counts as production after beta is turned on, until the restart", () => {
  setBetaUpdates(true)
  expect(prereleaseBuild()).toBe(true)
  expect(runningPrereleaseBuild()).toBe(false)
})

it.each([
  ["the store's own bundle", true, false],
  ["a downloaded beta update", false, true],
])("on the beta channel, running %s counts as prerelease: %s", (_, isEmbeddedLaunch, expected) => {
  jest.replaceProperty(Updates, "channel", "beta")
  jest.replaceProperty(Updates, "isEmbeddedLaunch", isEmbeddedLaunch)
  expect(runningPrereleaseBuild()).toBe(expected)
})
