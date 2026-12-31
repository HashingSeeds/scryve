import { spawnSync } from "node:child_process"
import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

import { fileId } from "./gameFiles"
import { buildCards } from "./scanModel"
import { GAME_FILE_FOLDERS, gameFilesManifestPath } from "../../../convex/lib/gameFiles"

jest.mock("node:child_process", () => ({ spawnSync: jest.fn() }))

const ID = "a".repeat(32)
const PRINTINGS = {
  version: "1",
  sets: { s: "Set" },
  rows: Array.from({ length: 100 }, (_, i) => [
    `p${i}`,
    `c${i}`,
    `Card ${i}`,
    "s",
    `${i}`,
    "c",
    1,
    0,
    "",
  ]),
}
const currentModel = fileId(
  readFileSync(path.resolve(__dirname, "../../../scripts/scan-model/scan-model.tflite")),
)
const spawned = jest.mocked(spawnSync)

function build({ model, failed = 0, fresh }: { model: string; failed?: number; fresh?: boolean }) {
  spawned.mockReset()
  spawned.mockReturnValue({
    status: 0,
    stdout: JSON.stringify({
      wanted: 100,
      printings: 100,
      pictures: 100,
      added: 0,
      absent: 0,
      failed,
    }),
  } as ReturnType<typeof spawnSync>)
  const file = { id: ID, bytes: 1 }
  jest.spyOn(console, "log").mockImplementation(() => {})
  jest.spyOn(global, "fetch").mockImplementation(async (url) => {
    const { pathname } = new URL(String(url))
    if (pathname === gameFilesManifestPath(GAME_FILE_FOLDERS.scanModel))
      return Response.json({ model: { id: model, bytes: 1 }, games: { mtg: file } })
    if (pathname.endsWith("/manifest.json"))
      return Response.json({ printings: ID, prices: ID, pricesAsOf: 1 })
    return pathname.endsWith(".bin") ? new Response("cards") : Response.json(PRINTINGS)
  })
  return buildCards(
    "https://mirror.example",
    mkdtempSync(path.join(tmpdir(), "scan-model-")),
    fresh,
  )
}
const previousForMagic = () => {
  const [, , options] = spawned.mock.calls[0]
  return (JSON.parse(String(options?.input)) as { previous: string | null }).previous
}

afterEach(() => jest.restoreAllMocks())

it("reuses published pictures only when the same model made them", async () => {
  await build({ model: currentModel })
  expect(previousForMagic()).toContain("mtg.previous")
  await build({ model: "b".repeat(32) })
  expect(previousForMagic()).toBeNull()
  await build({ model: currentModel, fresh: true })
  expect(previousForMagic()).toBeNull()
})

it("refuses to publish when too many pictures can't be reached", async () => {
  await expect(build({ model: currentModel, failed: 2 })).resolves.toHaveProperty("mtg")
  await expect(build({ model: currentModel, failed: 3 })).rejects.toThrow("could not be reached")
})
