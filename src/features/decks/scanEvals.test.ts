import { Alert } from "react-native"
import { act, renderHook } from "@testing-library/react-native"

import * as appUpdate from "@/features/updates/appUpdate"

import {
  saveScanEvalSettings,
  scanEvalsOffered,
  sendScanEvals,
  useScanEval,
  waitingScanEvals,
} from "./scanEvals"

const mockFiles = new Map<string, string>()
const mockDisk = { full: false }
const mockUnzippable = new Set<string>()
const mockUpload = jest.fn<Promise<{ status: number }>, [string, string]>()

jest.mock("../../../modules/card-text-reader", () => ({
  canCaptureScans: true,
  zipDirectory: async (from: string, to: string) => {
    if (mockUnzippable.has(from)) throw new Error("disk full")
    mockFiles.set(to, mockFiles.get(`${from}/session.json`) ?? "")
  },
}))

jest.mock("expo-file-system", () => {
  const join = (...parts: (string | { uri: string })[]) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/")
  class File {
    uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(...parts)
    }
    get name() {
      return this.uri.split("/").at(-1)
    }
    writeSync(text: string, options?: { append?: boolean }) {
      if (mockDisk.full) {
        if (!options?.append) mockFiles.set(this.uri, "")
        throw new Error("disk full")
      }
      mockFiles.set(this.uri, (options?.append ? (mockFiles.get(this.uri) ?? "") : "") + text)
    }
    async move(to: File) {
      this.moveSync(to)
    }
    moveSync(to: File) {
      mockFiles.set(to.uri, mockFiles.get(this.uri) ?? "")
      mockFiles.delete(this.uri)
    }
    delete() {
      mockFiles.delete(this.uri)
    }
    upload(url: string) {
      return mockUpload(url, mockFiles.get(this.uri) ?? "")
    }
  }
  class Directory {
    uri: string
    exists = true
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = join(...parts)
    }
    get name() {
      return this.uri.split("/").at(-1)
    }
    create() {
      mockFiles.set(`${this.uri}/`, "")
    }
    list() {
      const inside = [...mockFiles.keys()]
        .filter((path) => path.startsWith(`${this.uri}/`))
        .map((path) => path.slice(this.uri.length + 1).split("/"))
      const folders = new Set(inside.filter((path) => path.length > 1).map(([name]) => name))
      const files = inside.filter((path) => path.length === 1 && path[0]).map(([name]) => name)
      return [
        ...[...folders].map((name) => new Directory(this, name)),
        ...files.map((name) => new File(this, name)),
      ]
    }
    delete() {
      for (const path of mockFiles.keys())
        if (path.startsWith(`${this.uri}/`)) mockFiles.delete(path)
    }
  }
  return { File, Directory, Paths: { document: "docs", cache: "cache" } }
})

const solRing = {
  id: 1,
  name: "Sol Ring",
  setCode: "fdn",
  collectorNumber: "259",
  printingId: "fdn-sol",
  finish: "nonfoil",
  language: "en",
}
const frame = { width: 1, height: 1, lines: [], capture: { video: "video-1.mov", videoMs: 1200 } }

const flush = () => new Promise((resolve) => setImmediate(resolve))
const waitingZips = () => [...mockFiles.keys()].filter((path) => path.endsWith(".zip"))

async function scan(answer: string) {
  jest
    .spyOn(Alert, "alert")
    .mockImplementation((_, __, buttons) =>
      buttons?.find(({ text }) => text === answer)?.onPress?.(),
    )
  const { result, rerender, unmount } = renderHook(
    ({ cards }: { cards: (typeof solRing)[] }) => useScanEval("mtg", cards, {}),
    { initialProps: { cards: [] } },
  )
  result.current.session?.noteFrame(frame)
  rerender({ cards: [solRing] })
  rerender({ cards: [{ ...solRing, finish: "foil" }] })
  await result.current.session?.askLabels()
  unmount()
  await flush()
  await flush()
}

beforeEach(() => {
  mockFiles.clear()
  mockUnzippable.clear()
  mockDisk.full = false
  mockUpload.mockReset().mockResolvedValue({ status: 200 })
  jest.spyOn(appUpdate, "runningPrereleaseBuild").mockReturnValue(true)
  saveScanEvalSettings({ on: true, sendTo: "https://library.example" })
})
afterEach(() => jest.restoreAllMocks())

it("never records or sends in production, even with the setting left on", async () => {
  await scan("Labels are right")
  mockUpload.mockClear()
  mockFiles.clear()
  jest.spyOn(appUpdate, "runningPrereleaseBuild").mockReturnValue(false)
  expect(scanEvalsOffered()).toBe(false)
  await scan("Labels are right")
  await sendScanEvals()
  expect(mockFiles.size).toBe(0)
  expect(mockUpload).not.toHaveBeenCalled()
})

it("records nothing until the setting is on", async () => {
  saveScanEvalSettings({ on: false, sendTo: "https://library.example" })
  await scan("Labels are right")
  expect(mockFiles.size).toBe(0)
})

it("sends the corrected labels by itself and clears the phone", async () => {
  await scan("Labels are right")
  const [url, body] = mockUpload.mock.calls[0]
  expect(url).toMatch(/^https:\/\/library\.example\/scan-eval-\d+\.zip$/)
  expect(JSON.parse(body)).toMatchObject({
    game: "mtg",
    confirmed: true,
    cards: [{ name: "Sol Ring", set: "fdn", finish: "foil", video: "video-1.mov", videoMs: 1200 }],
  })
  expect(mockFiles.size).toBe(0)
})

