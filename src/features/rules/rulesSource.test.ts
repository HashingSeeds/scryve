import { renderHook, waitFor } from "@testing-library/react-native"
import { zlibSync } from "fflate"

import { storage } from "@/utils/storage"

import * as comprehensiveRules from "./comprehensiveRules"
import { GAME_RULES } from "./gameRules"
import { readPlayerQuestions } from "./playerQuestions"
import {
  applyLiveRulesPointers,
  clearLiveRulesPointers,
  downloadRules,
  loadStoredRules,
  prefetchRules,
  useComprehensiveRules,
  withPlayerQuestions,
} from "./rulesSource"

const MAGIC = GAME_RULES.mtg

const SOURCE = [
  "These rules are effective as of September 25, 2026.",
  "Credits",
  "1. Game Concepts",
  "100. General",
  "100.1. These Magic rules apply to any Magic game.",
  "Glossary",
  "Credits",
  "Published by Wizards of the Coast LLC.",
].join("\n")

function memoryStore() {
  const values = new Map<string, string>()
  return {
    getString: (key: string) => values.get(key),
    set: (key: string, value: string) => void values.set(key, value),
  }
}

describe("downloadRules", () => {
  it("stores the official text with its URL so later opens skip the download", async () => {
    const store = memoryStore()
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => SOURCE }))
    const rules = await downloadRules(MAGIC, store, fetcher)
    expect(fetcher).toHaveBeenCalledWith(MAGIC.url)
    expect(rules.effectiveDate).toBe("September 25, 2026")
    expect(loadStoredRules(MAGIC, store)).toEqual({ url: MAGIC.url, rules })
  })

  it("still returns the rules when the device can't cache them", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {})
    const store = {
      getString: () => undefined,
      set: () => {
        throw new Error("full")
      },
    }
    const rules = await downloadRules(MAGIC, store, async () => ({
      ok: true,
      status: 200,
      text: async () => SOURCE,
    }))
    expect(rules.effectiveDate).toBe("September 25, 2026")
  })

  it("keeps the previous copy when the download is not the rules", async () => {
    const store = memoryStore()
    await expect(
      downloadRules(MAGIC, store, async () => ({
        ok: true,
        status: 200,
        text: async () => "<html />",
      })),
    ).rejects.toThrow()
    await expect(
      downloadRules(MAGIC, store, async () => ({
        ok: false,
        status: 404,
        text: async () => SOURCE,
      })),
    ).rejects.toThrow()
    expect(loadStoredRules(MAGIC, store)).toBeUndefined()
  })
})

describe("prefetchRules", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it("waits for the board to settle, then downloads once and shares it with Rules", async () => {
    const store = memoryStore()
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => SOURCE }))
    prefetchRules(MAGIC, store, fetcher)
    prefetchRules(MAGIC, store, fetcher)
    expect(fetcher).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1000)
    const download = downloadRules(MAGIC, store, fetcher)
    await jest.runAllTimersAsync()
    const rules = await download
    prefetchRules(MAGIC, store, fetcher)
    await jest.runAllTimersAsync()
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(loadStoredRules(MAGIC, store)?.rules).toBe(rules)
  })

  it("parses a stored copy after the board settles, so Rules reads it without parsing", async () => {
    const store = memoryStore()
    store.set("scryve.rules.url.v1", MAGIC.url)
    store.set("scryve.rules.text.v1", SOURCE)
    const source = { ...MAGIC, parse: jest.fn(MAGIC.parse) }
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => SOURCE }))
    prefetchRules(source, store, fetcher)
    expect(source.parse).not.toHaveBeenCalled()
    await jest.runAllTimersAsync()
    expect(loadStoredRules(source, store)?.rules.effectiveDate).toBe("September 25, 2026")
    expect(source.parse).toHaveBeenCalledTimes(1)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("indexes a stored Flesh and Blood copy when the recheck fails offline", async () => {
    const store = memoryStore()
    store.set("scryve.rules.fab.url.v1", GAME_RULES.fab.url)
    store.set(
      "scryve.rules.fab.text.v1",
      [
        "1 Game Concepts",
        "1.0 General",
        "1.0.1 First.",
        "1 Glossary",
        "1.-1.3 Ability",
        "Text.",
      ].join("\n"),
    )
    const prepare = jest.spyOn(comprehensiveRules, "prepareSearchIndex")
    prefetchRules(GAME_RULES.fab, store, async () => {
      throw new Error("offline")
    })
    await jest.runAllTimersAsync()
    expect(prepare).toHaveBeenCalledWith(loadStoredRules(GAME_RULES.fab, store)?.rules)
    prepare.mockRestore()
  })
})

