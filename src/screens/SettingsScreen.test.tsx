import type { ComponentProps } from "react"
import { Platform } from "react-native"
import * as Clipboard from "expo-clipboard"
import * as Updates from "expo-updates"
import { fireEvent, render, waitFor } from "@testing-library/react-native"

import { LOCAL_KEYS, LocalGameRepository } from "@/features/game/localPersistence"
import { settingsItems } from "@/features/settings/settingsItems"
import { ThemeProvider } from "@/theme/context"
import { analyticsId } from "@/utils/analytics"

import { AboutScreen } from "./AboutScreen"
import { SettingsScreen } from "./SettingsScreen"
import { NO_SYSTEM_SETTINGS } from "../../test/fixtures/localSettings"

const mockApp = {
  nativeApplicationVersion: "1.2.3" as string | null,
  nativeBuildVersion: "42" as string | null,
}
const mockUpdates = {
  isEnabled: true,
  isEmbeddedLaunch: false,
  runtimeVersion: "abcdef1234567890abcdef1234567890" as string | null,
  updateId: "12345678-abcd-4321-abcd-123456789012" as string | null,
  channel: "preview" as string | null,
}
jest.mock("expo-application", () => ({
  __esModule: true,
  get nativeApplicationVersion() {
    return mockApp.nativeApplicationVersion
  },
  get nativeBuildVersion() {
    return mockApp.nativeBuildVersion
  },
}))
const mockUpdatesHook: {
  isDownloading: boolean
  downloadProgress?: number
  isUpdatePending: boolean
  downloadedUpdate?: { updateId: string; manifest: unknown }
} = { isDownloading: false, isUpdatePending: false }
jest.mock("expo-updates", () => ({
  __esModule: true,
  useUpdates: () => mockUpdatesHook,
  reloadAsync: jest.fn(() => Promise.resolve()),
  setUpdateRequestHeadersOverride: jest.fn(),
  checkForUpdateAsync: jest.fn(() => Promise.resolve({ isAvailable: false })),
  get isEnabled() {
    return mockUpdates.isEnabled
  },
  get isEmbeddedLaunch() {
    return mockUpdates.isEmbeddedLaunch
  },
  get runtimeVersion() {
    return mockUpdates.runtimeVersion
  },
  get updateId() {
    return mockUpdates.updateId
  },
  get channel() {
    return mockUpdates.channel
  },
}))
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }))
jest.mock("@/utils/analytics", () => ({
  ...jest.requireActual<typeof import("@/utils/analytics")>("@/utils/analytics"),
  analyticsId: jest.fn(() => null),
}))

const renderAbout = (props: Partial<ComponentProps<typeof AboutScreen>> = {}) =>
  render(
    <ThemeProvider initialContext="dark">
      <AboutScreen
        onBack={jest.fn()}
        onOpenPrivacy={jest.fn()}
        onOpenTerms={jest.fn()}
        {...props}
      />
    </ThemeProvider>,
  )

