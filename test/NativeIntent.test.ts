import { redirectSystemPath } from "../src/app/+native-intent"
import { getDevNetworkStatus, resetDevNetwork } from "../src/devtools/devNetwork"

describe("connected invite native intent", () => {
  beforeEach(() => {
    process.env.EXPO_PUBLIC_INVITE_ORIGIN = "https://count.example"
  })
  it("routes only high-entropy invite paths", () => {
    const token = "a".repeat(43)
    expect(redirectSystemPath({ path: `https://count.example/join/${token}`, initial: true })).toBe(
      `/join/${token}`,
    )
    expect(redirectSystemPath({ path: `count://join/${token}`, initial: true })).toBe(
      `/join/${token}`,
    )
    expect(redirectSystemPath({ path: "count://join/AB12CD", initial: true })).toBe(
      "/connected/join?code=AB12CD",
    )
    expect(redirectSystemPath({ path: "count://join/AB12CD?nearby", initial: true })).toBe(
      "/connected/join?code=AB12CD&nearby=1",
    )
    expect(redirectSystemPath({ path: "scryve://event/AB12CD", initial: true })).toBe(
      "/events/join?code=AB12CD",
    )
    expect(redirectSystemPath({ path: "scryve://event/AB12CD?nearby", initial: true })).toBe(
      "/events/nearby?code=AB12CD",
    )
    expect(redirectSystemPath({ path: "scryve://event/AB12CD?seat=1", initial: true })).toBe("/")
    expect(redirectSystemPath({ path: "https://evil.example/join/short", initial: true })).toBe("/")
    expect(redirectSystemPath({ path: `https://evil.example/join/${token}`, initial: true })).toBe(
      "/",
    )
    expect(
      redirectSystemPath({ path: `https://count.example/join/${token}?leak=1`, initial: true }),
    ).toBe("/")
  })
  it("opens shared deck links only from the trusted origin", () => {
    const token = "d".repeat(43)
    expect(redirectSystemPath({ path: `https://count.example/deck/${token}`, initial: true })).toBe(
      `/deck/${token}`,
    )
    expect(redirectSystemPath({ path: `https://evil.example/deck/${token}`, initial: true })).toBe(
      "/",
    )
    expect(redirectSystemPath({ path: "https://count.example/deck/short", initial: true })).toBe(
      "/",
    )
  })
  it("opens Watch links only from the trusted origin", () => {
    expect(
      redirectSystemPath({ path: "https://count.example/watch/k7qxm2pd", initial: true }),
    ).toBe("/watch/K7QXM2PD")
    expect(redirectSystemPath({ path: "https://evil.example/watch/K7QXM2PD", initial: true })).toBe(
      "/",
    )
    expect(
      redirectSystemPath({ path: "https://count.example/watch/K7QXM2PD?x=1", initial: true }),
    ).toBe("/")
  })
  it("fails closed for malformed initial URLs", () =>
    expect(redirectSystemPath({ path: "%%%", initial: true })).toBe("/"))

  it.each([
    `//evil.example/join/${"a".repeat(43)}`,
    "../settings",
    "/../settings",
    "/connected\\join",
    "/connected/%2Fjoin",
    "/connected/%5cjoin",
    "/connected/%2e%2e/join",
    "/settings?redirect=https://evil.example",
    "/settings#fragment",
    "/settings\u0000evil",
    "%%%",
    "https://evil.example/settings",
  ])("fails closed for untrusted warm intent %s", (path) => {
    expect(redirectSystemPath({ path, initial: false })).toBe("/")
  })

  it.each(["/", "/settings", "/history", "/connected/game/game-public"])(
    "preserves safe absolute internal warm route %s",
    (path) => expect(redirectSystemPath({ path, initial: false })).toBe(path),
  )

  it.each([
    ["scryve-dev://dev/seed/game?format=commander&cmd=2%3E3:9", true],
    ["count-dev://dev/seed/game?players=6", false],
    ["scryve-dev:///dev/seed/game?players=6", true],
    ["/dev/seed/game?players=6", false],
  ])("keeps dev seed link %s with its query", (path, initial) => {
    expect(redirectSystemPath({ path, initial })).toBe(
      `/dev/seed/game${path.slice(path.indexOf("?"))}`,
    )
  })

  it.each(["scryve-dev://dev/auth?ticket=abc.def_1", "/dev/auth?ticket=abc"])(
    "keeps dev sign-in link %s with its ticket",
    (path) =>
      expect(redirectSystemPath({ path, initial: true })).toBe(
        `/dev/auth${path.slice(path.indexOf("?"))}`,
      ),
  )

  it.each([
    "scryve-dev://dev/settings?x=1",
    "scryve-dev://dev/auth/extra?ticket=abc",
    "scryve-dev://dev/seed/game/extra?x=1",
    "//dev/seed/game?players=6",
    "/settings/../dev/seed/game?players=6",
    "https://evil.example/dev/seed/game?players=6",
    "evil://dev/seed/game?players=6",
    "/dev/seed/game?players=6#x",
    "/dev/seed/game?players=6\tx",
  ])("drops non-seed dev link %s", (path) =>
    expect(redirectSystemPath({ path, initial: true })).toBe("/"),
  )

  it("applies dev/net links in place on warm intents without navigating, or follows safe to=", () => {
    resetDevNetwork()
    try {
      expect(redirectSystemPath({ path: "scryve-dev://dev/net?hold=events", initial: false })).toBe(
        null,
      )
      expect(getDevNetworkStatus().config).toMatchObject({ hold: true, holdMatch: "events" })

      expect(
        redirectSystemPath({ path: "scryve-dev://dev/net?delay=900&to=/events", initial: false }),
      ).toBe("/events")
      expect(getDevNetworkStatus().config).toMatchObject({ delayMs: 900 })

      expect(redirectSystemPath({ path: "scryve-dev://dev/net?reset=1", initial: true })).toBe("/")
      expect(getDevNetworkStatus().config).toMatchObject({ delayMs: 0, hold: false })
    } finally {
      resetDevNetwork()
    }
  })

  it("drops dev links outside development builds", () => {
    const development = __DEV__
    resetDevNetwork()
    Reflect.set(globalThis, "__DEV__", false)
    try {
      expect(redirectSystemPath({ path: "scryve-dev://dev/seed/game", initial: false })).toBe("/")
      expect(redirectSystemPath({ path: "scryve-dev://dev/auth?ticket=abc", initial: true })).toBe(
        "/",
      )
      expect(redirectSystemPath({ path: "scryve-dev://dev/net?offline=1", initial: false })).toBe(
        "/",
      )
      expect(getDevNetworkStatus().config.offline).toBe(false)
    } finally {
      Reflect.set(globalThis, "__DEV__", development)
      resetDevNetwork()
    }
  })

  it.each([
    ["scryve-dev://events/nearby", "/events/nearby"],
    ["count-dev:///events/nearby", "/events/nearby"],
    ["scryve-preview://events/nearby", "/events/nearby"],
    ["/events/nearby", "/events/nearby"],
    ["scryve-dev://lan?name=Ada", "/lan?name=Ada"],
  ])("routes nearby test link %s", (path, route) =>
    expect(redirectSystemPath({ path, initial: true })).toBe(route),
  )

  it.each([
    "scryve://events/nearby",
    // why: the new-event form replaces an unsaved event without the list's confirmation.
    "scryve-dev://events/nearby/new",
    "scryve-dev://events/nearby/ABC234",
    "scryve-dev://events/nearby?x=1",
    "evil://events/nearby",
  ])("drops other nearby link %s", (path) =>
    expect(redirectSystemPath({ path, initial: true })).toBe("/"),
  )

  it("drops nearby test links outside dev and preview builds", () => {
    const development = __DEV__
    Reflect.set(globalThis, "__DEV__", false)
    try {
      expect(redirectSystemPath({ path: "scryve-dev://events/nearby", initial: true })).toBe("/")
    } finally {
      Reflect.set(globalThis, "__DEV__", development)
    }
  })

  it.each([
    "scryve-preview://preview/pr-123",
    "count-preview://preview/pr-123",
    "scryve-preview://expo-development-client/?url=https://u.expo.dev/1e4ab9fb-230c-421d-a659-a4aaa4355d82?channel-name=pr-123",
    "/preview/pr-123",
  ])("routes PR preview link %s", (path) => {
    expect(redirectSystemPath({ path, initial: true })).toBe("/preview/pr-123")
  })

  it.each([
    "scryve-preview://preview/production",
    "scryve-preview://preview/pr-123?x=1",
    "scryve-preview://preview/pr-",
    "scryve://preview/pr-123",
    "scryve-preview://expo-development-client/?url=https://evil.example/x?channel-name=pr-123",
    "scryve-preview://expo-development-client/?url=https://u.expo.dev/1e4ab9fb-230c-421d-a659-a4aaa4355d82?channel-name=beta",
  ])("drops other preview link %s", (path) =>
    expect(redirectSystemPath({ path, initial: true })).toBe("/"),
  )
})
