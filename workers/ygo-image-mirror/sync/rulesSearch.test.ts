import { mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { publishRulesSearch } from "./rulesSearch"
import {
  RULES_SEARCH_MANIFEST_PATH,
  rulesSearchFilePath,
} from "../../../convex/lib/rulesSearchFiles"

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
  const model = rulesSearchFilePath(manifest.model.id)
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
    rulesSearchFilePath(manifest.games.mtg.id),
    rulesSearchFilePath(manifest.games.fab.id),
    RULES_SEARCH_MANIFEST_PATH,
  ])
})
