import {
  type CatalogQualityMetrics,
  loadBaselineCatalogQuality,
  measureCatalogQuality,
  validateCatalogQuality,
} from "./catalogQuality"
import { POKEMON_SIBLING_GROUP_POLICY } from "./pokemonPrintingsAndPrices"
import type {
  MtgPricesPack,
  MtgPrintingsPack,
  MtgPrintingTuple,
} from "../../../convex/lib/cardPricing"
import { encodeFaceSignature } from "../../../src/features/decks/faceSignature"

const VALID_SIGNATURE = encodeFaceSignature([0, 1, 2, 3], [1, 5, 10, 15])!

function makeRow(
  overrides: Partial<{
    id: string
    name: string
    setCode: string
    collectorNumber: string
    finishes: number
    tcgplayerId: number
    image: string
    variant: string
    signature: string
  }> = {},
): MtgPrintingTuple {
  const id = overrides.id ?? "sv1-1"
  const row: MtgPrintingTuple = [
    id,
    id,
    overrides.name ?? "Pikachu",
    overrides.setCode ?? "sv1",
    overrides.collectorNumber ?? "1/198",
    1,
    overrides.finishes ?? 3,
    overrides.tcgplayerId ?? 1001,
    overrides.image ?? "https://assets.tcgdex.net/en/sv/sv01/1/high.webp",
    "",
  ]
  if (overrides.variant !== undefined || overrides.signature !== undefined) {
    row[10] = overrides.variant ?? ""
  }
  if (overrides.signature !== undefined) {
    row[11] = ""
    row[12] = overrides.signature
  }
  return row
}

function makeMetrics(overrides: Partial<CatalogQualityMetrics> = {}): CatalogQualityMetrics {
  return {
    printings: 29_000,
    uniquePrintingIds: 29_000,
    duplicatePrintingIds: 0,
    emptyPrintingIds: 0,
    sets: 245,
    missingSetLinks: 0,
    tcgplayerLinkedRows: 28_000,
    imageRows: 28_500,
    variantRows: 7_700,
    prices: 28_000,
    orphanPrices: 0,
    pricedPrintingRatio: 0.9655,
    zeroFinishRows: 0,
    foilRows: 10_800,
    multiFinishRows: 13_000,
    signatureRows: 8_300,
    invalidSignatureRows: 0,
    eligibleSiblingGroups: 3_900,
    eligibleSiblingRows: 10_300,
    signedSiblingGroups: 3_280,
    partialSiblingGroups: 0,
    unsignedEligibleGroups: 620,
    signedIneligibleRows: 0,
    ...overrides,
  }
}

