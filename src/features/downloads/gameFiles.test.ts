import { DEFAULT_LOCAL_SETTINGS, type LocalSettings } from "@/features/game/localPersistence"

import type { GameFilesManifest } from "../../../convex/lib/gameFiles"

const mockFiles = new Map<string, number>()
type DownloadOptions = {
  signal: AbortSignal
  onProgress: (progress: { bytesWritten: number }) => void
}
let mockDownload: (url: string, options: DownloadOptions) => Promise<number>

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
    static createDownloadTask(url: string, to: File, options: DownloadOptions) {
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
const first: GameFilesManifest = {
  model: { id: id("a"), bytes: 100 },
  games: { mtg: { id: id("b"), bytes: 10 }, fab: { id: id("c"), bytes: 5 } },
}
const sizes: Record<string, number> = { a: 100, b: 10, c: 5, d: 200, e: 20, f: 15 }
const letterIn = (url: string) => url.at(-5)!

let manifest: GameFilesManifest
const mockFetch = jest.fn(async () => ({ ok: true, json: async () => manifest }) as Response)
let requested: string[]
let storage: typeof import("@/utils/storage")

function open() {
  jest.resetModules()
  const reopened = require("@/utils/storage") as typeof import("@/utils/storage")
  for (const key of storage?.storage.getAllKeys() ?? [])
    reopened.saveString(key, storage.loadString(key)!)
  storage = reopened
  const app = (
    require("@/features/rules/rulesSearchFiles") as typeof import("@/features/rules/rulesSearchFiles")
  ).rulesSearchFiles
  // why: loading React Native again puts its own fetch back.
  global.fetch = mockFetch
  return app
}
function openOnWifi(...games: string[]) {
  const app = open()
  app.allow(true)
  for (const game of games) app.opened(game)
  return app
}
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
  expect(app.installed()).toEqual(installed)
  expect(app.uris(installed, "mtg")).toEqual({ model: uri("a"), file: uri("b") })
  expect(app.uris(installed, "fab")).toBeUndefined()
  expect(open().installed()).toEqual(installed)

  requested = []
  app.opened("fab")
  await settle()
  expect(requested).toEqual(["c"])
  expect(app.installed()).toEqual(first)
})

it.each([
  ["ios", ["d"], { model: uri("a"), coreMl: uri("d"), file: uri("b") }],
  ["android", [], { model: uri("a"), file: uri("b") }],
])("adds a newly published Core ML model only on Apple devices (%s)", async (os, wanted, uris) => {
  openOnWifi("mtg")
  await settle()
  manifest = { ...first, coreMl: { id: id("d"), bytes: 200 } }
  requested = []
  const app = open()
  ;(require("react-native") as { Platform: { OS: string } }).Platform.OS = os
  app.allow(true)
  await settle()
  expect(requested).toEqual(wanted)
  expect(app.uris(app.installed()!, "mtg")).toEqual(uris)
})

it("lets a new install match cards while the Core ML model is still downloading", async () => {
  manifest = { ...first, coreMl: { id: id("d"), bytes: 200 } }
  const complete = mockDownload
  mockDownload = (url, options) =>
    letterIn(url) === "d" ? new Promise(() => {}) : complete(url, options)
  const app = openOnWifi("mtg")
  await settle()
  expect(app.download()).toMatchObject({ step: "downloading" })
  expect(app.uris(app.installed()!, "mtg")).toEqual({ model: uri("a"), file: uri("b") })
})

it("works without the Core ML model until it arrives", async () => {
  openOnWifi("mtg")
  await settle()
  manifest = {
    ...first,
    coreMl: { id: id("d"), bytes: 200 },
    games: { mtg: { id: id("e"), bytes: 20 } },
  }
  const complete = mockDownload
  mockDownload = async (url, options) => {
    if (letterIn(url) === "d") throw new Error("offline")
    return complete(url, options)
  }
  const app = openOnWifi("mtg")
  await settle()
  expect(app.uris(app.installed()!, "mtg")).toEqual({ model: uri("a"), file: uri("e") })
  expect([...mockFiles.keys()].sort()).toEqual([uri("a"), uri("e")])
  mockDownload = complete
  app.sync()
  await settle()
  expect(app.installed()?.coreMl).toEqual(manifest.coreMl)
})

it("waits for a new player to say what they play, then downloads that game", async () => {
  const app = openOnWifi()
  await settle()
  expect(fetch).not.toHaveBeenCalled()
  saveSettings({ defaultSystem: "pokemon", playedSystems: ["pokemon", "fab"] })
  app.sync()
  await settle()
  expect(requested).toEqual(["a", "c"])
})

