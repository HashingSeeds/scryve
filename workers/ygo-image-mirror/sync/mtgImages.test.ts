import { mkdtemp, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { downloadMtgImages } from "./mtgImages"
import { MTG_PRINTINGS_URL } from "../../../convex/lib/cardPricing"

const row = (id: string) => [
  id,
  `ora-${id}`,
  id,
  "cmm",
  "1",
  "c",
  1,
  0,
  `https://cards.scryfall.io/normal/front/a/b/${id}.jpg?7`,
]

it("downloads only images we have no copy of, and leaves failures for the next run", async () => {
  const outDir = await mkdtemp(join(tmpdir(), "mtg-images-"))
  const requested: string[] = []
  const totals = await downloadMtgImages({
    outDir,
    copied: ["grid/front/a/b/kept-7.webp", "thumb/front/a/b/kept-7.webp"],
    fetch: async (input) => {
      const url = String(input)
      if (url === MTG_PRINTINGS_URL)
        return Response.json({
          version: "1",
          sets: {},
          rows: [row("kept"), row("new")],
        })
      requested.push(url)
      return url.includes("/thumb/")
        ? new Response(null, { status: 503 })
        : new Response("webp", { headers: { "content-type": "image/webp" } })
    },
  })
  const saved = await readdir(join(outDir, "grid/front/a/b"))
  await rm(outDir, { recursive: true })

  expect(requested.sort()).toEqual([
    "https://cards.scryfall.io/grid/front/a/b/new.webp?7",
    "https://cards.scryfall.io/thumb/front/a/b/new.webp?7",
  ])
  expect(saved).toEqual(["new-7.webp"])
  expect(totals).toEqual({ missing: 2, downloaded: 1, failed: 1 })
})
