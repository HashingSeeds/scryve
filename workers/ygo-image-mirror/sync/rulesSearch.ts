import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { gzipSync } from "node:zlib"

import { upload } from "./mtgDataset"
import {
  RULES_SEARCH_MANIFEST_PATH,
  rulesSearchFilePath,
  type RulesSearchManifest,
} from "../../../convex/lib/rulesSearchFiles"

import { mirrorOrigin } from "./index"

const FILES = path.resolve(__dirname, "../../../scripts/rules-search/files")
const GAMES = ["mtg", "fab"] as const

type SyncOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  folder?: string
  dryRun?: boolean
  fetch?: typeof fetch
  report?: (entry: Record<string, unknown>) => void
}

export async function publishRulesSearch(options: SyncOptions) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const read = async (name: string) => {
    const bytes = await readFile(path.join(options.folder ?? FILES, name))
    const id = createHash("sha256").update(bytes).digest("hex").slice(0, 32)
    return { name, id, bytes: bytes.byteLength, gzip: gzipSync(bytes, { level: 9 }) }
  }
  const model = await read("search-encoder.tflite")
  const games = await Promise.all(GAMES.map((game) => read(`${game}.vectors`)))
  const entry = ({ id, bytes }: typeof model) => ({ id, bytes })
  const manifest: RulesSearchManifest = {
    model: entry(model),
    games: Object.fromEntries(GAMES.map((game, at) => [game, entry(games[at])])),
  }
  const files = [model, ...games]
  for (const { name, id, bytes, gzip } of files)
    report({ event: "rules_search_built", name, id, bytes, gzipBytes: gzip.byteLength })
  if (options.dryRun) return manifest
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  const send = (to: string, gzip: Buffer) =>
    upload(fetcher, { origin, token: options.mirrorToken, path: to, gzip })
  for (const { name, id, gzip } of files) {
    const to = rulesSearchFilePath(id)
    const stored = await fetcher(`${origin}${to}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(30_000),
    })
    if (stored.ok) continue
    await send(to, gzip)
    report({ event: "rules_search_uploaded", name, id })
  }
  await send(RULES_SEARCH_MANIFEST_PATH, gzipSync(JSON.stringify(manifest)))
  report({ event: "rules_search_published", ...manifest })
  return manifest
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void publishRulesSearch({
    mirrorBaseUrl: process.env.YGO_MIRROR_BASE_URL ?? "",
    mirrorToken: process.env.YGO_MIRROR_TOKEN ?? "",
    dryRun: process.argv.includes("--dry-run"),
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