describe("catalogQuality", () => {
  it("measures IDs, set links, prices, finishes, and sibling face signature groups", () => {
    const printingsPack: MtgPrintingsPack = {
      version: "2026-12-20T00:00:00.000Z",
      sets: { sv1: "Scarlet & Violet" },
      rows: [
        makeRow({ id: "sv1-1", tcgplayerId: 1001, signature: VALID_SIGNATURE }),
        makeRow({
          id: "tcg:2001",
          tcgplayerId: 2001,
          variant: "Prize Pack",
          signature: VALID_SIGNATURE,
        }),
        makeRow({ id: "sv1-2", name: "Raichu", collectorNumber: "2/198", finishes: 1 }),
      ],
    }
    const pricesPack: MtgPricesPack = {
      version: printingsPack.version,
      asOf: 1,
      prices: { "sv1-1": [100], "tcg:2001": [250] },
    }

    const metrics = measureCatalogQuality(printingsPack, pricesPack, POKEMON_SIBLING_GROUP_POLICY)
    expect(metrics).toMatchObject({
      printings: 3,
      uniquePrintingIds: 3,
      duplicatePrintingIds: 0,
      emptyPrintingIds: 0,
      sets: 1,
      missingSetLinks: 0,
      tcgplayerLinkedRows: 3,
      prices: 2,
      orphanPrices: 0,
      zeroFinishRows: 0,
      foilRows: 2,
      multiFinishRows: 2,
      signatureRows: 2,
      invalidSignatureRows: 0,
      eligibleSiblingGroups: 1,
      signedSiblingGroups: 1,
      partialSiblingGroups: 0,
      unsignedEligibleGroups: 0,
      signedIneligibleRows: 0,
    })
  })

  it("rejects structural corruption including duplicate IDs, missing sets, invalid signatures, and partial sibling groups", () => {
    const printingsPack: MtgPrintingsPack = {
      version: "2026-12-20T00:00:00.000Z",
      sets: { sv1: "Scarlet & Violet" },
      rows: [
        makeRow({ id: "sv1-1", tcgplayerId: 1001, signature: VALID_SIGNATURE }),
        makeRow({ id: "sv1-1", tcgplayerId: 2001, variant: "Prize Pack" }),
        makeRow({ id: "", setCode: "missing", finishes: 0, signature: "not-valid!" }),
      ],
    }
    const pricesPack: MtgPricesPack = {
      version: printingsPack.version,
      asOf: 1,
      prices: { "sv1-1": [100], "orphan-id": [50] },
    }

    const metrics = measureCatalogQuality(printingsPack, pricesPack, POKEMON_SIBLING_GROUP_POLICY)
    const report = validateCatalogQuality(
      metrics,
      { status: "first_run" },
      { minPrintings: 1, minPrices: 1 },
    )

    expect(report.ok).toBe(false)
    expect(report.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining("empty printing IDs"),
        expect.stringContaining("duplicate printing IDs"),
        expect.stringContaining("missing set codes"),
        expect.stringContaining("price entries without matching printings"),
        expect.stringContaining("no encoded finishes"),
        expect.stringContaining("invalid face signatures"),
        expect.stringContaining("inconsistent sibling groups"),
      ]),
    )
  })

  it("allows normal growth and legacy partial-group cleanup while blocking material regressions", () => {
    const baseline = {
      status: "loaded" as const,
      version: "2026-12-18T22:25:30.006Z",
      metrics: makeMetrics({
        printings: 29_382,
        sets: 246,
        signatureRows: 8_551,
        signedSiblingGroups: 3_027,
        partialSiblingGroups: 311,
      }),
    }
    const healthyNext = makeMetrics({
      printings: 29_600,
      sets: 247,
      signatureRows: 8_125,
      signedSiblingGroups: 3_193,
      partialSiblingGroups: 0,
    })

    const okReport = validateCatalogQuality(healthyNext, baseline, {
      minPrintings: 12_000,
      minPrices: 8_000,
    })
    expect(okReport.ok).toBe(true)
    expect(okReport.failures).toEqual([])

    const regressed = makeMetrics({
      printings: 29_382,
      foilRows: 9_000,
      signedSiblingGroups: 2_700,
    })
    const failReport = validateCatalogQuality(regressed, baseline, {
      minPrintings: 12_000,
      minPrices: 8_000,
    })
    expect(failReport.ok).toBe(false)
    expect(failReport.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining("foil finish rows dropped"),
        expect.stringContaining("signed sibling groups dropped"),
      ]),
    )
  })

  it("loads baseline with cache-busting query and handles first_run and unavailable safely", async () => {
    const requestedUrls: string[] = []
    const requestedHeaders: Record<string, string>[] = []
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString()
      requestedUrls.push(url)
      requestedHeaders.push((init?.headers as Record<string, string>) ?? {})
      return new Response("Not found", { status: 404 })
    }

    const firstRun = await loadBaselineCatalogQuality(
      mockFetch,
      "https://ygo-images.scryve.sow.care",
      "/datasets/pokemon/printings.json",
      "/datasets/pokemon/prices.json",
      POKEMON_SIBLING_GROUP_POLICY,
    )
    expect(firstRun.status).toBe("first_run")
    expect(requestedUrls[0]).toMatch(
      /^https:\/\/ygo-images\.scryve\.sow\.care\/datasets\/pokemon\/printings\.json\?_cb=\d+$/,
    )
    expect(requestedHeaders[0]["cache-control"]).toBe("no-cache")

    const unavailable = await loadBaselineCatalogQuality(
      async () => new Response("Server error", { status: 503 }),
      "https://ygo-images.scryve.sow.care",
      "/datasets/pokemon/printings.json",
      "/datasets/pokemon/prices.json",
      POKEMON_SIBLING_GROUP_POLICY,
    )
    expect(unavailable.status).toBe("unavailable")
    expect(unavailable.reason).toContain("503")

    const malformed = await loadBaselineCatalogQuality(
      async () =>
        new Response(JSON.stringify({ version: "v1", sets: {}, rows: [null] }), { status: 200 }),
      "https://ygo-images.scryve.sow.care",
      "/datasets/pokemon/printings.json",
      "/datasets/pokemon/prices.json",
      POKEMON_SIBLING_GROUP_POLICY,
    )
    expect(malformed.status).toBe("unavailable")
  })
})
