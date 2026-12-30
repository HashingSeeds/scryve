import { DEFAULT_LOCAL_SETTINGS, type LocalSettings } from "@/features/game/localPersistence"

import type { RulesSearchManifest } from "../../../convex/lib/rulesSearchFiles"

const mockFiles = new Map<string, number>()
let mockDownload: (url: string, options: { signal: AbortSignal }) => Promise<number>

jest.mock("../../../modules/rule-encoder", () => ({ ruleEncoder: { folder: "file:///rules" } }))
jest.mock("expo-file-system", () => {
  class File {
    uri: string
    constructor(folder: string, name: string) {
      this.uri = `${folder}/${name}`
    }
    get name() {
      return this.uri.split("/").at(-1)
    }
    get exists() {
      return mockFiles.has(this.uri)
    }
    get size() {
      return mockFiles.get(this.uri) ?? 0
    }
    moveSync(to: File) {
      mockFiles.set(to.uri, this.size)
      mockFiles.delete(this.uri)
    }
    delete() {
      mockFiles.delete(this.uri)
    }
    static createDownloadTask(url: string, to: File, options: { signal: AbortSignal }) {
      return {
        downloadAsync: async () => {
          mockFiles.set(to.uri, await mockDownload(url, options))
          options.signal.throwIfAborted()
        },
      }
    }
  }
  class Directory {
    constructor(readonly uri: string) {}
    list() {
      return [...mockFiles.keys()].map((uri) => new File(this.uri, uri.split("/").at(-1)!))
    }
  }
  return { File, Directory }
})

const id = (letter: string) => letter.repeat(32)
const uri = (letter: string) => `file:///rules/${id(letter)}.bin`
const first: RulesSearchManifest = {
  model: { id: id("a"), bytes: 100 },
  games: { mtg: { id: id("b"), bytes: 10 }, fab: { id: id("c"), bytes: 5 } },
}
const sizes: Record<string, number> = { a: 100, b: 10, c: 5, d: 200, e: 20, f: 15 }
const letterIn = (url: string) => url.at(-5)!

let manifest: RulesSearchManifest
const mockFetch = jest.fn(async () => ({ ok: true, json: async () => manifest }) as Response)
let requested: string[]
let storage: typeof import("@/utils/storage")

function open() {
  jest.resetModules()
  const reopened = require("@/utils/storage") as typeof import("@/utils/storage")
  for (const key of storage?.storage.getAllKeys() ?? [])
    reopened.saveString(key, storage.loadString(key)!)
  storage = reopened
  const app = require("./rulesSearchDownload") as typeof import("./rulesSearchDownload")
  // why: loading React Native again puts its own fetch back.
  global.fetch = mockFetch
  return app
}
function openOnWifi(...games: string[]) {
  const app = open()
  app.allowRulesSearchDownloads(true)
  for (const game of games) app.openedRules(game)
  return app
}
/** why: a new player hasn't said what they play, so only the games a test opens count. */
const saveSettings = (settings: Partial<LocalSettings>) =>
  (
    require("@/features/game/localPersistence") as typeof import("@/features/game/localPersistence")
  ).localGameRepository.saveSettings({ ...DEFAULT_LOCAL_SETTINGS, ...settings })
const settle = () => jest.advanceTimersByTimeAsync(1)

beforeEach(() => {
  jest.useFakeTimers()
  storage?.storage.clearAll()
  mockFiles.clear()
  manifest = first
  requested = []
  mockDownload = async (url) => {
    requested.push(letterIn(url))
    return sizes[letterIn(url)]
  }
  mockFetch.mockClear()
})

it("downloads the model and only the games played, and keeps them after a restart", async () => {
  const app = openOnWifi("mtg")
  await settle()
  const installed = { ...first, games: { mtg: first.games.mtg } }
  expect(requested).toEqual(["a", "b"])
  expect(app.installedRulesSearch()).toEqual(installed)
  expect(app.rulesSearchUris(installed, "mtg")).toEqual({ model: uri("a"), vectors: uri("b") })
  expect(app.rulesSearchUris(installed, "fab")).toBeUndefined()
  expect(open().installedRulesSearch()).toEqual(installed)

  requested = []
  app.openedRules("fab")
  await settle()
  expect(requested).toEqual(["c"])
  expect(app.installedRulesSearch()).toEqual(first)
})

