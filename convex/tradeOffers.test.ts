import { makeConvexTest, signedIn } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import { MAX_TRADE_OFFER_CARDS, TRADE_OFFER_LIFETIME_MS } from "./lib/tradeOffers"

const want = { name: "Sol Ring", cardId: "sol-ring", quantity: 1, finish: "nonfoil" }
const card = {
  name: "Counterspell",
  cardId: "counterspell",
  printingId: "cmr-395",
  setCode: "cmr",
  collectorNumber: "395",
  finish: "nonfoil",
  condition: "NM",
  language: "en",
  quantity: 2,
  priceCents: 269,
  imageUrl: "https://cards.scryfall.io/small/counterspell.jpg",
}
const offer = { game: "mtg", wants: [want], cards: [card] }

type Harness = ReturnType<typeof makeConvexTest>

async function open(actor: Pick<Harness, "query">, token: string) {
  const link = await actor.query(api.pullLists.resolveSharedLink, { token })
  return link.kind === "trade" ? link.trade : null
}

describe("trade offers", () => {
  const clerkSecret = process.env.CLERK_SECRET_KEY
  beforeAll(() => {
    process.env.CLERK_SECRET_KEY = "sk_test_trade_offers"
  })
  afterAll(() => {
    if (clerkSecret === undefined) delete process.env.CLERK_SECRET_KEY
    else process.env.CLERK_SECRET_KEY = clerkSecret
  })
  // why: each share schedules its expiry a week out, and a real timer that long keeps Jest from exiting.
  beforeEach(() => jest.useFakeTimers({ advanceTimers: true }))
  afterEach(() => jest.useRealTimers())

  it("shows a signed-out visitor the offer without the owner's account", async () => {
    const t = makeConvexTest()
    await expect(t.mutation(api.tradeOffers.publish, offer)).rejects.toThrow(
      "Authentication required",
    )
    const owner = await signedIn(t, "trade-owner")
    const { token } = await owner.mutation(api.tradeOffers.publish, offer)

    const shown = await open(t, token)
    expect(shown).toMatchObject({ ...offer, isOwner: false })
    expect(shown).not.toHaveProperty("ownerUserId")
    expect(await open(owner, token)).toMatchObject({ isOwner: true })
  })

  it("keeps one link per game and updates it in place", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trade-repeat")
    const first = await owner.mutation(api.tradeOffers.publish, offer)
    const again = await owner.mutation(api.tradeOffers.publish, { ...offer, wants: [] })
    const pokemon = await owner.mutation(api.tradeOffers.publish, { ...offer, game: "pokemon" })

    expect(again.token).toBe(first.token)
    expect((await open(t, first.token))?.wants).toEqual([])
    expect(pokemon.token).not.toBe(first.token)
  })

  it("expires a week after the last share, not the first", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trade-expiry")
    const { token } = await owner.mutation(api.tradeOffers.publish, offer)
    const offerId = await t.run(async (ctx) => (await ctx.db.query("tradeOffers").first())!._id)

    await t.mutation(internal.tradeOffers.expire, { offerId })
    expect(await open(t, token)).not.toBeNull()

    await t.run((ctx) => ctx.db.patch(offerId, { expiresAt: Date.now() - 1 }))
    await t.mutation(internal.tradeOffers.expire, { offerId })
    expect(await open(t, token)).toBeNull()

    const shared = await owner.mutation(api.tradeOffers.publish, offer)
    expect(shared.expiresAt - Date.now()).toBeGreaterThan(TRADE_OFFER_LIFETIME_MS - 60_000)
  })

  it("lets only the owner stop sharing", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trade-revoker")
    const stranger = await signedIn(t, "trade-stranger")
    const { token } = await owner.mutation(api.tradeOffers.publish, offer)

    await stranger.mutation(api.tradeOffers.revoke, { token })
    expect(await open(t, token)).not.toBeNull()
    await owner.mutation(api.tradeOffers.revoke, { token })
    expect(await open(t, token)).toBeNull()
  })

  it("rejects empty, oversized and malformed offers, and drops images from unknown hosts", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trade-limits")
    const publish = (change: Partial<typeof offer>) =>
      owner.mutation(api.tradeOffers.publish, { ...offer, ...change })

    await expect(publish({ wants: [], cards: [] })).rejects.toThrow("Add a card")
    await expect(publish({ game: "nope" })).rejects.toThrow("Game system is invalid")
    await expect(
      publish({ cards: Array.from({ length: MAX_TRADE_OFFER_CARDS + 1 }, () => card) }),
    ).rejects.toThrow("too many cards")
    for (const bad of [{ quantity: 0 }, { priceCents: -1 }, { name: "x".repeat(201) }])
      await expect(publish({ cards: [{ ...card, ...bad }] })).rejects.toThrow("invalid")

    for (const imageUrl of ["javascript:alert(1)", "https://tracker.example/pixel.jpg"]) {
      const { token } = await publish({ cards: [{ ...card, imageUrl }] })
      expect((await open(t, token))?.cards[0]).not.toHaveProperty("imageUrl")
    }
  })

  it("goes away with the owner's account", async () => {
    const t = makeConvexTest()
    const owner = await signedIn(t, "trade-deleted")
    const { token } = await owner.mutation(api.tradeOffers.publish, offer)
    const { requestId } = await owner.mutation(api.accountDeletion.requestCurrentAccountDeletion, {
      confirmation: "DELETE",
    })
    await t.mutation(internal.accountDeletion.processUserLinkedData, { requestId })
    expect(await t.run((ctx) => ctx.db.query("tradeOffers").collect())).toEqual([])
    expect(await open(t, token)).toBeNull()
  })
})
