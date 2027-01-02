import { useSyncExternalStore } from "react"
import { Platform } from "react-native"
import { Directory, File } from "expo-file-system"

import { load, onStorageClear, save } from "@/utils/storage"

import {
  decodeGameFilesManifest,
  type GameFile,
  gameFilePath,
  gameFilesIn,
  type GameFilesFolder,
  type GameFilesManifest,
  gameFilesManifestPath,
} from "../../../convex/lib/gameFiles"

const HOST = "https://ygo-images.scryve.sow.care"
const RECHECK_MS = 86_400_000

type Saved = { games?: readonly string[]; installed?: GameFilesManifest }

type GameFilesOptions = {
  key: string
  published: GameFilesFolder
  folder: string | undefined
  gamesPlayed?: () => readonly string[]
}

export type GameFilesDownload =
  | { step: "idle" }
  | {
      step: "paused" | "downloading" | "failed"
      games: readonly string[]
      done: number
      total: number
    }

const IDLE: GameFilesDownload = { step: "idle" }

export const downloadedShare = ({ done, total }: { done: number; total: number }) =>
  Math.floor((done / total) * 100) / 100

export type GameFiles = ReturnType<typeof createGameFiles>

export function createGameFiles({ key, published, folder, gamesPlayed }: GameFilesOptions) {
  const fileFor = ({ id }: GameFile) => new File(folder!, `${id}.bin`)
  const isDownloaded = (file: GameFile) => {
    const local = fileFor(file)
    return local.exists && local.size === file.bytes
  }

  function read(): Saved {
    const value = load(key)
    if (!folder || typeof value !== "object" || value === null) return {}
    const { installed, ...rest } = value as Saved
    try {
      const manifest = decodeGameFilesManifest(installed)
      // why: a phone restored from a backup remembers the download without having the files.
      if (gameFilesIn(manifest).every(isDownloaded)) return { ...rest, installed: manifest }
    } catch {}
    return rest
  }

  let saved = read()
  let allowed = false
  let allowedOnce = false
  let running: AbortController | undefined
  let checked = { at: 0, games: 0 }
  let attempts = 0
  let download = IDLE
  const listeners = new Set<() => void>()

  function notify() {
    for (const listener of listeners) listener()
  }

  function remember(next: Saved) {
    saved = next
    save(key, next)
    notify()
  }

  function report(next: GameFilesDownload) {
    if (next === download) return
    download = next
    notify()
  }

  function clearFolder(except: readonly GameFile[] = []) {
    const kept = new Set(except.map(({ id }) => `${id}.bin`))
    for (const entry of new Directory(folder!).list()) if (!kept.has(entry.name)) entry.delete()
  }

  async function fetchLatest(games: readonly string[], signal?: AbortSignal) {
    const response = await fetch(`${HOST}${gameFilesManifestPath(published)}`, { signal })
    if (!response.ok) throw new Error(`Game files are unavailable (${response.status})`)
    const { coreMl, ...latest } = decodeGameFilesManifest(await response.json())
    const used = Object.entries(latest.games).filter(([game]) => games.includes(game))
    if (used.length === 0) return undefined
    const manifest: GameFilesManifest = {
      ...latest,
      ...(coreMl && Platform.OS === "ios" ? { coreMl } : {}),
      games: Object.fromEntries(used),
    }
    const missing = gameFilesIn(manifest).filter((file) => !isDownloaded(file))
    return {
      manifest,
      missing,
      games: Object.keys(manifest.games),
      total: missing.reduce((sum, { bytes }) => sum + bytes, 0),
    }
  }

  function finish(manifest: GameFilesManifest) {
    remember({ ...saved, installed: manifest })
    clearFolder(gameFilesIn(manifest))
  }

  async function install(played: readonly string[], signal: AbortSignal) {
    const latest = await fetchLatest(played, signal)
    if (!latest) return
    signal.throwIfAborted()
    const { manifest, missing, games, total } = latest
    let done = 0
    let shown = -1
    const progress = (bytes: number) => {
      const next = { step: "downloading", games, done: done + bytes, total } as const
      // why: the phone reports progress many times a second, and only a new percent changes the screen.
      const share = downloadedShare(next)
      if (signal.aborted || share === shown) return
      shown = share
      report(next)
    }
    if (total > 0) progress(0)
    for (const file of missing) {
      // why: everything works without the Core ML model, so a new install doesn't wait for it.
      if (file.id === manifest.coreMl?.id) {
        finish({ ...manifest, coreMl: undefined })
      }
      // why: a cancelled download can still be writing when the next one starts, so each gets its own file.
      const partial = new File(folder!, `${file.id}-${++attempts}.part`)
      try {
        await File.createDownloadTask(`${HOST}${gameFilePath(published, file.id)}`, partial, {
          signal,
          // why: iPhones would otherwise finish it in the background, even after leaving Wi-Fi.
          sessionType: "foreground",
          onProgress: ({ bytesWritten }) => progress(bytesWritten),
        }).downloadAsync()
        signal.throwIfAborted()
        if (partial.size !== file.bytes) throw new Error("Game file download was cut short")
        // why: with no wait after the check above, clearing the folder can't have this file land in it afterwards.
        partial.moveSync(fileFor(file))
        done += file.bytes
        progress(0)
      } catch (error) {
        if (partial.exists) partial.delete()
        throw error
      }
    }
    signal.throwIfAborted()
    finish(manifest)
  }

  function addGames(games: readonly string[]) {
    const all = [...new Set([...(saved.games ?? []), ...games])]
    if (all.length !== (saved.games?.length ?? 0)) remember({ ...saved, games: all })
  }

  function stop() {
    running?.abort()
    running = undefined
    report(IDLE)
  }

  function endOneTime() {
    if (allowedOnce) allowed = allowedOnce = false
  }

  function sync() {
    if (!folder) return
    if (gamesPlayed) addGames(gamesPlayed())
    const games = saved.games ?? []
    if (!allowed || running || games.length === 0) return
    if (checked.games === games.length && Date.now() - checked.at < RECHECK_MS) return
    const mine = new AbortController()
    running = mine
    if (download.step !== "idle") report({ ...download, step: "downloading" })
    install(games, mine.signal).then(
      () => {
        if (running !== mine) return
        running = undefined
        checked = { at: Date.now(), games: games.length }
        endOneTime()
        report(IDLE)
        sync()
      },
      () => {
        if (running !== mine) return
        running = undefined
        endOneTime()
        if (download.step === "downloading") report({ ...download, step: "failed" })
      },
    )
  }

  async function measureWaiting(game: string) {
    if (!folder || allowed) return
    addGames([game])
    const latest = await fetchLatest(saved.games ?? []).catch(() => undefined)
    if (allowed || !latest || latest.total === 0) return
    report({ step: "paused", games: latest.games, done: 0, total: latest.total })
  }

  function subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  if (folder)
    onStorageClear(() => {
      stop()
      checked = { at: 0, games: 0 }
      remember({})
      clearFolder()
    })

  const installed = () => saved.installed
  const currentDownload = () => download
  return {
    supported: folder !== undefined,
    sync,
    allow(next: boolean) {
      allowed = next
      allowedOnce = false
      if (allowed) sync()
      else stop()
    },
    downloadOnce() {
      allowedOnce ||= !allowed
      allowed = true
      checked = { at: 0, games: 0 }
      sync()
    },
    opened(game: string) {
      if (!folder) return
      addGames([game])
      sync()
    },
    installed,
    useInstalled: () => useSyncExternalStore(subscribe, installed),
    measureWaiting,
    download: currentDownload,
    useDownload: () => useSyncExternalStore(subscribe, currentDownload),
    uris({ model, coreMl, games }: GameFilesManifest, game: string) {
      const file = games[game]
      return (
        file && {
          model: fileFor(model).uri,
          ...(coreMl ? { coreMl: fileFor(coreMl).uri } : {}),
          file: fileFor(file).uri,
        }
      )
    },
  }
}
