import path from "node:path"
import { pathToFileURL } from "node:url"

import { publishGameFiles, type PublishOptions } from "./gameFiles"
import { GAME_FILE_FOLDERS } from "../../../convex/lib/gameFiles"

const FILES = path.resolve(__dirname, "../../../scripts/rules-search/files")
const GAMES = ["mtg", "fab"] as const

export function publishRulesSearch({
  folder = FILES,
  ...options
}: PublishOptions & { folder?: string }) {
  return publishGameFiles(
    GAME_FILE_FOLDERS.rulesSearch,
    {
      model: path.join(folder, "search-encoder.tflite"),
      games: Object.fromEntries(GAMES.map((game) => [game, path.join(folder, `${game}.vectors`)])),
    },
    options,
  )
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
