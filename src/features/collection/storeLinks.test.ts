import { storage } from "@/utils/storage"

import {
  affiliateLinksEnabled,
  cardKingdomBuilderUrl,
  cardKingdomCardUrl,
  manaPoolDeckUrl,
  setAffiliateLinksEnabled,
  tcgplayerCardUrl,
  tcgplayerMassEntryUrl,
} from "./storeLinks"

describe("store links", () => {
  const originalTcg = process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL
  const originalCk = process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER

  beforeEach(() => {
    storage.clearAll()
    delete process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL
    delete process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER
  })

  afterAll(() => {
    if (originalTcg === undefined) delete process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL
    else process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL = originalTcg
    if (originalCk === undefined) delete process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER
    else process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER = originalCk
  })

  it("builds plain links when no affiliate env vars are configured", () => {
    expect(tcgplayerCardUrl({ name: "Sol Ring", tcgplayerId: 12345 })).toBe(
      "https://www.tcgplayer.com/product/12345",
    )
    expect(tcgplayerCardUrl({ name: "Sol Ring", setCode: "cmm" })).toContain(
      "https://www.tcgplayer.com/search/magic/product?",
    )
    expect(cardKingdomCardUrl({ name: "Sol Ring" })).toContain(
      "https://www.cardkingdom.com/catalog/search",
    )
    expect(cardKingdomCardUrl({ name: "Sol Ring" }, { buylist: true })).toContain(
      "https://www.cardkingdom.com/purchasing/mtg_singles",
    )
  })

  it("applies affiliate tags when configured and strips them when opted out", () => {
    process.env.EXPO_PUBLIC_TCGPLAYER_AFFILIATE_URL =
      "https://partner.tcgplayer.com/c/1234/5678?u={url}"
    process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER = "scryve"

    expect(affiliateLinksEnabled()).toBe(true)
    expect(tcgplayerCardUrl({ name: "Sol Ring", tcgplayerId: 42 })).toBe(
      `https://partner.tcgplayer.com/c/1234/5678?u=${encodeURIComponent("https://www.tcgplayer.com/product/42")}`,
    )
    expect(cardKingdomCardUrl({ name: "Sol Ring" })).toContain("&partner=scryve")

    setAffiliateLinksEnabled(false)
    expect(affiliateLinksEnabled()).toBe(false)
    expect(tcgplayerCardUrl({ name: "Sol Ring", tcgplayerId: 42 })).toBe(
      "https://www.tcgplayer.com/product/42",
    )
    expect(cardKingdomCardUrl({ name: "Sol Ring" })).not.toContain("partner=")
  })

  it("builds a Mana Pool deck link that opens on exact printings, with names in UTF-8", () => {
    const url = new URL(
      manaPoolDeckUrl([
        { name: "Adéwalé, Breaker of Chains", setCode: "acr", collectorNumber: "136", quantity: 1 },
        { name: "AWOL", setCode: "unh", collectorNumber: "2★", quantity: 4 },
      ]),
    )
    expect(url.origin + url.pathname).toBe("https://manapool.com/add-deck")
    expect(url.searchParams.get("samePrintings")).toBe("1")
    expect(url.searchParams.get("deck")).toMatch(/^[\w-]+$/)
    expect(Buffer.from(url.searchParams.get("deck") ?? "", "base64url").toString("utf8")).toBe(
      "1 Adéwalé, Breaker of Chains (ACR) 136\n4 AWOL (UNH) 2★",
    )
  })

  it("builds a Card Kingdom builder link, with the partner tag when on", () => {
    process.env.EXPO_PUBLIC_CARDKINGDOM_PARTNER = "scryve"
    const url = new URL(
      cardKingdomBuilderUrl([
        { name: "Delver of Secrets", quantity: 2 },
        { name: "Sol Ring", setCode: "cmm" },
      ]),
    )
    expect(url.origin + url.pathname).toBe("https://www.cardkingdom.com/builder")
    expect(url.searchParams.get("c")).toBe("2 Delver of Secrets\n1 Sol Ring")
    expect(url.searchParams.get("partner")).toBe("scryve")

    setAffiliateLinksEnabled(false)
    expect(new URL(cardKingdomBuilderUrl([{ name: "Sol Ring" }])).searchParams.has("partner")).toBe(
      false,
    )
  })

  it("builds TCGplayer mass entry links from product ids, and names without set codes otherwise", () => {
    const url = tcgplayerMassEntryUrl([
      { name: "Ms. Bumbleflower", tcgplayerId: 558384, quantity: 1 },
      { name: "Swamp", setCode: "mdd", quantity: 8 },
    ])
    expect(url).toBe(
      `https://www.tcgplayer.com/massentry?productline=Magic&c=${encodeURIComponent(
        "1-558384||8 Swamp",
      )}`,
    )
  })

  it("uses each game's TCGplayer product line and search slug", () => {
    expect(
      tcgplayerMassEntryUrl([{ name: "Charizard ex", tcgplayerId: 509879, quantity: 2 }], {
        game: "pokemon",
      }),
    ).toBe(
      `https://www.tcgplayer.com/massentry?productline=Pokemon&c=${encodeURIComponent("2-509879")}`,
    )
    expect(
      tcgplayerMassEntryUrl(
        [{ name: "Ash Blossom & Joyous Spring", tcgplayerId: 524424, quantity: 3 }],
        {
          game: "ygo",
        },
      ),
    ).toBe(
      `https://www.tcgplayer.com/massentry?productline=YuGiOh&c=${encodeURIComponent("3-524424")}`,
    )
    expect(
      tcgplayerMassEntryUrl([{ name: "Monkey.D.Luffy", tcgplayerId: 541053, quantity: 1 }], {
        game: "onepiece",
      }),
    ).toBe(
      `https://www.tcgplayer.com/massentry?productline=${encodeURIComponent("One Piece Card Game")}&c=${encodeURIComponent("1-541053")}`,
    )
    expect(tcgplayerCardUrl({ name: "Charizard ex" }, { game: "pokemon" })).toContain(
      "https://www.tcgplayer.com/search/pokemon/product?productLineName=pokemon&q=",
    )
    expect(tcgplayerCardUrl({ name: "Dark Magician" }, { game: "ygo" })).toContain(
      "https://www.tcgplayer.com/search/yugioh/product?productLineName=yugioh&q=",
    )
  })
})
