import { makeConvexTest } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import riotRiftbound from "./lib/games/fixtures/riotRiftbound.json"
import { normalizeRiotRiftboundCards } from "./lib/games/riftbound"
import { checkCardFilters } from "../workers/ygo-image-mirror/sync/cardFilterCheck"

const cards = normalizeRiotRiftboundCards(riotRiftbound)
const game = "riftbound"

async function syncedCatalog() {
  const t = makeConvexTest()
  await t.mutation(internal.cardCatalog.writeDatasetBatch, {
    game,
    version: "v1",
    offset: 0,
    cards,
  })
  const read = (storedVersion?: string, cursor: string | null = null) =>
    t.query(api.cardCatalog.localCards, { game, storedVersion, cursor })
  const finish = () =>
    t.mutation(internal.cardCatalog.sweepDatasetBatch, {
      game,
      version: "v1",
      total: cards.length,
      cursor: null,
      cardKeys: cards.map((card) => JSON.stringify([card.identityNamespace, card.cardId])),
    })
  return { t, read, finish }
}

it("gives the phone every Riftbound card with its keywords once the catalog has synced", async () => {
  const { read, finish } = await syncedCatalog()
  await expect(read()).resolves.toEqual({ status: "unavailable" })
  await finish()

  const page = await read()
  if (page.status !== "page") throw new Error(page.status)
  expect(page).toMatchObject({ version: "v1", cursor: null })
  expect(page.cards).toHaveLength(cards.length)
  const facets = page.cards.flatMap((card) => card.facets ?? [])
  expect(facets.join()).toContain('"key":"domains"')
  expect(facets.join()).toContain("The Void")
  const keywords = page.cards.flatMap((card) => card.keywords?.split("\n") ?? [])
  expect(keywords).toEqual(expect.arrayContaining(["Reaction", "Tank", "Level"]))

  // why: fifteen recorded cards can't fill every option, but each filter must read a value and offer all it reads.
  const { unmatched, uncovered } = checkCardFilters(game, page.cards)
  expect(uncovered).toEqual([])
  expect(unmatched.filter((option) => !option.includes(":"))).toEqual([])

  await expect(read("v1")).resolves.toEqual({ status: "unchanged" })
})

it("leaves out card images while Riftbound's images are switched off", async () => {
  const { t, read, finish } = await syncedCatalog()
  await finish()
  await t.run(async (ctx) => {
    await ctx.db.insert("integrationOverrides", {
      game,
      capability: "images",
      release: "disabled",
      updatedAt: 0,
    })
  })
  const page = await read("v1")
  if (page.status !== "page") throw new Error(page.status)
  expect(page.cards.length).toBeGreaterThan(0)
  expect(page.cards.every((card) => !card.imageUrl && !card.smallImageUrl)).toBe(true)
})
