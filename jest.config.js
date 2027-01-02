const { spawnSync } = require("node:child_process")
const os = require("node:os")

const modulePathIgnorePatterns = ["<rootDir>/\\.delta/", "<rootDir>/\\.agents-work/"]

const nodeTestDirectories = ["<rootDir>/convex/", "<rootDir>/src/features/sync/"]

// why: test:ygo-worker runs the worker tests by path; the full suite skips them so CI runs them once.
const workerTestsRequested = process.argv.some((arg) => arg.includes("workers/ygo-image-mirror"))

// why: several worktrees test at once on one Linux machine. Where the heavy-job command exists, it waits for this run's turn and caps its memory; elsewhere the spawn fails and nothing changes.
if (!process.argv.some((arg) => arg.startsWith("--watch"))) {
  spawnSync("heavy-job", ["--pid", String(process.pid)], { stdio: ["ignore", "ignore", "inherit"] })
}

// why: Jest's default of one worker per core (~700 MB each) OOM-killed agents on a 16 GB machine.
const workerMemoryBytes = 1.5 * 2 ** 30
// why: under a memory cap, availableMemory() counts only the cap and not what the machine has left.
const availableMemory = Math.min(process.availableMemory(), os.freemem())
const maxWorkers = Math.max(
  1,
  Math.min(os.availableParallelism() - 1, Math.floor(availableMemory / workerMemoryBytes)),
)

/**
 * Tests under test/config/ assert repo invariants by reading JSON and shelling out
 * to the Expo CLI. They run without the jest-expo preset, so they must not import
 * app code: no React Native transform, environment, or global mocks are available.
 *
 * @type {import('@jest/types').Config.InitialOptions}
 */
module.exports = {
  maxWorkers,
  projects: [
    {
      displayName: "app",
      preset: "jest-expo",
      cacheDirectory: "<rootDir>/.jest-cache",
      modulePathIgnorePatterns,
      setupFiles: ["<rootDir>/test/jestSetup.ts"],
      // why: Reanimated 4.6+ splits files into .native/.web variants and only the web ones run under Jest.
      resolver: "react-native-reanimated/jest/resolver",
      // why: the preset stubs pictures and fonts, but not model files.
      transform: {
        "^.+\\.tflite$": require.resolve("@react-native/jest-preset/jest/assetFileTransformer.js"),
      },
      // why: scripts/*.test.cjs run under node --test (test:scripts); Jest 30 matches .cjs by default.
      testPathIgnorePatterns: [
        "/node_modules/",
        "<rootDir>/test/config/",
        "<rootDir>/scripts/",
        ...(workerTestsRequested ? [] : ["<rootDir>/workers/"]),
        ...nodeTestDirectories,
      ],
      transformIgnorePatterns: [
        "/node_modules/(?!(.pnpm|react-native|@react-native|@react-native-community|expo|@expo|@expo-google-fonts|react-navigation|@react-navigation|@sentry|native-base|@convex-dev|convex-test|react-native-purchases|react-native-purchases-ui|@revenuecat|nitro-core))",
        "/node_modules/react-native-reanimated/plugin/",
      ],
    },
    {
      displayName: "node",
      cacheDirectory: "<rootDir>/.jest-cache",
      testEnvironment: "node",
      testMatch: nodeTestDirectories.map((directory) => `${directory}**/*.test.ts`),
      modulePathIgnorePatterns,
      transform: {
        "^.+\\.[jt]sx?$": "babel-jest",
      },
      transformIgnorePatterns: [
        "/node_modules/(?!(\\.pnpm/(convex-test|@convex-dev)[^/]*/node_modules/)?(convex-test|@convex-dev)/)",
      ],
    },
    {
      displayName: "config",
      cacheDirectory: "<rootDir>/.jest-cache",
      testEnvironment: "node",
      testMatch: ["<rootDir>/test/config/**/*.test.ts"],
      modulePathIgnorePatterns,
      transform: {
        "^.+\\.[jt]sx?$": "babel-jest",
      },
    },
  ],
}