it("leaves the model alone when no game played has rules files", async () => {
  const app = openOnWifi("pokemon")
  await settle()
  expect(requested).toEqual([])
  app.sync()
  await settle()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it("downloads only while the connection allows it", async () => {
  const app = open()
  app.opened("mtg")
  await settle()
  expect(fetch).not.toHaveBeenCalled()

  const complete = mockDownload
  let finish = (_bytes: number) => {}
  mockDownload = () => new Promise((resolve) => (finish = resolve))
  app.allow(true)
  await settle()
  app.allow(false)
  mockDownload = complete
  app.sync()
  finish(100)
  await settle()
  expect(app.installed()).toBeUndefined()
  expect(mockFiles.size).toBe(0)

  app.allow(true)
  await settle()
  expect(app.installed()).toBeDefined()
})

it("gets a game opened during another download", async () => {
  const app = openOnWifi("mtg")
  app.opened("fab")
  await settle()
  expect(requested).toEqual(["a", "b", "c"])
  expect(app.installed()).toEqual(first)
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
  expect(app.installed()).toBeDefined()
})

it("rejects a file that was cut short and tries again later", async () => {
  const complete = mockDownload
  mockDownload = async () => 3
  const app = openOnWifi("mtg")
  await settle()
  expect(app.installed()).toBeUndefined()
  mockDownload = complete
  app.sync()
  await settle()
  expect(app.installed()).toBeDefined()
})

it("downloads only the game whose rules changed", async () => {
  openOnWifi("mtg", "fab")
  await settle()
  requested = []
  manifest = { ...first, games: { ...first.games, mtg: { id: id("e"), bytes: 20 } } }
  const app = openOnWifi()
  await settle()
  expect(requested).toEqual(["e"])
  expect(app.installed()).toEqual(manifest)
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
  expect(app.installed()).toEqual(first)
  mockDownload = complete
  app.sync()
  await settle()
  expect(app.installed()).toEqual(manifest)
  expect(mockFiles.size).toBe(3)
})

it("downloads again when a restored phone remembers files it doesn't have", async () => {
  openOnWifi("mtg")
  await settle()
  mockFiles.clear()
  const app = open()
  expect(app.installed()).toBeUndefined()
  app.allow(true)
  await settle()
  expect(app.installed()).toBeDefined()
})

it("counts a download across all its files, and says when it stopped", async () => {
  const seen: number[] = []
  let fail = true
  const app = open()
  const note = () => {
    const download = app.download()
    if (download.step === "downloading") seen.push(download.done)
  }
  mockDownload = async (url, { onProgress }) => {
    const bytes = sizes[letterIn(url)]
    onProgress({ bytesWritten: bytes / 2 })
    note()
    if (fail && letterIn(url) === "b") throw new Error("offline")
    return bytes
  }
  app.allow(true)
  app.opened("mtg")
  await settle()
  expect(seen).toEqual([50, 105])
  expect(app.download()).toMatchObject({ step: "failed", games: ["mtg"], total: 110 })

  fail = false
  app.sync()
  await settle()
  expect(seen).toEqual([50, 105, 5])
  expect(app.download()).toEqual({ step: "idle" })
  expect(app.installed()).toBeDefined()
})

it("says how much waits for Wi-Fi without downloading it", async () => {
  const app = open()
  await app.measureWaiting("mtg")
  await settle()
  expect(app.download()).toEqual({ step: "paused", games: ["mtg"], done: 0, total: 110 })
  expect(requested).toEqual([])

  app.downloadOnce()
  expect(app.download()).toMatchObject({ step: "downloading", done: 0 })
  await settle()
  expect(app.download()).toEqual({ step: "idle" })
  expect(app.installed()).toBeDefined()

  requested = []
  await app.measureWaiting("fab")
  app.sync()
  await settle()
  expect(app.download()).toMatchObject({ step: "paused", total: 5 })
  expect(requested).toEqual([])
})

it("asks again after a one-time download fails", async () => {
  const complete = mockDownload
  mockDownload = async () => 3
  const app = open()
  await app.measureWaiting("mtg")
  app.downloadOnce()
  await settle()
  expect(app.download()).toMatchObject({ step: "failed" })

  mockDownload = complete
  app.opened("fab")
  await settle()
  expect(requested).toEqual([])
  app.downloadOnce()
  await settle()
  expect(app.installed()).toEqual(first)
})

it("downloads files published since today's check when the player asks", async () => {
  manifest = { ...first, games: {} }
  const app = openOnWifi("mtg")
  await settle()
  app.allow(false)
  manifest = first
  await app.measureWaiting("mtg")
  app.downloadOnce()
  await settle()
  expect(app.installed()).toBeDefined()
})
