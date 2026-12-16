import {
  buildGundamPrintingsAndPrices,
  syncGundamPrintingsAndPrices,
} from "./gundamPrintingsAndPrices"
import { decodeMtgPrintingsPack } from "../../../convex/lib/cardPricing"

function product(
  productId: number,
  name: string,
  number: string,
  rarity: string,
  withImage = true,
) {
  return {
    productId,
    name,
    imageUrl: withImage ? `https://images.example/${productId}.jpg` : undefined,
    extendedData: [
      { name: "Number", value: number },
      { name: "Rarity", value: rarity },
    ],
  }
}

it("keeps Gundam names, finishes, and each same-code printing across TCGCSV groups", async () => {
  const responses: Record<string, unknown[]> = {
    "groups": [
      { groupId: 1, name: "Gundam Promotional Cards", abbreviation: "GCG-PR" },
      { groupId: 2, name: "Edition Beta", abbreviation: "GD01_b" },
      { groupId: 3, name: "Newtype Rising", abbreviation: "GD01" },
    ],
    "1/products": [product(101, "Altron Gundam (EW) (Launch Event)", "GD01-031", "LR++")],
    "1/prices": [{ productId: 101, subTypeName: "Holofoil", marketPrice: 12.5 }],
    "2/products": [
      product(201, "Altron Gundam (EW) (LR+)", "GD01-031", "LR+"),
      product(202, "Resource (R-001)", "R-001", "Common", false),
      product(203, "EX Resource", "EXR-001", "Rare"),
    ],
    "2/prices": [{ productId: 201, subTypeName: "Holofoil", marketPrice: null }],
    "3/products": [
      product(301, "Altron Gundam (EW) (GD01-031)", "GD01-031", "Legend Rare"),
      product(302, "Resource (C+)", "R-001", "C+"),
      product(303, "EX Base", "EXB-001", "Uncommon"),
      product(304, "EX Resource (C+)", "EXR-001", "C+"),
      { productId: 999, name: "Newtype Rising Booster Box", extendedData: [] },
    ],
    "3/prices": [
      { productId: 301, subTypeName: "Normal", marketPrice: 1.25 },
      { productId: 301, subTypeName: "Holofoil", midPrice: 5.5 },
      { productId: 301, subTypeName: "Unexpected", marketPrice: 99 },
      { productId: 999, subTypeName: "Normal", marketPrice: 100 },
    ],
  }
  const fetcher: typeof fetch = async (input) => {
    const url = String(input)
    const base = "https://tcgcsv.com/tcgplayer/86/"
    expect(url.startsWith(base)).toBe(true)
    const results = responses[url.slice(base.length)]
    return results ? Response.json({ results }) : new Response(null, { status: 404 })
  }
  const readArtHash = jest.fn(async (imageUrl: string) => {
    if (imageUrl.endsWith("/304.jpg")) return undefined
    return "0c0c88b024267650"
  })
  const { printingsPack, pricesPack } = await buildGundamPrintingsAndPrices(
    fetcher,
    undefined,
    readArtHash,
  )
  const { printings } = decodeMtgPrintingsPack(printingsPack)

  expect(
    printings.filter((printing) => printing.artHash).map(({ printingId }) => printingId),
  ).toEqual(["tcg:101", "tcg:201", "tcg:301"])
  expect(readArtHash).toHaveBeenCalledTimes(5)
  expect(printings.map(({ name, rarity, variant }) => [name, rarity, variant])).toEqual([
    ["Altron Gundam (EW)", "mythic", "Launch Event"],
    ["Altron Gundam (EW)", "mythic", "LR+ Edition Beta"],
    ["Resource", "common", "Edition Beta"],
    ["EX Resource", "rare", "Edition Beta"],
    ["Altron Gundam (EW)", "mythic", undefined],
    ["Resource", "common", "C+"],
    ["EX Base", "uncommon", undefined],
    ["EX Resource", "common", "C+"],
  ])
  expect(printings.find((row) => row.printingId === "tcg:101")).toMatchObject({
    cardId: "GD01-031",
    collectorNumber: "GD01-031",
    setCode: "gd01",
    setName: "Newtype Rising",
    finishes: ["foil"],
  })
  expect(printings.find((row) => row.printingId === "tcg:201")?.finishes).toEqual(["foil"])
  expect(pricesPack.prices).toEqual({ "tcg:101": [null, 1250], "tcg:301": [125, 550] })
})

it("refuses to publish when every parallel image is unavailable", async () => {
  const responses: Record<string, unknown[]> = {
    "groups": [{ groupId: 1, name: "Starter Deck", abbreviation: "ST07" }],
    "1/products": [1, 2].map((id) => product(id, "Armed Intervention", "ST07-013", "C")),
    "1/prices": [1, 2].map((productId) => ({ productId, subTypeName: "Normal", marketPrice: 1 })),
  }
  const uploads: string[] = []
  await expect(
    syncGundamPrintingsAndPrices({
      mirrorBaseUrl: "https://mirror.example",
      mirrorToken: "test",
      minPrintings: 2,
      minPrices: 2,
      fetch: async (input) => {
        const url = String(input)
        if (url.startsWith("https://mirror.example")) uploads.push(url)
        const results = responses[url.replace("https://tcgcsv.com/tcgplayer/86/", "")]
        return results ? Response.json({ results }) : new Response(null, { status: 503 })
      },
    }),
  ).rejects.toThrow("No art hashes")
  expect(uploads).toEqual([])
})
