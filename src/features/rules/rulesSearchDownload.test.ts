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

let manifest: RulesSearchManifest | undefined
let requested: string[]
let storage: typeof import("@/utils/storage")

function open() {
  jest.resetModules()
  const reopened = require("@/utils/storage") as typeof import("@/utils/storage")
  for (const key of storage?.storage.getAllKeys() ?? [])
    reopened.saveString(key, storage.loadString(key)!)
  storage = reopened
  return require("./rulesSearchDownload") as typeof import("./rulesSearchDownload")
}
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
  global.fetch = jest.fn(async () => {
    if (!manifest) throw new Error("offline")
    return { ok: true, json: async () => manifest } as Response
  })
})

it("is ready once every file is here, and stays ready after a restart", async () => {
  const app = open()
  expect(app.rulesSearch().status).toBe("unasked")
  app.resumeRulesSearch()
  expect(fetch).not.toHaveBeenCalled()
  app.chooseRulesSearch(true)
  expect(app.rulesSearch().status).toBe("downloading")
  await settle()
  expect(app.rulesSearch()).toEqual({ status: "ready", installed: first })
  expect(app.rulesSearchUris(first, "mtg")).toEqual({ model: uri("a"), vectors: uri("b") })
  expect(open().rulesSearch().status).toBe("ready")
})

it("picks up at the missing file when the app was closed partway", async () => {
  mockDownload = (url) => {
    requested.push(letterIn(url))
    return letterIn(url) === "a" ? Promise.resolve(100) : new Promise(() => {})
  }
  open().chooseRulesSearch(true)
  await settle()
  expect(requested).toEqual(["a", "b"])

  requested = []
  mockDownload = async (url) => {
    requested.push(letterIn(url))
    return sizes[letterIn(url)]
  }
  const app = open()
  app.resumeRulesSearch()
  await settle()
  expect(requested).toEqual(["b", "c"])
  expect(app.rulesSearch().status).toBe("ready")
})

it("rejects a file that was cut short and tries again later", async () => {
  const complete = mockDownload
  mockDownload = async () => 3
  const app = open()
  app.chooseRulesSearch(true)
  await settle()
  expect(app.rulesSearch().status).toBe("failed")
  mockDownload = complete
  app.resumeRulesSearch()
  await settle()
  expect(app.rulesSearch().status).toBe("ready")
})

it("downloads only the game whose rules changed", async () => {
  open().chooseRulesSearch(true)
  await settle()
  requested = []
  manifest = { ...first, games: { ...first.games, mtg: { id: id("e"), bytes: 20 } } }
  const app = open()
  app.resumeRulesSearch()
  await settle()
  expect(requested).toEqual(["e"])
  expect(app.rulesSearchUris(manifest, "mtg")).toEqual({ model: uri("a"), vectors: uri("e") })
  expect([...mockFiles.keys()].sort()).toEqual([uri("a"), uri("c"), uri("e")])
})

it("keeps the old model and rules until all of a new model's files are here", async () => {
  open().chooseRulesSearch(true)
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
  const app = open()
  app.resumeRulesSearch()
  await settle()
  expect(app.rulesSearch()).toEqual({ status: "ready", installed: first })
  mockDownload = complete
  app.resumeRulesSearch()
  await settle()
  expect(app.rulesSearch()).toEqual({ status: "ready", installed: manifest })
  expect(mockFiles.size).toBe(3)
})

it("deletes the files when removed, even during a download", async () => {
  const app = open()
  let finish = (_bytes: number) => {}
  mockDownload = () => new Promise((resolve) => (finish = resolve))
  app.chooseRulesSearch(true)
  await settle()
  app.chooseRulesSearch(false)
  finish(100)
  await settle()
  expect(app.rulesSearch().status).toBe("off")
  expect(mockFiles.size).toBe(0)
  app.resumeRulesSearch()
  expect(app.rulesSearch().status).toBe("off")
})

it("keeps a cancelled download that finishes late away from the next one", async () => {
  const app = open()
  const waiting: ((bytes: number) => void)[] = []
  const complete = mockDownload
  mockDownload = () => new Promise((resolve) => waiting.push(resolve))
  app.chooseRulesSearch(true)
  await settle()
  app.chooseRulesSearch(false)
  mockDownload = complete
  app.chooseRulesSearch(true)
  await settle()
  waiting[0](3)
  await settle()
  expect(app.rulesSearch().status).toBe("ready")
  expect([...mockFiles.keys()].sort()).toEqual([uri("a"), uri("b"), uri("c")])
})

it("downloads again when a restored phone remembers files it doesn't have", async () => {
  open().chooseRulesSearch(true)
  await settle()
  mockFiles.clear()
  const app = open()
  expect(app.rulesSearch().status).toBe("failed")
  app.resumeRulesSearch()
  await settle()
  expect(app.rulesSearch().status).toBe("ready")
})
