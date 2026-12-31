import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { publishRulesSearch } from "./rulesSearch"
import {
  GAME_FILE_FOLDERS,
  gameFilePath,
  gameFilesManifestPath,
} from "../../../convex/lib/gameFiles"

const folder = mkdtempSync(path.join(tmpdir(), "rules-search-"))
for (const name of ["search-encoder.tflite", "mtg.vectors", "fab.vectors"])
  writeFileSync(path.join(folder, name), name)

const base = {
  folder,
  mirrorBaseUrl: "https://mirror.example",
  mirrorToken: "token",
  report: () => {},
}

it("uploads only new files, and the manifest last", async () => {
  const manifest = await publishRulesSearch({ ...base, dryRun: true })
  const model = gameFilePath(GAME_FILE_FOLDERS.rulesSearch, manifest.model.id)
  const sent: string[] = []
  await publishRulesSearch({
    ...base,
    fetch: async (url, init) => {
      const { pathname } = new URL(String(url))
      if (init?.method === "HEAD")
        return new Response(null, { status: pathname === model ? 200 : 404 })
      sent.push(pathname)
      return new Response("{}")
    },
  })
  expect(sent).toEqual([
    gameFilePath(GAME_FILE_FOLDERS.rulesSearch, manifest.games.mtg.id),
    gameFilePath(GAME_FILE_FOLDERS.rulesSearch, manifest.games.fab.id),
    gameFilesManifestPath(GAME_FILE_FOLDERS.rulesSearch),
  ])
})
