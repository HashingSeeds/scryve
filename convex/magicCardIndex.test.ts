import { makeConvexTest } from "../test/convexTest"
import { internal } from "./_generated/api"
import { parseMagicIndexDataset } from "./lib/magicIndex"

const card = (name: string, overrides: Record<string, unknown> = {}) => ({
  name,
  manaValue: 1,
  typeLine: "Artifact",
  colorIdentity: "",
  legalFormats: ["commander"],
  ...overrides,
})

describe("Magic card index", () => {
  it("parses and dedupes a dataset payload", () => {
    const parsed = parseMagicIndexDataset({
      version: "v1",
      cards: [
        card("Sol Ring"),
        { name: "", manaValue: 0 },
        card("Lightning Bolt", {
          manaValue: 1,
          typeLine: "Instant",
          colorIdentity: "R",
          legalFormats: ["modern", "modern"],
        }),
      ],
    })
    expect(parsed).not.toBeNull()
    expect(parsed?.version).toBe("v1")
    expect(parsed?.cards).toEqual([
      expect.objectContaining({
        name: "Lightning Bolt",
        colorIdentity: "R",
        legalFormats: ["modern"],
      }),
      expect.objectContaining({ name: "Sol Ring" }),
    ])
    expect(parseMagicIndexDataset({ version: "v1" })).toBeNull()
  })

  it("writes a version, sweeps stale cards, and replaces them on the next version", async () => {
    const t = makeConvexTest()
    expect(
      await t.mutation(internal.magicCardIndex.writeDatasetBatch, {
        version: "v1",
        offset: 0,
        cards: [card("Sol Ring"), card("Lightning Bolt", { colorIdentity: "R" })],
      }),
    ).toBe(2)
    expect(
      await t.mutation(internal.magicCardIndex.sweepDatasetBatch, {
        version: "v1",
        total: 2,
        cursor: null,
      }),
    ).toEqual({ cursor: null })
    expect(await t.query(internal.magicCardIndex.datasetSync, {})).toMatchObject({ version: "v1" })

    expect(
      await t.mutation(internal.magicCardIndex.writeDatasetBatch, {
        version: "v2",
        storedVersion: "v1",
        offset: 0,
        cards: [card("Sol Ring", { manaValue: 2 }), card("Opt", { typeLine: "Instant" })],
      }),
    ).toBe(2)
    await t.mutation(internal.magicCardIndex.sweepDatasetBatch, {
      version: "v2",
      total: 2,
      cursor: null,
    })
    const rows = await t.run((ctx) => ctx.db.query("magicCardIndex").collect())
    expect(rows.map((row) => [row.name, row.manaValue, row.version]).sort()).toEqual([
      ["Opt", 1, "v2"],
      ["Sol Ring", 2, "v2"],
    ])
    expect(await t.query(internal.magicCardIndex.datasetSync, {})).toMatchObject({ version: "v2" })
  })
})