it("waits for a new player to say what they play, then downloads that game", async () => {
  const app = openOnWifi()
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  saveSettings({ defaultSystem: "pokemon", playedSystems: ["pokemon", "fab"] })
  app.syncRulesSearch()
  await settle()
  expect(requested).toEqual(["a", "c"])
})

it("leaves the model alone when no game played has rules files", async () => {
  const app = openOnWifi("pokemon")
  await settle()
  expect(requested).toEqual([])
  app.syncRulesSearch()
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it("downloads only while the connection allows it", async () => {
  const app = open()
  app.openedRules("mtg")
  await settle()
  expect(fetch).not.toHaveBeenCalled()

  const complete = mockDownload
  let finish = (_bytes: number) => {}
  mockDownload = () => new Promise((resolve) => (finish = resolve))
  app.allowRulesSearchDownloads(true)
  await settle()
  app.allowRulesSearchDownloads(false)
  mockDownload = complete
  app.syncRulesSearch()
  finish(100)
  await settle()
  expect(app.installedRulesSearch()).toBeUndefined()
  expect(mockFiles.size).toBe(0)

  app.allowRulesSearchDownloads(true)
  await settle()
  expect(app.installedRulesSearch()).toBeDefined()
})

it("gets a game opened during another download", async () => {
  const app = openOnWifi("mtg")
  app.openedRules("fab")
  await settle()
  expect(requested).toEqual(["a", "b", "c"])
  expect(app.installedRulesSearch()).toEqual(first)
})

it("picks up at the missing file when the app was closed partway", async () => {
  const complete = mockDownload
  mockDownload = (url, options) =>
    letterIn(url) === "a" ? complete(url, options) : new Promise(() => {})
  openOnWifi("mtg")
  await settle()
  requested = []
  mockDownload = complete
  const app = openOnWifi()
  await settle()
  expect(requested).toEqual(["b"])
  expect(app.installedRulesSearch()).toBeDefined()
})

it("rejects a file that was cut short and tries again later", async () => {
  const complete = mockDownload
  mockDownload = async () => 3
  const app = openOnWifi("mtg")
  await settle()
  expect(app.installedRulesSearch()).toBeUndefined()
  mockDownload = complete
  app.syncRulesSearch()
  await settle()
  expect(app.installedRulesSearch()).toBeDefined()
})

it("downloads only the game whose rules changed", async () => {
  openOnWifi("mtg", "fab")
  await settle()
  requested = []
  manifest = { ...first, games: { ...first.games, mtg: { id: id("e"), bytes: 20 } } }
  const app = openOnWifi()
  await settle()
  expect(requested).toEqual(["e"])
  expect(app.installedRulesSearch()).toEqual(manifest)
  expect([...mockFiles.keys()].sort()).toEqual([uri("a"), uri("c"), uri("e")])
})

it("keeps the old model and rules until all of a new model's files are here", async () => {
  openOnWifi("mtg", "fab")
  await settle()
  manifest = {
    model: { id: id("d"), bytes: 200 },
    games: { mtg: { id: id("e"), bytes: 20 }, fab: { id: id("f"), bytes: 15 } },
  }
  const complete = mockDownload
  mockDownload = async (url, options) => {
    if (letterIn(url) === "f") throw new Error("offline")
    return complete(url, options)
  }
  const app = openOnWifi()
  await settle()
  expect(app.installedRulesSearch()).toEqual(first)
  mockDownload = complete
  app.syncRulesSearch()
  await settle()
  expect(app.installedRulesSearch()).toEqual(manifest)
  expect(mockFiles.size).toBe(3)
})

it("downloads again when a restored phone remembers files it doesn't have", async () => {
  openOnWifi("mtg")
  await settle()
  mockFiles.clear()
  const app = open()
  expect(app.installedRulesSearch()).toBeUndefined()
  app.allowRulesSearchDownloads(true)
  await settle()
  expect(app.installedRulesSearch()).toBeDefined()
})