it("sends unchecked labels as drafts", async () => {
  await scan("Send unchecked")
  expect(JSON.parse(mockUpload.mock.calls[0][1])).toMatchObject({ confirmed: false })
})

it("deletes a recording as soon as Delete is tapped, before the scanner closes", async () => {
  jest
    .spyOn(Alert, "alert")
    .mockImplementation((_, __, buttons) =>
      buttons?.find(({ style }) => style === "destructive")?.onPress?.(),
    )
  const { result, rerender } = renderHook(
    ({ cards }: { cards: (typeof solRing)[] }) => useScanEval("mtg", cards, {}),
    { initialProps: { cards: [] } },
  )
  result.current.session?.noteFrame(frame)
  await result.current.session?.askLabels()
  rerender({ cards: [solRing] })
  result.current.session?.noteFrame(frame)
  expect(mockFiles.size).toBe(0)
})

it("keeps a recording while its files are still being written", async () => {
  jest.useFakeTimers()
  const { result, unmount } = renderHook(() => useScanEval("mtg", [solRing], {}))
  result.current.session?.noteFrame(frame)
  jest.spyOn(Alert, "alert").mockImplementation((_, __, buttons) => buttons?.[0]?.onPress?.())
  const video = `${result.current.capture?.directory}/video-1.mov.part`
  mockFiles.set(video, "")
  await result.current.session?.askLabels()
  unmount()
  await jest.advanceTimersByTimeAsync(11_000)
  expect(mockUpload).not.toHaveBeenCalled()
  mockFiles.delete(video)
  await sendScanEvals()
  expect(mockUpload).toHaveBeenCalledTimes(1)
  jest.useRealTimers()
})

it("ends the video at the answer, not when the scanner closes", async () => {
  jest.spyOn(Alert, "alert").mockImplementation((_, __, buttons) => buttons?.[0]?.onPress?.())
  const { result } = renderHook(() => useScanEval("mtg", [solRing], {}))
  result.current.session?.noteFrame(frame)
  await act(async () => result.current.session?.askLabels())
  expect(result.current.capture).toBeUndefined()
})

it("deletes a recording instead of sending it", async () => {
  await scan("Delete recording")
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockFiles.size).toBe(0)
})

it.each([
  ["the phone is offline", () => mockUpload.mockRejectedValueOnce(new Error("offline"))],
  ["the library refuses it", () => mockUpload.mockResolvedValueOnce({ status: 502 })],
])("keeps a recording for the next try when %s", async (_, fail) => {
  fail()
  await scan("Labels are right")
  expect(waitingZips()).toHaveLength(1)
  await sendScanEvals()
  expect(mockUpload).toHaveBeenCalledTimes(2)
  expect(waitingZips()).toHaveLength(0)
})

it("sends a session finished while another is still uploading", async () => {
  let finishFirst = (_: { status: number }) => {}
  mockUpload.mockReturnValueOnce(new Promise((resolve) => (finishFirst = resolve)))
  await scan("Labels are right")
  jest.spyOn(Date.prototype, "getTime").mockReturnValue(1)
  await scan("Labels are right")
  expect(mockUpload).toHaveBeenCalledTimes(1)
  finishFirst({ status: 200 })
  for (let turn = 0; turn < 5; turn++) await flush()
  expect(mockUpload).toHaveBeenCalledTimes(2)
  expect(mockFiles.size).toBe(0)
})

it("keeps scanning when the phone has no room to record", async () => {
  const { result, rerender, unmount } = renderHook(
    ({ cards }: { cards: (typeof solRing)[] }) => useScanEval("mtg", cards, {}),
    { initialProps: { cards: [] } },
  )
  mockDisk.full = true
  expect(result.current.capture).toBeDefined()
  act(() => {
    for (let read = 0; read < 50; read++) result.current.session?.noteFrame(frame)
  })
  expect(result.current.capture).toBeUndefined()
  rerender({ cards: [solRing] })
  expect(() => unmount()).not.toThrow()
})

it("keeps the labels already saved when the phone fills up", () => {
  const { result, rerender } = renderHook(
    ({ cards }: { cards: (typeof solRing)[] }) => useScanEval("mtg", cards, {}),
    { initialProps: { cards: [solRing] } },
  )
  mockDisk.full = true
  rerender({ cards: [{ ...solRing, id: 2 }, solRing] })
  const saved = mockFiles.get(`${result.current.session?.capture.directory}/session.json`) ?? ""
  expect(JSON.parse(saved).cards).toHaveLength(1)
})

it("still sends the rest when one session can't be zipped", async () => {
  mockFiles.set("docs/scan-evals/scan-eval-1/session.json", "{}")
  mockFiles.set("docs/scan-evals/scan-eval-1/answered", "")
  mockUnzippable.add("docs/scan-evals/scan-eval-1")
  await scan("Labels are right")
  expect(mockUpload).toHaveBeenCalledTimes(1)
  expect([...mockFiles.keys()]).toEqual([
    "docs/scan-evals/scan-eval-1/session.json",
    "docs/scan-evals/scan-eval-1/answered",
  ])
})

it("keeps a recording cut off before the question on the phone, to share by hand", async () => {
  mockFiles.set("docs/scan-evals/scan-eval-1/session.json", "{}")
  await sendScanEvals()
  expect(mockUpload).not.toHaveBeenCalled()
  expect((await waitingScanEvals()).map(({ name }) => name)).toEqual(["unanswered-scan-eval-1.zip"])
})
