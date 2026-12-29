import { useEffect, useState } from "react"
import { Alert, AppState, Platform, Share } from "react-native"
import { Directory, File, Paths } from "expo-file-system"

import { readAppInfo } from "@/features/updates/appInfo"
import { runningPrereleaseBuild } from "@/features/updates/appUpdate"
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
const FILES_CLOSE_WAIT_MS = 10_000
const STALLED_SEND_MS = 30_000
const ANSWERED = "answered"
const UNANSWERED_ZIP = "unanswered-"

export const wasAnswered = (zip: File) => !zip.name.startsWith(UNANSWERED_ZIP)
const CAPTURE = {
  videoBitsPerSecond: 12_000_000,
  videoShortSide: 1080,
  frameEveryMs: 500,
  frameQuality: 0.95,
}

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

export const scanEvalsOffered = () => canCaptureScans && runningPrereleaseBuild()

export function scanEvalSettings(): ScanEvalSettings {
  const saved = load(SETTINGS_KEY)
  return { on: false, sendTo: "", ...(saved && typeof saved === "object" ? saved : undefined) }
}

export const saveScanEvalSettings = (settings: ScanEvalSettings) => save(SETTINGS_KEY, settings)

const recordsScanEvals = () => scanEvalsOffered() && scanEvalSettings().on

const evalsRoot = () => new Directory(Paths.document, "scan-evals")

const openSessions = new Set<string>()
const recordedThisRun = new Set<string>()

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
  private stopped = false
  private onStopped?: () => void

  constructor(private readonly game: string) {
    this.directory = new Directory(evalsRoot(), `scan-eval-${this.startedAt.getTime()}`)
    this.directory.create({ intermediates: true })
    this.capture = { directory: this.directory.uri, ...CAPTURE }
    openSessions.add(this.directory.name)
    recordedThisRun.add(this.directory.name)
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
    if (this.discarded || this.stopped) return
    this.lines.push(JSON.stringify({ type, at: Date.now(), ...data }))
    if (this.lines.length >= LINES_PER_WRITE) this.writeLines()
  }

  askLabels() {
    if (!this.frames) return
    return new Promise<void>((resolve) => {
      const answer = (choose: () => void) => () => {
        choose()
        this.onStopped?.()
        resolve()
      }
      Alert.alert(
        translate("decks:cardScan.evals.title"),
        translate("decks:cardScan.evals.detail"),
        [
          {
            text: translate("decks:cardScan.evals.confirm"),
            onPress: answer(() => this.confirm()),
          },
          {
            text: translate("decks:cardScan.evals.unchecked"),
            onPress: answer(() => this.write(ANSWERED, "yes")),
          },
          {
            text: translate("decks:cardScan.evals.delete"),
            style: "destructive",
            onPress: answer(() => this.discard()),
          },
        ],
        { cancelable: false },
      )
    })
  }

  private confirm() {
    this.confirmed = true
    this.writeSession()
    this.write(ANSWERED, "yes")
  }

  private discard() {
    this.discarded = true
    if (this.directory.exists) this.directory.delete()
  }

  finish() {
    if (!openSessions.delete(this.directory.name) || this.discarded) return
    if (!this.frames) return this.discard()
    this.writeLines()
    this.writeSession()
    void sendScanEvals()
  }

  whenStopped(onStopped: () => void) {
    this.onStopped = onStopped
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
    const text = `${this.lines.join("\n")}\n`
    this.lines = []
    this.write("log.jsonl", text, { append: true })
  }

  private writeSession() {
    if (this.discarded) return
    const session = {
      game: this.game,
      startedAt: this.startedAt.toISOString(),
      confirmed: this.confirmed,
      app: readAppInfo(),
      cards: this.labels(),
    }
    this.save(() => {
      const next = new File(this.directory, "session.json.next")
      next.writeSync(JSON.stringify(session))
      next.moveSync(new File(this.directory, "session.json"), { overwrite: true })
    })
  }

  private write(name: string, text: string, options?: { append: boolean }) {
    this.save(() => new File(this.directory, name).writeSync(text, options))
  }

  private save(write: () => void) {
    try {
      write()
    } catch {
      this.stopped = true
      this.onStopped?.()
    }
  }
}

function startSession(game: string) {
  if (!recordsScanEvals()) return
  try {
    return new ScanEvalSession(game)
  } catch {
    return
  }
}

export function useScanEval(game: string, cards: readonly ScanEvalCard[], scanner: object) {
  const [session] = useState(() => startSession(game))
  const [capture, setCapture] = useState(session?.capture)
  useEffect(() => session?.whenStopped(() => setCapture(undefined)), [session])
  const scannerState = JSON.stringify(scanner)
  useEffect(() => session?.log("scanner", JSON.parse(scannerState)), [session, scannerState])
  useEffect(() => session?.noteCards(cards), [session, cards])
  useEffect(() => () => session?.finish(), [session])
  return { session, capture }
}

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function filesClosed(session: Directory) {
  if (!recordedThisRun.has(session.name)) return true
  const giveUpAt = Date.now() + FILES_CLOSE_WAIT_MS
  const stillWriting = () => session.list().some(({ name }) => name.endsWith(".part"))
  while (stillWriting() && Date.now() < giveUpAt) await delay(250)
  return !stillWriting()
}

async function zipSession(root: Directory, session: Directory) {
  if (!(await filesClosed(session))) return
  const answered = session.list().some(({ name }) => name === ANSWERED)
  const zipName = `${answered ? "" : UNANSWERED_ZIP}${session.name}.zip`
  const partial = new File(Paths.cache, zipName)
  await zipDirectory(session.uri, partial.uri)
  await partial.move(new File(root, zipName), { overwrite: true })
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

let sending: { abort: AbortController; movedAt: number } | undefined

export async function sendScanEvals() {
  const { sendTo } = scanEvalSettings()
  if (sending || !recordsScanEvals()) return
  const run = { abort: new AbortController(), movedAt: Date.now() }
  sending = run
  try {
    for (;;) {
      const zips = await zipFinishedSessions()
      const zip = zips.find(wasAnswered)
      if (!zip || !sendTo || !recordsScanEvals()) return
      run.movedAt = Date.now()
      const { status } = await zip.upload(`${sendTo.replace(/\/+$/, "")}/${zip.name}`, {
        httpMethod: "PUT",
        signal: run.abort.signal,
        onProgress: () => (run.movedAt = Date.now()),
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
    if (Date.now() - sending.movedAt < STALLED_SEND_MS) return
    sending.abort.abort()
    sending = undefined
  }
  void sendScanEvals()
}

export function useScanEvalSending() {
  useEffect(() => {
    if (Platform.OS === "web" || !scanEvalsOffered()) return
    void sendScanEvals()
    const timer = setInterval(restartStalledSend, STALLED_SEND_MS)
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") restartStalledSend()
    })
    return () => {
      clearInterval(timer)
      subscription.remove()
    }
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