it("shows rules a prefetch stored after the screen first read the cache", () => {
  const stored = new Map([
    ["scryve.rules.url.v1", MAGIC.url],
    ["scryve.rules.text.v1", SOURCE],
  ])
  let reads = 0
  jest
    .spyOn(storage, "getString")
    .mockImplementation((key) => (reads++ === 0 ? undefined : stored.get(key)))
  const fetcher = jest.spyOn(global, "fetch")
  const { result } = renderHook(() => useComprehensiveRules(MAGIC))
  expect(result.current.rules?.effectiveDate).toBe("September 25, 2026")
  expect(fetcher).not.toHaveBeenCalled()
  jest.restoreAllMocks()
})

it("Rules downloads again when the stored copy has a URL but no usable text", async () => {
  const source = { ...MAGIC, cacheKey: "scryve.rules.unusable" }
  const stored = new Map([
    ["scryve.rules.unusable.url.v1", MAGIC.url],
    ["scryve.rules.unusable.text.v1", "<html />"],
  ])
  jest.spyOn(storage, "getString").mockImplementation((key) => stored.get(key))
  jest.spyOn(storage, "set").mockImplementation((key, value) => {
    if (typeof value === "string") stored.set(key, value)
  })
  const fetcher = jest
    .spyOn(global, "fetch")
    .mockResolvedValue(new Response(SOURCE, { status: 200 }))
  const { result } = renderHook(() => useComprehensiveRules(source))
  await waitFor(() => expect(result.current.rules?.effectiveDate).toBe("September 25, 2026"))
  expect(fetcher).toHaveBeenCalledTimes(1)
  jest.restoreAllMocks()
})

it("rechecks Flesh and Blood rules once per launch, keeping the stored copy on 304", async () => {
  const FAB = GAME_RULES.fab
  const fabSource = (rule: string) =>
    [
      "1 Game Concepts",
      "1.0 General",
      `1.0.1 ${rule}`,
      "1 Glossary",
      "1.-1.3 Ability",
      "Text.",
    ].join("\n")
  const headers = new Headers({ "ETag": '"v1"', "Last-Modified": "Tue, 29 Sep 2026 08:42:59 GMT" })
  const firstLaunch = memoryStore()
  await downloadRules(FAB, firstLaunch, async () => ({
    ok: true,
    status: 200,
    headers,
    text: async () => fabSource("First."),
  }))

  const relaunch = memoryStore()
  for (const key of ["url", "text", "etag", "modified"]) {
    const value = firstLaunch.getString(`scryve.rules.fab.${key}.v1`)
    if (value) relaunch.set(`scryve.rules.fab.${key}.v1`, value)
  }
  const notModified = jest.fn(async () => ({ ok: false, status: 304, text: async () => "" }))
  jest.useFakeTimers()
  prefetchRules(FAB, relaunch, notModified)
  await jest.advanceTimersByTimeAsync(1000)
  const download = downloadRules(FAB, relaunch, notModified)
  prefetchRules(FAB, relaunch, notModified)
  await jest.runAllTimersAsync()
  const rules = await download
  jest.useRealTimers()
  expect(notModified).toHaveBeenCalledTimes(1)
  expect(notModified).toHaveBeenCalledWith(FAB.url, {
    headers: { "If-None-Match": '"v1"', "If-Modified-Since": "Tue, 29 Sep 2026 08:42:59 GMT" },
  })
  expect(rules.chapters[0].sections[0].rules[0].text).toBe("First.")

  const updated = memoryStore()
  for (const key of ["url", "text", "etag"]) {
    const value = firstLaunch.getString(`scryve.rules.fab.${key}.v1`)
    if (value) updated.set(`scryve.rules.fab.${key}.v1`, value)
  }
  await downloadRules(FAB, updated, async () => ({
    ok: true,
    status: 200,
    text: async () => fabSource("Second."),
  }))
  expect(loadStoredRules(FAB, updated)?.rules.chapters[0].sections[0].rules[0].text).toBe("Second.")
  expect(loadStoredRules(MAGIC, updated)).toBeUndefined()
})

