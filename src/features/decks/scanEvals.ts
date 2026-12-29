import { useEffect, useState } from "react"
import { Alert, AppState, Platform, Share } from "react-native"
import { Directory, File, Paths } from "expo-file-system"

import { readAppInfo } from "@/features/updates/appInfo"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { translate } from "@/i18n/translate"
import { load, save } from "@/utils/storage"

import {
  canCaptureScans,
  zipDirectory,
  type CardCaptureNote,
  type CardCaptureOptions,
  type CardPhotoText,
} from "../../../modules/card-text-reader"

const SETTINGS_KEY = "decks.scanEvals.v1"
const LINES_PER_WRITE = 20
const VIDEO_CLOSE_WAIT_MS = 10_000
const CAPTURE = { videoBitsPerSecond: 12_000_000, frameEveryMs: 500, frameQuality: 0.95 }

type ScanEvalSettings = { on: boolean; sendTo: string }

export type ScanEvalCard = {
  id: number
  name: string
  setCode?: string
  collectorNumber?: string
  printingId?: string
  finish: string
  language: string
}

/** why: this records the camera, so production must never offer it. */
export const scanEvalsOffered = () => canCaptureScans && prereleaseBuild()

export function scanEvalSettings(): ScanEvalSettings {
  const saved = load(SETTINGS_KEY)
  return { on: false, sendTo: "", ...(saved && typeof saved === "object" ? saved : undefined) }
}

export const saveScanEvalSettings = (settings: ScanEvalSettings) => save(SETTINGS_KEY, settings)

const recordsScanEvals = () => scanEvalsOffered() && scanEvalSettings().on

const evalsRoot = () => new Directory(Paths.document, "scan-evals")

const openSessions = new Set<string>()

export class ScanEvalSession {
  readonly capture: CardCaptureOptions
  private readonly directory: Directory
  private readonly startedAt = new Date()
  private readonly addedAt = new Map<number, Pick<CardCaptureNote, "video" | "videoMs">>()
  private lines: string[] = []
  private cards: readonly ScanEvalCard[] = []
  private inView: CardCaptureNote = {}
  private frames = 0
  private confirmed = false
  private discarded = false

  constructor(private readonly game: string) {
    this.directory = new Directory(evalsRoot(), `scan-eval-${this.startedAt.getTime()}`)
    this.directory.create({ intermediates: true })
    this.capture = { directory: this.directory.uri, ...CAPTURE }
    openSessions.add(this.directory.name)
  }

  noteFrame(photo: CardPhotoText) {
    this.frames += 1
    if (photo.capture) this.inView = photo.capture
    this.log("frame", photo)
  }

  noteCards(cards: readonly ScanEvalCard[]) {
    this.cards = cards
    for (const { id } of cards) {
      if (this.addedAt.has(id)) continue
      const { video, videoMs } = this.inView
      this.addedAt.set(id, { video, videoMs })
    }
    this.log("cards", { cards: this.labels() })
    this.writeSession()
  }

  log(type: string, data: object) {
    this.lines.push(JSON.stringify({ type, at: Date.now(), ...data }))
    if (this.lines.length >= LINES_PER_WRITE) this.writeLines()
  }

  askLabels() {
    if (!this.frames) return
    return new Promise<void>((resolve) => {
      const answer = (choose: () => void) => () => {
        choose()
        resolve()
      }
      Alert.alert(
        translate("decks:cardScan.evals.title"),
        translate("decks:cardScan.evals.detail"),
        [
          {
            text: translate("decks:cardScan.evals.confirm"),
            onPress: answer(() => (this.confirmed = true)),
          },
          { text: translate("decks:cardScan.evals.unchecked"), onPress: answer(() => undefined) },
          {
            text: translate("decks:cardScan.evals.delete"),
            style: "destructive",
            onPress: answer(() => (this.discarded = true)),
          },
        ],
        { cancelable: false },
      )
    })
  }

  finish() {
    if (!openSessions.delete(this.directory.name)) return
    if (this.discarded || !this.frames) {
      this.directory.delete()
      return
    }
    this.writeLines()
    this.writeSession()
    void sendScanEvals()
  }

