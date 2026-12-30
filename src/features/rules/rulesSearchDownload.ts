import { useSyncExternalStore } from "react"
import { Directory, File } from "expo-file-system"

import { localGameRepository } from "@/features/game/localPersistence"
import { load, onStorageClear, save } from "@/utils/storage"

import {
  decodeRulesSearchManifest,
  RULES_SEARCH_MANIFEST_PATH,
  rulesSearchFilePath,
  rulesSearchFiles,
  type RulesSearchFile,
  type RulesSearchManifest,
} from "../../../convex/lib/rulesSearchFiles"
import { ruleEncoder } from "../../../modules/rule-encoder"

const HOST = "https://ygo-images.scryve.sow.care"
const KEY = "scryve.rulesSearch.v1"
const RECHECK_MS = 86_400_000

export const rulesSearchSupported = ruleEncoder !== null

/** why: `games` only grows, so switching games never throws away a file; `installed` lists just the files on this phone. */
type Saved = { games?: readonly string[]; mobileData?: boolean; installed?: RulesSearchManifest }

const fileFor = ({ id }: RulesSearchFile) => new File(ruleEncoder!.folder, `${id}.bin`)
const isDownloaded = (file: RulesSearchFile) => {
  const local = fileFor(file)
  return local.exists && local.size === file.bytes
}

function read(): Saved {
  const value = load(KEY)
  if (!ruleEncoder || typeof value !== "object" || value === null) return {}
  const { installed, ...rest } = value as Saved
  try {
    const manifest = decodeRulesSearchManifest(installed)
    // why: a phone restored from a backup remembers the download without having the files.
    if (rulesSearchFiles(manifest).every(isDownloaded)) return { ...rest, installed: manifest }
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
  save(KEY, next)
  for (const listener of listeners) listener()
}

function clearFolder(except: readonly RulesSearchFile[] = []) {
  const kept = new Set(except.map(({ id }) => `${id}.bin`))
  for (const entry of new Directory(ruleEncoder!.folder).list())
    if (!kept.has(entry.name)) entry.delete()
}

async function install(games: readonly string[], signal: AbortSignal) {
  const response = await fetch(`${HOST}${RULES_SEARCH_MANIFEST_PATH}`, { signal })
  if (!response.ok) throw new Error(`Rules search is unavailable (${response.status})`)
  const published = decodeRulesSearchManifest(await response.json())
  const played = Object.entries(published.games).filter(([game]) => games.includes(game))
  // why: the model is most of the download, and it does nothing without a game's rules.
  if (played.length === 0) return
  const manifest = { ...published, games: Object.fromEntries(played) }
  for (const file of rulesSearchFiles(manifest)) {
    if (isDownloaded(file)) continue
    // why: a cancelled download can still be writing when the next one starts, so each gets its own file.
    const partial = new File(ruleEncoder!.folder, `${file.id}-${++attempts}.part`)
    try {
      await File.createDownloadTask(`${HOST}${rulesSearchFilePath(file.id)}`, partial, {
        signal,
        // why: iPhones would otherwise finish it in the background, even after leaving Wi-Fi.
        sessionType: "foreground",
      }).downloadAsync()
      signal.throwIfAborted()
      if (partial.size !== file.bytes) throw new Error("Rules search download was cut short")
      // why: with no wait after the check above, clearing the folder can't have this file land in it afterwards.
      partial.moveSync(fileFor(file))
    } catch (error) {
      if (partial.exists) partial.delete()
      throw error
    }
  }
  signal.throwIfAborted()
  remember({ ...saved, installed: manifest })
  clearFolder(rulesSearchFiles(manifest))
}

function addGames(games: readonly string[]) {
  const all = [...new Set([...(saved.games ?? []), ...games])]
  if (all.length !== (saved.games?.length ?? 0)) remember({ ...saved, games: all })
}

function gamesInSettings() {
  const { askWhatYouPlay, playedSystems = [], defaultSystem } = localGameRepository.loadSettings()
  // why: a new player's settings start on Magic before they say what they play.
  if (askWhatYouPlay) return []
  return defaultSystem ? [...playedSystems, defaultSystem] : playedSystems
}

function stop() {
  running?.abort()
  running = undefined
}

/** why: a closed app loses its download, so each launch and return picks up at the first file still missing. It also looks for newer rules once a day, and the installed set keeps working until all of the new one is here. */
export function syncRulesSearch() {
  if (!ruleEncoder) return
  addGames(gamesInSettings())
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
      syncRulesSearch()
    },
    () => {
      if (running === mine) running = undefined
    },
  )
}

export function allowRulesSearchDownloads(next: boolean) {
  allowed = next
  if (allowed) syncRulesSearch()
  else stop()
}

export function openedRules(game: string) {
  if (!ruleEncoder) return
  addGames([game])
  syncRulesSearch()
}

export const downloadOnMobileData = (mobileData: boolean) => remember({ ...saved, mobileData })

if (ruleEncoder)
  onStorageClear(() => {
    stop()
    checked = { at: 0, games: 0 }
    remember({})
    clearFolder()
  })

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const installedRulesSearch = () => saved.installed
export const useInstalledRulesSearch = () => useSyncExternalStore(subscribe, installedRulesSearch)
export const useDownloadsOnMobileData = () =>
  useSyncExternalStore(subscribe, () => saved.mobileData === true)

export function rulesSearchUris({ model, games }: RulesSearchManifest, game: string) {
  const vectors = games[game]
  return vectors && { model: fileFor(model).uri, vectors: fileFor(vectors).uri }
}