it("downloads a PDF rules document, extracts text on-device, and caches the plain text", async () => {
  const ONEPIECE = GAME_RULES.onepiece
  const encode = (text: string) => Uint8Array.from(text, (ch) => ch.charCodeAt(0) & 0xff)
  const content = zlibSync(
    encode(
      [
        "BT /F1 10 Tf 1 0 0 1 72 740 Tm (1. Game Overview) Tj ET",
        "BT /F1 10 Tf 1 0 0 1 72 720 Tm (1-2. Ending the Game) Tj ET",
        "BT /F1 10 Tf 1 0 0 1 72 700 Tm (1-2-1-1-1. Lose at 0 Life when Leader takes damage.) Tj ET",
      ].join("\n"),
    ),
  )
  const parts = [
    encode("%PDF-1.7\n"),
    encode("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
    encode("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
    encode(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    ),
    encode("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"),
    encode(`5 0 obj\n<< /Filter /FlateDecode /Length ${content.length} >>\nstream\n`),
    content,
    encode("\nendstream\nendobj\n%%EOF\n"),
  ]
  const pdf = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    pdf.set(part, offset)
    offset += part.length
  }

  const store = memoryStore()
  const rules = await downloadRules(ONEPIECE, store, async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    arrayBuffer: async () => pdf.buffer,
  }))
  expect(rules.chapters[0].sections[0].rules[0]).toMatchObject({
    id: "1-2-1-1-1",
    text: "Lose at 0 Life when Leader takes damage.",
  })
  expect(store.getString(`${ONEPIECE.cacheKey}.text.v1`)).toContain("1-2-1-1-1.")
  expect(loadStoredRules(ONEPIECE, store)?.rules).toBe(rules)
})