  private labels() {
    return this.cards
      .map((card) => ({
        name: card.name,
        set: card.setCode,
        number: card.collectorNumber,
        printing: card.printingId,
        finish: card.finish,
        language: card.language,
        ...this.addedAt.get(card.id),
      }))
      .reverse()
  }

  private writeLines() {
    if (!this.lines.length) return
    new File(this.directory, "log.jsonl").writeSync(`${this.lines.join("\n")}\n`, { append: true })
    this.lines = []
  }

  private writeSession() {
    const session = {
      game: this.game,
      startedAt: this.startedAt.toISOString(),
      confirmed: this.confirmed,
      app: readAppInfo(),
      cards: this.labels(),
    }
    new File(this.directory, "session.json").writeSync(JSON.stringify(session))
  }
}

export function useScanEval(game: string, cards: readonly ScanEvalCard[], scanner: object) {
  const [session] = useState(() => (recordsScanEvals() ? new ScanEvalSession(game) : undefined))
  const scannerState = JSON.stringify(scanner)
  useEffect(() => session?.log("scanner", JSON.parse(scannerState)), [session, scannerState])
  useEffect(() => session?.noteCards(cards), [session, cards])
  useEffect(() => () => session?.finish(), [session])
  return session
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function videosClosed(directory: Directory) {
  const giveUpAt = Date.now() + VIDEO_CLOSE_WAIT_MS
  const stillWriting = () => directory.list().some(({ name }) => name.endsWith(".part"))
  while (stillWriting() && Date.now() < giveUpAt) await delay(250)
}

async function zipSession(root: Directory, session: Directory) {
  await videosClosed(session)
  const partial = new File(Paths.cache, `${session.name}.zip`)
  await zipDirectory(session.uri, partial.uri)
  await partial.move(new File(root, `${session.name}.zip`), { overwrite: true })
  session.delete()
}

async function zipEverySession() {
  const root = evalsRoot()
  if (!root.exists) return []
  for (const entry of root.list()) {
    if (!(entry instanceof Directory) || openSessions.has(entry.name)) continue
    await zipSession(root, entry).catch(() => undefined)
  }
  return root
    .list()
    .filter((entry): entry is File => entry instanceof File && entry.name.endsWith(".zip"))
}

let zipping: Promise<File[]> | undefined

function zipFinishedSessions() {
  zipping ??= zipEverySession().finally(() => (zipping = undefined))
  return zipping
}

let sending: { abort: AbortController; sentBytes: number; seenBytes: number } | undefined

export async function sendScanEvals() {
  const { sendTo } = scanEvalSettings()
  if (sending || !recordsScanEvals()) return
  const run = { abort: new AbortController(), sentBytes: 0, seenBytes: -1 }
  sending = run
  try {
    for (;;) {
      const [zip] = await zipFinishedSessions()
      if (!zip || !sendTo) return
      const { status } = await zip.upload(`${sendTo.replace(/\/+$/, "")}/${zip.name}`, {
        httpMethod: "PUT",
        signal: run.abort.signal,
        onProgress: ({ bytesSent }) => (run.sentBytes = bytesSent),
      })
      if (status < 200 || status >= 300) return
      zip.delete()
    }
  } catch {
    return
  } finally {
    if (sending === run) sending = undefined
  }
}

/** why: iOS can hold an upload for hours after the server was out of reach, so one that has stopped moving starts over. */
function restartStalledSend() {
  if (sending) {
    if (sending.sentBytes !== sending.seenBytes) {
      sending.seenBytes = sending.sentBytes
      return
    }
    sending.abort.abort()
    sending = undefined
  }
  void sendScanEvals()
}

export function useScanEvalSending() {
  useEffect(() => {
    if (Platform.OS === "web") return
    void sendScanEvals()
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") restartStalledSend()
    })
    return () => subscription.remove()
  }, [])
}

export const waitingScanEvals = zipFinishedSessions

export async function shareScanEval(zip: File) {
  if (Platform.OS === "ios") {
    await Share.share({ url: zip.uri })
    return
  }
  const { shareAsync } = await import("expo-sharing")
  await shareAsync(zip.uri, { mimeType: "application/zip" })
}
