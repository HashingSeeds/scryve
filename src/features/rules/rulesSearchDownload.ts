import { useSyncExternalStore } from "react"
import { Directory, File } from "expo-file-system"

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

export const RULES_SEARCH_MEGABYTES = 16
export const rulesSearchSupported = ruleEncoder !== null
/** why: only these games have published rules files; the key is each one's rules cache key. */
export const RULES_SEARCH_GAMES: Readonly<Record<string, string>> = {
  "scryve.rules": "mtg",
  "scryve.rules.fab": "fab",
}
export const hasRulesSearch = (game: string | undefined) =>
  Object.values(RULES_SEARCH_GAMES).some((each) => each === game)

type Saved = { wanted?: boolean; installed?: RulesSearchManifest }

export type RulesSearch =
  | { status: "unasked" | "off" | "failed" }
  | { status: "downloading"; share: number }
  | { status: "ready"; installed: RulesSearchManifest }

const fileFor = ({ id }: RulesSearchFile) => new File(ruleEncoder!.folder, `${id}.bin`)
const isDownloaded = (file: RulesSearchFile) => {
  const local = fileFor(file)
  return local.exists && local.size === file.bytes
}

function read(): Saved {
  const value = load(KEY)
  if (!ruleEncoder || typeof value !== "object" || value === null) return {}
  const { wanted, installed } = value as Saved
  try {
    const manifest = decodeRulesSearchManifest(installed)
    // why: a phone restored from a backup remembers the download without having the files.
    if (rulesSearchFiles(manifest).every(isDownloaded)) return { wanted, installed: manifest }
  } catch {}
  return { wanted }
}

let saved = read()
let running: { controller: AbortController; share: number } | undefined
let checkedAt = 0
let attempts = 0
let current = describe()
const listeners = new Set<() => void>()

function describe(): RulesSearch {
  if (!saved.wanted) return { status: saved.wanted === undefined ? "unasked" : "off" }
  if (saved.installed) return { status: "ready", installed: saved.installed }
  return running ? { status: "downloading", share: running.share } : { status: "failed" }
}

function notify() {
  current = describe()
  for (const listener of listeners) listener()
}

function remember(next: Saved) {
  saved = next
  save(KEY, next)
  notify()
}

function clearFolder(except: readonly RulesSearchFile[] = []) {
  const kept = new Set(except.map(({ id }) => `${id}.bin`))
  for (const entry of new Directory(ruleEncoder!.folder).list())
    if (!kept.has(entry.name)) entry.delete()
}

async function install({ signal }: AbortController, onShare: (share: number) => void) {
  const response = await fetch(`${HOST}${RULES_SEARCH_MANIFEST_PATH}`, { signal })
  if (!response.ok) throw new Error(`Rules search is unavailable (${response.status})`)
  const manifest = decodeRulesSearchManifest(await response.json())
  const missing = rulesSearchFiles(manifest).filter((file) => !isDownloaded(file))
  const total = missing.reduce((sum, { bytes }) => sum + bytes, 0)
  let finished = 0
  for (const file of missing) {
    // why: a cancelled download can still be writing when the next one starts, so each gets its own file.
    const partial = new File(ruleEncoder!.folder, `${file.id}-${++attempts}.part`)
    const task = File.createDownloadTask(`${HOST}${rulesSearchFilePath(file.id)}`, partial, {
      signal,
      // why: the files travel compressed, and a platform that unpacks them on the way can't say how long the download is.
      onProgress: ({ bytesWritten, totalBytes }) =>
        onShare(
          (finished +
            file.bytes * Math.min(1, bytesWritten / (totalBytes > 0 ? totalBytes : file.bytes))) /
            total,
        ),
    })
    try {
      await task.downloadAsync()
      signal.throwIfAborted()
      if (partial.size !== file.bytes) throw new Error("Rules search download was cut short")
      // why: with no wait after the check above, Remove can't clear the folder and then have this file land in it.
      partial.moveSync(fileFor(file))
    } catch (error) {
      if (partial.exists) partial.delete()
      throw error
    }
    finished += file.bytes
  }
  signal.throwIfAborted()
  checkedAt = Date.now()
  remember({ wanted: true, installed: manifest })
  clearFolder(rulesSearchFiles(manifest))
}

/** why: a closed app loses its download, so each launch and return picks up at the first file still missing. It also looks for newer rules once a day, and the installed set keeps working until all of the new one is here. */
export function resumeRulesSearch() {
  if (!ruleEncoder || !saved.wanted || running) return
  if (saved.installed && Date.now() - checkedAt < RECHECK_MS) return
  const mine = { controller: new AbortController(), share: 0 }
  running = mine
  notify()
  install(mine.controller, (share) => {
    if (running !== mine || Math.floor(share * 100) === Math.floor(mine.share * 100)) return
    mine.share = share
    if (!saved.installed) notify()
  })
    .catch(() => {})
    .finally(() => {
      if (running !== mine) return
      running = undefined
      notify()
    })
}

export function chooseRulesSearch(wanted: boolean) {
  if (!ruleEncoder) return
  if (wanted) {
    remember({ ...saved, wanted })
    resumeRulesSearch()
    return
  }
  forget({ wanted })
}

function forget(next: Saved) {
  running?.controller.abort()
  running = undefined
  remember(next)
  clearFolder()
}

if (ruleEncoder) onStorageClear(() => forget({}))

function subscribeRulesSearch(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const rulesSearch = () => current
export const useRulesSearch = () => useSyncExternalStore(subscribeRulesSearch, rulesSearch)
export const useInstalledRulesSearch = () =>
  useSyncExternalStore(subscribeRulesSearch, () =>
    current.status === "ready" ? current.installed : undefined,
  )

export function rulesSearchUris({ model, games }: RulesSearchManifest, game: string) {
  const vectors = games[game]
  return vectors && { model: fileFor(model).uri, vectors: fileFor(vectors).uri }
}