describe("applyLiveRulesPointers", () => {
  afterEach(() => clearLiveRulesPointers())

  it("refreshes cached rules when Convex pushes a newer URL and skips uncached games", async () => {
    const store = memoryStore()
    store.set("scryve.rules.url.v1", MAGIC.url)
    store.set("scryve.rules.text.v1", SOURCE)
    const newerUrl = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt"
    const newerSource = SOURCE.replace("September 25, 2026", "December 18, 2026")
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => newerSource }))

    applyLiveRulesPointers(
      [
        { source: MAGIC, pointer: { url: newerUrl, version: "20261218" } },
        { source: GAME_RULES.fab, pointer: { url: GAME_RULES.fab.url, version: '"fab-v2"' } },
      ],
      store,
      fetcher,
    )

    await waitFor(() =>
      expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026"),
    )
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(fetcher).toHaveBeenCalledWith(newerUrl)
    expect(store.getString("scryve.rules.url.v1")).toBe(newerUrl)
    expect(store.getString("scryve.rules.version.v1")).toBe("20261218")
  })

  it("skips conditional revalidation on revalidate games once Convex's version matches stored version", async () => {
    const FAB = GAME_RULES.fab
    const fabText = [
      "1 Game Concepts",
      "1.0 General",
      "1.0.1 First.",
      "1 Glossary",
      "1.-1.3 Ability",
      "Text.",
    ].join("\n")
    const store = memoryStore()
    store.set("scryve.rules.fab.url.v1", FAB.url)
    store.set("scryve.rules.fab.text.v1", fabText)
    store.set("scryve.rules.fab.version.v1", '"fab-v1"')
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => fabText }))

    applyLiveRulesPointers(
      [{ source: FAB, pointer: { url: FAB.url, version: '"fab-v1"' } }],
      store,
      fetcher,
    )
    jest.useFakeTimers()
    prefetchRules(FAB, store, fetcher)
    await jest.runAllTimersAsync()
    jest.useRealTimers()
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("starts a new fetch when a live update lands mid-download and ignores stale completion", async () => {
    const store = memoryStore()
    const olderUrl = MAGIC.url
    const newerUrl = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt"
    const newerSource = SOURCE.replace("September 25, 2026", "December 18, 2026")
    let resolveOld!: (value: { ok: true; status: 200; text: () => Promise<string> }) => void
    const oldPromise = new Promise<{ ok: true; status: 200; text: () => Promise<string> }>(
      (resolve) => {
        resolveOld = resolve
      },
    )
    const fetcher = jest.fn(async (url: string) =>
      url === olderUrl
        ? await oldPromise
        : { ok: true as const, status: 200 as const, text: async () => newerSource },
    )

    store.set("scryve.rules.url.v1", olderUrl)
    store.set("scryve.rules.text.v1", SOURCE)
    const inFlight = downloadRules(MAGIC, store, fetcher)

    applyLiveRulesPointers(
      [{ source: MAGIC, pointer: { url: newerUrl, version: "20261218" } }],
      store,
      fetcher,
    )
    await waitFor(() =>
      expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026"),
    )

    resolveOld({ ok: true, status: 200, text: async () => SOURCE })
    await inFlight
    expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026")
    expect(store.getString("scryve.rules.url.v1")).toBe(newerUrl)
  })

  it("keeps a persisted newer live pointer on relaunch before Convex responds", async () => {
    const store = memoryStore()
    const newerUrl = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt"
    const newerSource = SOURCE.replace("September 25, 2026", "December 18, 2026")
    store.set("scryve.rules.url.v1", MAGIC.url)
    store.set("scryve.rules.text.v1", SOURCE)
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => newerSource }))

    applyLiveRulesPointers(
      [{ source: MAGIC, pointer: { url: newerUrl, version: "20261218" } }],
      store,
      fetcher,
    )
    await waitFor(() =>
      expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026"),
    )

    clearLiveRulesPointers()
    fetcher.mockClear()
    jest.useFakeTimers()
    prefetchRules(MAGIC, store, fetcher)
    await jest.runAllTimersAsync()
    jest.useRealTimers()
    expect(fetcher).not.toHaveBeenCalled()
    expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026")
  })

  it("fetches unconditionally when Convex announces a new version and records the response validator", async () => {
    const FAB = GAME_RULES.fab
    const fabText = (rule: string) =>
      [
        "1 Game Concepts",
        "1.0 General",
        `1.0.1 ${rule}`,
        "1 Glossary",
        "1.-1.3 Ability",
        "Text.",
      ].join("\n")
    const store = memoryStore()
    store.set("scryve.rules.fab.url.v1", FAB.url)
    store.set("scryve.rules.fab.text.v1", fabText("Old."))
    store.set("scryve.rules.fab.etag.v1", '"fab-v1"')
    store.set("scryve.rules.fab.version.v1", '"fab-v1"')

    const fetcher = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ ETag: '"fab-v1"' }),
      text: async () => fabText("Still old from lagging edge."),
    }))
    applyLiveRulesPointers(
      [{ source: FAB, pointer: { url: FAB.url, version: '"fab-v2"' } }],
      store,
      fetcher,
    )
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    expect(fetcher).toHaveBeenCalledWith(FAB.url)
    expect(store.getString("scryve.rules.fab.version.v1")).toBe('"fab-v1"')
  })

  it("refreshes a fresh install when a live update arrives during its first in-flight download", async () => {
    const store = memoryStore()
    const newerUrl = "https://media.wizards.com/2026/downloads/MagicCompRules%2020261218.txt"
    const newerSource = SOURCE.replace("September 25, 2026", "December 18, 2026")
    let resolveOld!: (value: { ok: true; status: 200; text: () => Promise<string> }) => void
    const oldPromise = new Promise<{ ok: true; status: 200; text: () => Promise<string> }>(
      (resolve) => {
        resolveOld = resolve
      },
    )
    const fetcher = jest.fn(async (url: string) =>
      url === MAGIC.url
        ? await oldPromise
        : { ok: true as const, status: 200 as const, text: async () => newerSource },
    )

    const initial = downloadRules(MAGIC, store, fetcher)
    applyLiveRulesPointers(
      [{ source: MAGIC, pointer: { url: newerUrl, version: "20261218" } }],
      store,
      fetcher,
    )
    await waitFor(() =>
      expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026"),
    )
    resolveOld({ ok: true, status: 200, text: async () => SOURCE })
    await initial
    expect(loadStoredRules(MAGIC, store)?.rules.effectiveDate).toBe("December 18, 2026")
  })

  it("ignores a live pointer dated older than the bundled Magic rules URL", async () => {
    const store = memoryStore()
    const bundledSource = SOURCE.replace("September 25, 2026", "November 6, 2026")
    store.set("scryve.rules.url.v1", MAGIC.url)
    store.set("scryve.rules.text.v1", bundledSource)
    const olderUrl = "https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt"
    const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => SOURCE }))

    applyLiveRulesPointers(
      [{ source: MAGIC, pointer: { url: olderUrl, version: "20260925" } }],
      store,
      fetcher,
    )
    expect(fetcher).not.toHaveBeenCalled()
    expect(store.getString("scryve.rules.url.v1")).toBe(MAGIC.url)
    expect(store.getString("scryve.rules.liveUrl.v1")).toBeUndefined()
  })

  it("does not stamp Convex's version on a revalidated 200 response lacking HTTP validators", async () => {
    const FAB = GAME_RULES.fab
    const fabText = [
      "1 Game Concepts",
      "1.0 General",
      "1.0.1 First.",
      "1 Glossary",
      "1.-1.3 Ability",
      "Text.",
    ].join("\n")
    const store = memoryStore()
    store.set("scryve.rules.fab.url.v1", FAB.url)
    store.set("scryve.rules.fab.text.v1", fabText)
    store.set("scryve.rules.fab.version.v1", '"fab-v1"')

    const fetcher = jest.fn(async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => fabText,
    }))
    applyLiveRulesPointers(
      [{ source: FAB, pointer: { url: FAB.url, version: '"fab-v2"' } }],
      store,
      fetcher,
    )
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1))
    expect(store.getString("scryve.rules.fab.version.v1")).toBe('"fab-v1"')
  })
})

