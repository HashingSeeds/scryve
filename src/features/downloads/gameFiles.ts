import { useSyncExternalStore } from "react"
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

/** why: `games` only grows, so switching games never throws away a file; `installed` lists just the files on this phone. */
type Saved = { games?: readonly string[]; installed?: GameFilesManifest }

type GameFilesOptions = {
  key: string
  published: GameFilesFolder
  // why: undefined where nothing on this phone can read the files, which turns every call into a no-op.
  folder: string | undefined
  gamesPlayed?: () => readonly string[]
}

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
  let running: AbortController | undefined
  let checked = { at: 0, games: 0 }
  let attempts = 0
  const listeners = new Set<() => void>()

  function remember(next: Saved) {
    saved = next
    save(key, next)
    for (const listener of listeners) listener()
  }

  function clearFolder(except: readonly GameFile[] = []) {
    const kept = new Set(except.map(({ id }) => `${id}.bin`))
    for (const entry of new Directory(folder!).list()) if (!kept.has(entry.name)) entry.delete()
  }

  async function install(games: readonly string[], signal: AbortSignal) {
    const response = await fetch(`${HOST}${gameFilesManifestPath(published)}`, { signal })
    if (!response.ok) throw new Error(`Game files are unavailable (${response.status})`)
    const latest = decodeGameFilesManifest(await response.json())
    const used = Object.entries(latest.games).filter(([game]) => games.includes(game))
    // why: the model does nothing without a game's file.
    if (used.length === 0) return
    const manifest = { ...latest, games: Object.fromEntries(used) }
    for (const file of gameFilesIn(manifest)) {
      if (isDownloaded(file)) continue
      // why: a cancelled download can still be writing when the next one starts, so each gets its own file.
      const partial = new File(folder!, `${file.id}-${++attempts}.part`)
      try {
        await File.createDownloadTask(`${HOST}${gameFilePath(published, file.id)}`, partial, {
          signal,
          // why: iPhones would otherwise finish it in the background, even after leaving Wi-Fi.
          sessionType: "foreground",
        }).downloadAsync()
        signal.throwIfAborted()
        if (partial.size !== file.bytes) throw new Error("Game file download was cut short")
        // why: with no wait after the check above, clearing the folder can't have this file land in it afterwards.
        partial.moveSync(fileFor(file))
      } catch (error) {
        if (partial.exists) partial.delete()
        throw error
      }
    }
    signal.throwIfAborted()
    remember({ ...saved, installed: manifest })
    clearFolder(gameFilesIn(manifest))
  }

  function addGames(games: readonly string[]) {
    const all = [...new Set([...(saved.games ?? []), ...games])]
    if (all.length !== (saved.games?.length ?? 0)) remember({ ...saved, games: all })
  }

  function stop() {
    running?.abort()
    running = undefined
  }

  /** why: a closed app loses its download, so each launch and return picks up at the first file still missing. It also looks for newer files once a day, and the installed set keeps working until all of the new one is here. */
  function sync() {
    if (!folder) return
    if (gamesPlayed) addGames(gamesPlayed())
    const games = saved.games ?? []
    if (!allowed || running || games.length === 0) return
    if (checked.games === games.length && Date.now() - checked.at < RECHECK_MS) return
    const mine = new AbortController()
    running = mine
    install(games, mine.signal).then(
      () => {
        if (running !== mine) return
        running = undefined
        checked = { at: Date.now(), games: games.length }
        // why: a game opened during the download still needs its file.
        sync()
      },
      () => {
        if (running === mine) running = undefined
      },
    )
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
  return {
    supported: folder !== undefined,
    sync,
    allow(next: boolean) {
      allowed = next
      if (allowed) sync()
      else stop()
    },
    opened(game: string) {
      if (!folder) return
      addGames([game])
      sync()
    },
    installed,
    useInstalled: () => useSyncExternalStore(subscribe, installed),
    uris({ model, games }: GameFilesManifest, game: string) {
      const file = games[game]
      return file && { model: fileFor(model).uri, file: fileFor(file).uri }
    },
  }
}
