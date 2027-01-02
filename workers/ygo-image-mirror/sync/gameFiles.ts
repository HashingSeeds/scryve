import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { gzipSync } from "node:zlib"

import { upload } from "./mtgDataset"
import {
  gameFilePath,
  type GameFilesFolder,
  type GameFilesManifest,
  gameFilesManifestPath,
} from "../../../convex/lib/gameFiles"

import { mirrorOrigin } from "./index"

export type PublishOptions = {
  mirrorBaseUrl: string
  mirrorToken: string
  dryRun?: boolean
  fetch?: typeof fetch
  report?: (entry: Record<string, unknown>) => void
}

export const fileId = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex").slice(0, 32)

export async function publishGameFiles(
  folder: GameFilesFolder,
  paths: { model: string; coreMl?: string; games: Readonly<Record<string, string>> },
  options: PublishOptions,
) {
  const fetcher = options.fetch ?? fetch
  const report = options.report ?? ((entry) => console.log(JSON.stringify(entry)))
  const read = async (path: string) => {
    const bytes = await readFile(path)
    return { path, id: fileId(bytes), bytes: bytes.byteLength, gzip: gzipSync(bytes, { level: 9 }) }
  }
  const model = await read(paths.model)
  const coreMl = paths.coreMl === undefined ? undefined : await read(paths.coreMl)
  const games = await Promise.all(
    Object.entries(paths.games).map(async ([game, path]) => ({ game, file: await read(path) })),
  )
  const entry = ({ id, bytes }: typeof model) => ({ id, bytes })
  const manifest: GameFilesManifest = {
    model: entry(model),
    ...(coreMl ? { coreMl: entry(coreMl) } : {}),
    games: Object.fromEntries(games.map(({ game, file }) => [game, entry(file)])),
  }
  const files = [model, ...(coreMl ? [coreMl] : []), ...games.map(({ file }) => file)]
  for (const { path, id, bytes, gzip } of files)
    report({ event: "game_file_built", path, id, bytes, gzipBytes: gzip.byteLength })
  if (options.dryRun) return manifest
  if (!options.mirrorToken) throw new Error("YGO_MIRROR_TOKEN is required")

  const origin = mirrorOrigin(options.mirrorBaseUrl)
  const send = (to: string, gzip: Buffer) =>
    upload(fetcher, { origin, token: options.mirrorToken, path: to, gzip })
  for (const { path, id, gzip } of files) {
    const to = gameFilePath(folder, id)
    const stored = await fetcher(`${origin}${to}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(30_000),
    })
    if (stored.ok) continue
    await send(to, gzip)
    report({ event: "game_file_uploaded", path, id })
  }
  await send(gameFilesManifestPath(folder), gzipSync(JSON.stringify(manifest)))
  report({ event: "game_files_published", folder, ...manifest })
  return manifest
}