describe("player questions", () => {
  const questions = {
    [comprehensiveRules.ruleTextHash("These Magic rules apply to any Magic game.")]:
      "Can my buddy join?",
  }
  const found = (rules: comprehensiveRules.ComprehensiveRules) =>
    comprehensiveRules.searchRules(rules, "buddy").length

  it("keeps the rules searchable when the questions can't be read, and adds them on the next try", async () => {
    const store = memoryStore()
    const plain = await downloadRules(MAGIC, store, async () => ({
      ok: true,
      status: 200,
      text: async () => SOURCE,
    }))
    const read = jest.mocked(readPlayerQuestions).mockClear()
    read.mockRejectedValueOnce(new Error("no file"))
    expect(await withPlayerQuestions(MAGIC, plain, store)).toBe(plain)
    expect(found(plain)).toBe(0)

    read.mockResolvedValueOnce(questions)
    const [board, screen] = await Promise.all([
      withPlayerQuestions(MAGIC, plain, store),
      withPlayerQuestions(MAGIC, plain, store),
    ])
    expect(found(board)).toBe(1)
    expect(screen).toBe(board)
    expect(read).toHaveBeenCalledTimes(2)
    expect(loadStoredRules(MAGIC, store)?.rules).toBe(board)
  })

  it("shows and searches the rules while the questions are still being read", async () => {
    const source = { ...MAGIC, cacheKey: "scryve.rules.pending" }
    const stored = new Map([
      ["scryve.rules.pending.url.v1", MAGIC.url],
      ["scryve.rules.pending.text.v1", SOURCE],
    ])
    jest.spyOn(storage, "getString").mockImplementation((key) => stored.get(key))
    let arrive = (_: typeof questions) => {}
    jest
      .mocked(readPlayerQuestions)
      .mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)))
    const { result } = renderHook(() => useComprehensiveRules(source))
    expect(comprehensiveRules.searchRules(result.current.rules!, "magic")).toHaveLength(1)
    expect(found(result.current.rules!)).toBe(0)
    arrive(questions)
    await waitFor(() => expect(found(result.current.rules!)).toBe(1))
    jest.restoreAllMocks()
  })
})