describe("SettingsScreen", () => {
  beforeEach(() => {
    mockApp.nativeApplicationVersion = "1.2.3"
    mockApp.nativeBuildVersion = "42"
    Object.assign(mockUpdates, {
      isEnabled: true,
      isEmbeddedLaunch: false,
      runtimeVersion: "abcdef1234567890abcdef1234567890",
      updateId: "12345678-abcd-4321-abcd-123456789012",
      channel: "preview",
    })
    Object.assign(mockUpdatesHook, {
      isDownloading: false,
      downloadProgress: undefined,
      isUpdatePending: false,
      downloadedUpdate: undefined,
    })
    jest.mocked(Clipboard.setStringAsync).mockReset().mockResolvedValue(true)
    jest.mocked(analyticsId).mockReset().mockReturnValue(null)
  })

  it("marks every setting the board search lists, so Settings can open at it", () => {
    const options = {
      appIcon: true,
      blockedPlayers: true,
      notifications: { feedbackReplies: true, renewalReminders: false },
    }
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={jest.fn()}
          onOpenAbout={jest.fn()}
          onOpenAppIcon={jest.fn()}
          onOpenBlockedPlayers={jest.fn()}
          notifications={{ ...options.notifications, onChange: jest.fn() }}
        />
      </ThemeProvider>,
    )
    const items = settingsItems(NO_SYSTEM_SETTINGS, options)
    expect(items).toHaveLength(15)
    for (const { id, title } of items)
      expect(view.getByTestId(`settings-item-${id}`)).toHaveTextContent(
        new RegExp(id === "players" ? "players" : id === "startingLife" ? "life" : title, "i"),
      )
  })

  it("shows installed metadata on About", () => {
    const id = "analytics_" + "a".repeat(32)
    jest.mocked(analyticsId).mockReturnValue(id)
    const view = renderAbout()
    expect(view.getByText("Version: 1.2.3")).toBeTruthy()
    expect(view.getByText("Build: 42")).toBeTruthy()
    expect(view.getByText("Runtime: abcdef123456…")).toBeTruthy()
    expect(view.getByText("Update: 12345678-abc…")).toBeTruthy()
    expect(view.getByText(`Analytics ID: ${id}`)).toBeTruthy()
  })

  it("summarizes the version and copies full identifiers from Settings", async () => {
    const id = "analytics_" + "a".repeat(32)
    jest.mocked(analyticsId).mockReturnValue(id)
    const onOpenAbout = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={jest.fn()}
          onOpenAbout={onOpenAbout}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByLabelText("Version, 1.2.3 (42)"))
    expect(onOpenAbout).toHaveBeenCalledTimes(1)
    fireEvent.press(view.getByText("Copy debug info"))
    await waitFor(() => expect(view.getByText("Copied")).toBeTruthy())
    expect(view.queryByText("Copy debug info")).toBeNull()
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
      [
        "Scryve",
        "Version: 1.2.3",
        "Build: 42",
        `Runtime: ${mockUpdates.runtimeVersion}`,
        `Update: ${mockUpdates.updateId}`,
        "Channel: preview",
        `Platform: ${Platform.OS}`,
        `Analytics ID: ${id}`,
      ].join("\n"),
    )
  })

  it("shows download progress, then release notes and restart for a waiting update", async () => {
    Object.assign(mockUpdatesHook, { isDownloading: true, downloadProgress: 0.42 })
    const renderSettings = () => (
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={jest.fn()}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>
    )
    const view = render(renderSettings())
    expect(view.getByText("Downloading update 42%")).toBeTruthy()

    Object.assign(mockUpdatesHook, {
      isDownloading: false,
      isUpdatePending: true,
      downloadedUpdate: {
        updateId: "next-update",
        manifest: { extra: { expoClient: { extra: { releaseNotes: ["Faster sync"] } } } },
      },
    })
    view.rerender(renderSettings())
    expect(view.getByText("Update ready")).toBeTruthy()
    const screen = JSON.stringify(view.toJSON())
    expect(screen.indexOf("Update ready")).toBeLessThan(screen.indexOf("Local game defaults"))
    fireEvent.press(view.getByLabelText("What's in this update"))
    expect(view.getByText("\u2022 Faster sync")).toBeTruthy()
    fireEvent.press(view.getByTestId("update-restart-button"))
    await waitFor(() => expect(Updates.reloadAsync).toHaveBeenCalled())
  })

  it("distinguishes bundled launches from development and missing metadata", () => {
    mockUpdates.isEmbeddedLaunch = true
    mockApp.nativeBuildVersion = null
    mockApp.nativeApplicationVersion = null
    mockUpdates.runtimeVersion = null
    mockUpdates.channel = null
    const view = renderAbout()
    expect(view.getByText("Update: Bundled")).toBeTruthy()
    expect(view.getByText("Version: Unavailable")).toBeTruthy()
    expect(view.getByText("Build: Unavailable")).toBeTruthy()
    expect(view.getByText("Runtime: Unavailable")).toBeTruthy()
    mockUpdates.isEnabled = false
    view.unmount()
    expect(renderAbout().getByText("Update: Development")).toBeTruthy()
  })

  it("reports bundled code when updates are disabled in a native release", async () => {
    const development = __DEV__
    Reflect.set(globalThis, "__DEV__", false)
    mockUpdates.isEnabled = false
    mockUpdates.isEmbeddedLaunch = false
    mockUpdates.updateId = null
    try {
      renderAbout().getByText("Update: Bundled")
      const view = render(
        <ThemeProvider initialContext="dark">
          <SettingsScreen
            initialSettings={NO_SYSTEM_SETTINGS}
            onBack={jest.fn()}
            onSettingsChange={jest.fn()}
            onOpenAbout={jest.fn()}
          />
        </ThemeProvider>,
      )
      fireEvent.press(view.getByText("Copy debug info"))
      await waitFor(() => expect(view.getByText("Copied")).toBeTruthy())
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
        expect.stringContaining("Update: Bundled\n"),
      )
    } finally {
      Reflect.set(globalThis, "__DEV__", development)
    }
  })

  it.each(["denied", "rejected"])("allows retry when clipboard access is %s", async (failure) => {
    if (failure === "denied") jest.mocked(Clipboard.setStringAsync).mockResolvedValueOnce(false)
    else
      jest
        .mocked(Clipboard.setStringAsync)
        .mockRejectedValueOnce(new Error("Clipboard unavailable"))
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={jest.fn()}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByText("Copy debug info"))
    await waitFor(() => expect(view.getByText("Could not copy. Try again.")).toBeTruthy())
    fireEvent.press(view.getByText("Copy debug info"))
    await waitFor(() => expect(view.getByText("Copied")).toBeTruthy())
  })

  it("marks native-only metadata as not applicable on web", () => {
    const platform = jest.replaceProperty(Platform, "OS", "web")
    mockApp.nativeApplicationVersion = null
    mockApp.nativeBuildVersion = null
    Object.assign(mockUpdates, { isEnabled: true, runtimeVersion: "", channel: "" })
    try {
      const view = renderAbout()
      expect(view.getByText("Build: Not applicable")).toBeTruthy()
      expect(view.getByText("Runtime: Not applicable")).toBeTruthy()
      expect(view.getByText("Channel: Not applicable")).toBeTruthy()
      expect(view.getByText("Update: Not applicable")).toBeTruthy()
    } finally {
      platform.restore()
    }
  })

  describe("beta updates", () => {
    const development = __DEV__
    const renderSettings = () => renderAbout()
    const tapVersion = (view: ReturnType<typeof renderSettings>, times: number) => {
      for (let tap = 0; tap < times; tap++) fireEvent.press(view.getByText("Version: 1.2.3"))
    }

    beforeEach(() => {
      Reflect.set(globalThis, "__DEV__", false)
      jest.mocked(Updates.setUpdateRequestHeadersOverride).mockClear()
    })
    afterEach(() => Reflect.set(globalThis, "__DEV__", development))

    it("unlocks from the version row and shows the pending channel in debug info", () => {
      mockUpdates.channel = "production"
      const view = renderSettings()
      tapVersion(view, 4)
      expect(view.queryByTestId("beta-updates-switch")).toBeNull()
      tapVersion(view, 1)

      fireEvent(view.getByTestId("beta-updates-switch"), "valueChange", true)
      expect(Updates.setUpdateRequestHeadersOverride).toHaveBeenLastCalledWith({
        "expo-channel-name": "beta",
      })
      expect(view.getByText("Channel: production (beta after restart)")).toBeTruthy()

      fireEvent(view.getByTestId("beta-updates-switch"), "valueChange", false)
      expect(Updates.setUpdateRequestHeadersOverride).toHaveBeenLastCalledWith(null)
      expect(view.getByText("Channel: production")).toBeTruthy()
    })

    it("stays on production when the build rejects the channel override", () => {
      mockUpdates.channel = "production"
      jest.mocked(Updates.setUpdateRequestHeadersOverride).mockImplementationOnce(() => {
        throw new Error("Invalid update requestHeaders override")
      })
      const view = renderSettings()
      tapVersion(view, 5)
      fireEvent(view.getByTestId("beta-updates-switch"), "valueChange", true)
      expect(view.getByTestId("beta-updates-switch")).not.toBeChecked()
      expect(view.getByText("Channel: production")).toBeTruthy()
    })

    it("stays visible on the beta channel so players can switch back", () => {
      mockUpdates.channel = "beta"
      const view = renderSettings()
      expect(view.getByText("Channel: beta")).toBeTruthy()
      expect(view.getByTestId("beta-updates-switch")).toBeChecked()
    })

    it("is never offered on preview builds", () => {
      const view = renderSettings()
      tapVersion(view, 5)
      expect(view.queryByTestId("beta-updates-switch")).toBeNull()
    })

    it("offers Back to preview only while a preview build runs a PR channel", async () => {
      expect(renderSettings().queryByTestId("back-to-preview-button")).toBeNull()
      mockUpdates.channel = "pr-12"
      const view = renderSettings()
      expect(view.getByText("Channel: pr-12")).toBeTruthy()
      fireEvent.press(view.getByTestId("back-to-preview-button"))
      expect(Updates.setUpdateRequestHeadersOverride).toHaveBeenLastCalledWith(null)
      await waitFor(() => expect(Updates.reloadAsync).toHaveBeenCalled())
    })

    it("keeps the PR channel and says so when going back to preview fails", async () => {
      mockUpdates.channel = "pr-12"
      jest.mocked(Updates.checkForUpdateAsync).mockRejectedValueOnce(new Error("offline"))
      const view = renderSettings()
      fireEvent.press(view.getByTestId("back-to-preview-button"))
      expect(await view.findByText("Could not go back to preview. Try again.")).toBeTruthy()
      expect(Updates.setUpdateRequestHeadersOverride).toHaveBeenLastCalledWith({
        "expo-channel-name": "pr-12",
      })
    })
  })

  it("changes local defaults, haptics, and theme", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )
    fireEvent.press(view.getByTestId("default-player-count-increment"))
    fireEvent.press(view.getByTestId("default-starting-life-increment"))
    fireEvent.press(view.getByTestId("haptics-switch"))
    fireEvent.press(view.getByText("Dark"))
    fireEvent.press(view.getByTestId("launch-destination-decks"))
    fireEvent.press(view.getByTestId("sync-stats-switch"))
    expect(onSettingsChange).toHaveBeenCalledTimes(6)
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        defaultPlayerCount: 3,
        defaultStartingLife: 21,
        hapticsEnabled: false,
        themePreference: "dark",
        launchDestination: "decks",
        syncStats: true,
      }),
    )
  })

  it("shows Play and My cards for launch destination while keeping the persisted decks value", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="light">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByTestId("launch-destination-play")).toHaveTextContent("Play")
    expect(view.getByTestId("launch-destination-decks")).toHaveTextContent("My cards")

    fireEvent.press(view.getByTestId("launch-destination-decks"))
    expect(onSettingsChange).toHaveBeenCalledWith(
      expect.objectContaining({ launchDestination: "decks" }),
    )

    const options = { appIcon: false, blockedPlayers: false }
    expect(
      settingsItems(NO_SYSTEM_SETTINGS, options).find((item) => item.id === "openTo")?.value,
    ).toBe("Play")
    expect(
      settingsItems({ ...NO_SYSTEM_SETTINGS, launchDestination: "decks" }, options).find(
        (item) => item.id === "openTo",
      )?.value,
    ).toBe("My cards")
  })

  it("hides the haptics switch on web, which has no haptics", () => {
    const platform = jest.replaceProperty(Platform, "OS", "web")
    try {
      const view = render(
        <ThemeProvider initialContext="dark">
          <SettingsScreen
            initialSettings={NO_SYSTEM_SETTINGS}
            onBack={jest.fn()}
            onSettingsChange={jest.fn()}
            onOpenAbout={jest.fn()}
          />
        </ThemeProvider>,
      )
      expect(view.queryByTestId("haptics-switch")).toBeNull()
    } finally {
      platform.restore()
    }
  })

  it("steps player count and starting life within their bounds", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={{ ...NO_SYSTEM_SETTINGS, defaultPlayerCount: 2 }}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("default-player-count-decrement"))
    expect(onSettingsChange).not.toHaveBeenCalled()

    fireEvent(view.getByTestId("default-starting-life-increment"), "longPress")
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultStartingLife: 30 }),
    )
  })

  it("switches the default game between no system and Commander", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByLabelText("Game, No system")).toBeTruthy()

    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        defaultSystem: "mtg",
        defaultFormat: "commander",
        defaultStartingLife: 40,
      }),
    )
    expect(view.getByLabelText("Game, Commander · Magic")).toBeTruthy()

    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-none"))
    const last = onSettingsChange.mock.calls.at(-1)?.[0]
    expect(last.defaultSystem).toBeUndefined()
    expect(last.defaultFormat).toBeUndefined()
    expect(last.defaultStartingLife).toBe(20)
  })

  it("opens a stored format's game in the picker", () => {
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={{ ...NO_SYSTEM_SETTINGS, defaultSystem: "mtg" }}
          onBack={jest.fn()}
          onSettingsChange={jest.fn()}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    expect(view.getByLabelText("Game, Magic")).toBeTruthy()
    fireEvent.press(view.getByTestId("default-game"))
    expect(view.getByTestId("game-type-commander")).toBeTruthy()
    expect(view.queryByTestId("game-type-mtg-pioneer")).toBeNull()
    fireEvent.press(view.getByTestId("game-type-more-mtg"))
    fireEvent.press(view.getByTestId("game-type-mtg-pioneer"))
    expect(view.getByLabelText("Game, Pioneer · Magic")).toBeTruthy()
  })

  it("uses the selected system's starting value and counter steps", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={NO_SYSTEM_SETTINGS}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-more-ygo"))
    fireEvent.press(view.getByTestId("game-type-ygo-advanced"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultSystem: "ygo", defaultStartingLife: 8000 }),
    )
    expect(view.getByText("8000")).toBeTruthy()
    expect(view.getByText("Life Points")).toBeTruthy()

    fireEvent.press(view.getByTestId("default-starting-life-increment"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultStartingLife: 9000 }),
    )
  })

  it("updates the life default for a format while preserving custom life", () => {
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={{ ...NO_SYSTEM_SETTINGS, defaultSystem: "mtg" }}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultFormat: "commander", defaultStartingLife: 40 }),
    )

    fireEvent.press(view.getByTestId("default-starting-life-decrement"))
    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-more-mtg"))
    fireEvent.press(view.getByTestId("game-type-mtg-standard"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultFormat: "standard", defaultStartingLife: 39 }),
    )
  })

  it("moves a migrated Brawl default to Commander life and multiplayer Brawl life", () => {
    const stored = new Map<string, string>([
      [
        LOCAL_KEYS.settings,
        JSON.stringify({
          ...NO_SYSTEM_SETTINGS,
          defaultStartingLife: 20,
          defaultSystem: "mtg",
          defaultFormat: "brawl",
        }),
      ],
    ])
    const settings = new LocalGameRepository({
      getString: (key) => stored.get(key),
      set: (key, value) => stored.set(key, value),
      remove: (key) => stored.delete(key),
    }).loadSettings()
    const onSettingsChange = jest.fn()
    const view = render(
      <ThemeProvider initialContext="dark">
        <SettingsScreen
          initialSettings={settings}
          onBack={jest.fn()}
          onSettingsChange={onSettingsChange}
          onOpenAbout={jest.fn()}
        />
      </ThemeProvider>,
    )

    fireEvent.press(view.getByTestId("default-player-count-increment"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultPlayerCount: 3, defaultStartingLife: 30 }),
    )

    fireEvent.press(view.getByTestId("default-game"))
    fireEvent.press(view.getByTestId("game-type-more-mtg"))
    fireEvent.press(view.getByTestId("game-type-commander"))
    expect(onSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ defaultFormat: "commander", defaultStartingLife: 40 }),
    )
  })

  it("exposes every web legal document on About", () => {
    const handlers = {
      onOpenPrivacy: jest.fn(),
      onOpenTerms: jest.fn(),
      onOpenCookiePolicy: jest.fn(),
      onOpenGameContentNotices: jest.fn(),
    }
    const view = renderAbout(handlers)

    fireEvent.press(view.getByText("Privacy Policy"))
    fireEvent.press(view.getByText("Terms of Use"))
    fireEvent.press(view.getByText("Cookie Policy"))
    fireEvent.press(view.getByText("Third-party game content"))

    expect(handlers.onOpenPrivacy).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenTerms).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenCookiePolicy).toHaveBeenCalledTimes(1)
    expect(handlers.onOpenGameContentNotices).toHaveBeenCalledTimes(1)
    expect(view.queryByText("License Agreement")).toBeNull()
  })

  it("exposes the license agreement when a handler is provided", () => {
    const onOpenLicenseAgreement = jest.fn()
    const view = renderAbout({ onOpenLicenseAgreement })

    fireEvent.press(view.getByText("License Agreement"))
    expect(onOpenLicenseAgreement).toHaveBeenCalledTimes(1)
  })
})
