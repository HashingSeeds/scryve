import { spawnSync } from "node:child_process"
import { mkdirSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"

import { fileId, publishGameFiles, type PublishOptions } from "./gameFiles"
import { decodeMtgPrintingsPack, printingsPackPath } from "../../../convex/lib/cardPricing"
import {
  CATALOG_MANIFEST_GAMES,
  catalogManifestPath,
  catalogPackPath,
  decodeCatalogManifest,
} from "../../../convex/lib/catalogManifest"
import {
  decodeGameFilesManifest,
  GAME_FILE_FOLDERS,
  gameFilePath,
  gameFilesManifestPath,
} from "../../../convex/lib/gameFiles"

import { mirrorOrigin } from "./index"

const SCRIPTS = path.resolve(__dirname, "../../../scripts/scan-model")
// why: iPhones run TensorFlowLiteC 2.17, which reads weights stored after the flatbuffer as empty and then never matches a card, so a new model must hold them all inside it.
const MODEL = path.join(SCRIPTS, "scan-model.tflite")
// why: the same weights, converted with coremltools. An iPhone ignores it if its answers differ from the model above, so replace both together.
const CORE_ML = path.join(SCRIPTS, "scan-model.mlmodel")
const GAMES = ["mtg", "pokemon", "ygo", "onepiece", "gundam"] as const
const MOST_FAILED_SHARE = 0.02

type Built = Record<"wanted" | "printings" | "pictures" | "added" | "absent" | "failed", number>

async function printingsPath(game: string, json: (pathname: string) => Promise<unknown>) {
  if (!CATALOG_MANIFEST_GAMES.has(game)) return printingsPackPath(game)
  const { printings } = decodeCatalogManifest(await json(catalogManifestPath(game)))
  return catalogPackPath(game, "printings", printings)
}

export async function buildCards(origin: string, folder: string, fresh = false) {
  mkdirSync(folder, { recursive: true })
  const get = async (pathname: string) => {
    const response = await fetch(`${origin}${pathname}`, { signal: AbortSignal.timeout(120_000) })
    if (response.status === 404) return undefined
    if (!response.ok) throw new Error(`${pathname} returned ${response.status}`)
    return Buffer.from(await response.arrayBuffer())
  }
  const json = async (pathname: string) => {
    const body = await get(pathname)
    if (!body) throw new Error(`${pathname} is missing`)
    return JSON.parse(body.toString("utf8")) as unknown
  }
  const published = await get(gameFilesManifestPath(GAME_FILE_FOLDERS.scanModel))
  const last = published && decodeGameFilesManifest(JSON.parse(published.toString("utf8")))
  const reusable = !fresh && last?.model.id === fileId(await readFile(MODEL)) ? last.games : {}
  const games: Record<string, string> = {}
  for (const game of GAMES) {
    const out = path.join(folder, `${game}.cards`)
    const previous = path.join(folder, `${game}.previous`)
    const known = reusable[game]
    const body = known && (await get(gameFilePath(GAME_FILE_FOLDERS.scanModel, known.id)))
    if (body) await writeFile(previous, body)
    const { printings } = decodeMtgPrintingsPack(await json(await printingsPath(game, json)))
    const { status, stdout } = spawnSync("uv", ["run", "--quiet", path.join(SCRIPTS, "cards.py")], {
      input: JSON.stringify({
        printings: printings.flatMap(({ printingId, imageUrl }) =>
          imageUrl ? [[printingId, imageUrl]] : [],
        ),
        previous: body ? previous : null,
        out,
      }),
      encoding: "utf8",
      stdio: ["pipe", "pipe", "inherit"],
    })
    if (status !== 0) throw new Error(`${game}: building card pictures failed; it needs uv`)
    const built = JSON.parse(stdout) as Built
    console.log(JSON.stringify({ event: "cards_built", game, ...built }))
    if (built.failed > built.wanted * MOST_FAILED_SHARE)
      throw new Error(`${game}: ${built.failed} pictures could not be reached`)
    games[game] = out
  }
  return games
}

async function main(options: PublishOptions) {
  const at = process.argv.indexOf("--folder")
  const folder = at > 0 ? process.argv[at + 1] : path.join(SCRIPTS, ".build")
  const games = await buildCards(
    mirrorOrigin(options.mirrorBaseUrl),
    folder,
    process.argv.includes("--fresh"),
  )
  await publishGameFiles(
    GAME_FILE_FOLDERS.scanModel,
    { model: MODEL, coreMl: CORE_ML, games },
    options,
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main({
    mirrorBaseUrl: process.env.YGO_MIRROR_BASE_URL ?? "",
    mirrorToken: process.env.YGO_MIRROR_TOKEN ?? "",
    dryRun: process.argv.includes("--dry-run"),
  }).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
}
