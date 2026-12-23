import { catalogDb } from "@/storage/catalogDb"

import { CHECKOUT_PRICES_MAX_AGE_MS, PRICES_MAX_AGE_MS } from "./cardPricing"
import { syncCatalogPrintingsAndPrices } from "./catalogSync"
import {
  CATALOG_MANIFEST_GAMES,
  catalogManifestPath,
  catalogPackPath,
  decodeCatalogManifest,
} from "../../../convex/lib/catalogManifest"

const MINUTE_MS = 60_000
const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS
const MANIFEST_CHECK_MS = 15 * MINUTE_MS

const MTG_PRINTINGS_GZ_BYTES = 6_300_000
const MTG_PRICES_GZ_BYTES = 4_300_000
const MANIFEST_BYTES = 119

const DAY_0 = Date.UTC(2026, 11, 1, 0, 0, 0)
const DAYS = 7
const MIDWEEK_PRINTINGS_PUBLISHED_AT = DAY_0 + 3 * DAY_MS + 11 * HOUR_MS + 41 * MINUTE_MS

const OPEN_HOURS = [9, 21] as const
const CHECKOUT_HOUR = 14
const PRICE_PUBLISH_HOURS = [0, 8, 16] as const

interface SimulationReport {
  mode: "legacy" | "manifest-current" | "manifest-price-gated"
  httpRequests: number
  status200: number
  status304: number
  manifestRequests: number
  printingsRequests: number
  pricesRequests: number
  immutablePackRequests: number
  bytesTransferred: number
  replacePrintingsCalls: number
  replacePricesCalls: number
  printingsIngestedWithin7Days: boolean
  printingsStalenessLagHours: number
}

interface SimulatedEvent {
  now: number
  kind: "open" | "checkout"
}

function hexId(prefix: string, index: number): string {
  return `${prefix}${index.toString(16).padStart(32 - prefix.length, "0")}`
}

function buildSchedule(days: number): SimulatedEvent[] {
  const events: SimulatedEvent[] = []
  for (let day = 0; day < days; day += 1) {
    const base = DAY_0 + day * DAY_MS
    events.push({ now: base + OPEN_HOURS[0] * HOUR_MS, kind: "open" })
    events.push({ now: base + CHECKOUT_HOUR * HOUR_MS, kind: "checkout" })
    events.push({ now: base + OPEN_HOURS[1] * HOUR_MS, kind: "open" })
  }
  return events
}

function createSimulatedOrigin() {
  let clock = DAY_0

  const stats = {
    httpRequests: 0,
    status200: 0,
    status304: 0,
    manifestRequests: 0,
    printingsRequests: 0,
    pricesRequests: 0,
    immutablePackRequests: 0,
    bytesTransferred: 0,
  }

  function activePriceIndex(now: number): number {
    const elapsedDays = Math.floor((now - DAY_0) / DAY_MS)
    const hourOfDay = ((now - DAY_0) % DAY_MS) / HOUR_MS
    let index = elapsedDays * PRICE_PUBLISH_HOURS.length
    for (const hour of PRICE_PUBLISH_HOURS) {
      if (hourOfDay >= hour) index += 1
    }
    return Math.max(0, index - 1)
  }

  function activePriceTimestamp(index: number): number {
    const day = Math.floor(index / PRICE_PUBLISH_HOURS.length)
    const hour = PRICE_PUBLISH_HOURS[index % PRICE_PUBLISH_HOURS.length]
    return DAY_0 + day * DAY_MS + hour * HOUR_MS
  }

  function currentSnapshot(now: number) {
    const printingsVersion = now >= MIDWEEK_PRINTINGS_PUBLISHED_AT ? 1 : 0
    const priceIndex = activePriceIndex(now)
    const printingsId = hexId("a", printingsVersion)
    const pricesId = hexId("b", priceIndex)
    const pricesAsOf = activePriceTimestamp(priceIndex)
    return {
      printingsVersion,
      printingsId,
      printingsEtag: `"p-${printingsVersion}"`,
      priceIndex,
      pricesId,
      pricesEtag: `"pr-${priceIndex}"`,
      pricesAsOf,
    }
  }

  const printingsPayload = (version: number) => ({
    version: `2026-12-0${version + 1}`,
    sets: { cmm: "Commander Masters" },
    rows: [
      ["scry-v0", "ora-sol", "Sol Ring", "cmm", "410", "u", 1, 504123, ""],
      ...(version >= 1
        ? [["scry-v1", "ora-bolt", "Lightning Bolt", "cmm", "200", "u", 1, 504124, ""]]
        : []),
    ],
  })

  const pricesPayload = (index: number, asOf: number) => ({
    version: `2026-12-p${index}`,
    asOf,
    prices: { "scry-v0": [199 + index] },
  })

  const fetcher = jest.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString()
    const path = new URL(url).pathname
    const ifNoneMatch = (init?.headers as Record<string, string> | undefined)?.["If-None-Match"]
    const snap = currentSnapshot(clock)
    stats.httpRequests += 1

    if (path.endsWith("/manifest.json")) {
      stats.manifestRequests += 1
      stats.status200 += 1
      const manifest = {
        printings: snap.printingsId,
        prices: snap.pricesId,
        pricesAsOf: snap.pricesAsOf,
      }
      const body = JSON.stringify(manifest)
      stats.bytesTransferred += Buffer.byteLength(body)
      return new Response(body, { status: 200 })
    }

    if (path.includes("/packs/printings-")) {
      stats.printingsRequests += 1
      stats.immutablePackRequests += 1
      stats.status200 += 1
      stats.bytesTransferred += MTG_PRINTINGS_GZ_BYTES
      const version = path.includes(hexId("a", 1)) ? 1 : 0
      return Response.json(printingsPayload(version))
    }

    if (path.includes("/packs/prices-")) {
      stats.pricesRequests += 1
      stats.immutablePackRequests += 1
      stats.status200 += 1
      stats.bytesTransferred += MTG_PRICES_GZ_BYTES
      return Response.json(pricesPayload(snap.priceIndex, snap.pricesAsOf))
    }

    if (path.endsWith("/printings.json")) {
      stats.printingsRequests += 1
      if (ifNoneMatch === snap.printingsEtag) {
        stats.status304 += 1
        return new Response(null, { status: 304 })
      }
      stats.status200 += 1
      stats.bytesTransferred += MTG_PRINTINGS_GZ_BYTES
      return new Response(JSON.stringify(printingsPayload(snap.printingsVersion)), {
        status: 200,
        headers: { etag: snap.printingsEtag },
      })
    }

    if (path.endsWith("/prices.json")) {
      stats.pricesRequests += 1
      if (ifNoneMatch === snap.pricesEtag) {
        stats.status304 += 1
        return new Response(null, { status: 304 })
      }
      stats.status200 += 1
      stats.bytesTransferred += MTG_PRICES_GZ_BYTES
      return new Response(JSON.stringify(pricesPayload(snap.priceIndex, snap.pricesAsOf)), {
        status: 200,
        headers: { etag: snap.pricesEtag },
      })
    }

    throw new Error(`Unexpected simulated origin path: ${path}`)
  }) as unknown as typeof fetch

  return {
    fetcher,
    stats,
    setClock(now: number) {
      clock = now
    },
  }
}

async function syncManifestWithPricesMaxAge(
  game: string,
  options: {
    fetcher: typeof fetch
    now: number
    pricesOnly?: boolean
    pricesMaxAgeMs?: number
  },
): Promise<{ printingsUpdated: boolean; pricesUpdated: boolean }> {
  const { fetcher, now } = options
  const pricesMaxAgeMs = options.pricesMaxAgeMs ?? PRICES_MAX_AGE_MS
  const manifestCheckedKey = `${game}:sim_manifest_checked_at`
  const pricesCheckedKey = `${game}:sim_prices_checked_at`
  const printingsPackKey = `${game}:sim_printings_pack_id`
  const pricesPackKey = `${game}:sim_prices_pack_id`

  const isStale = (key: string, maxAgeMs: number) => {
    const checkedAt = Number(catalogDb.getMeta(key))
    return !Number.isFinite(checkedAt) || checkedAt === 0 || now - checkedAt >= maxAgeMs
  }

  const needsPrintings = !options.pricesOnly && !catalogDb.hasPrintings(game)
  const needsPrices = !catalogDb.hasPrices(game)
  const manifestStale = isStale(manifestCheckedKey, MANIFEST_CHECK_MS)
  const pricesStale = isStale(pricesCheckedKey, pricesMaxAgeMs)

  if (
    options.pricesOnly
      ? !needsPrices && !pricesStale
      : !needsPrintings && !needsPrices && !manifestStale
  ) {
    return { printingsUpdated: false, pricesUpdated: false }
  }

  const origin = "https://ygo-images.scryve.sow.care"
  const manifestResponse = await fetcher(`${origin}${catalogManifestPath(game)}`)
  if (!manifestResponse.ok) throw new Error(`Manifest failed (${manifestResponse.status})`)
  const manifest = decodeCatalogManifest(await manifestResponse.json())

  let printingsUpdated = false
  let pricesUpdated = false

  if (
    !options.pricesOnly &&
    (needsPrintings || catalogDb.getMeta(printingsPackKey) !== manifest.printings)
  ) {
    const res = await fetcher(`${origin}${catalogPackPath(game, "printings", manifest.printings)}`)
    const payload = (await res.json()) as { version: string; rows: unknown[][] }
    await catalogDb.replacePrintingsAsync(
      game,
      payload.rows.map((row) => ({
        game,
        printingId: String(row[0]),
        cardId: String(row[1]),
        name: String(row[2]),
        nameNormalized: String(row[2]).toLowerCase(),
        setCode: String(row[3]),
        collectorNumber: String(row[4]),
        finishes: ["nonfoil"],
      })),
      payload.version,
    )
    catalogDb.setMeta(printingsPackKey, manifest.printings)
    printingsUpdated = true
  }

  if (needsPrices || pricesStale) {
    if (needsPrices || catalogDb.getMeta(pricesPackKey) !== manifest.prices) {
      const res = await fetcher(`${origin}${catalogPackPath(game, "prices", manifest.prices)}`)
      const payload = (await res.json()) as {
        asOf: number
        prices: Record<string, (number | null)[]>
      }
      await catalogDb.replacePricesAsync(
        game,
        Object.entries(payload.prices).map(([printingId, tuple]) => ({
          game,
          printingId,
          finish: "nonfoil",
          source: "tcgplayer",
          currency: "USD" as const,
          retailCents: tuple[0] ?? undefined,
          updatedAt: new Date(payload.asOf).toISOString(),
        })),
      )
      catalogDb.setMeta(pricesPackKey, manifest.prices)
      pricesUpdated = true
    }
    catalogDb.setMeta(pricesCheckedKey, String(now))
  }

  if (!options.pricesOnly) {
    catalogDb.setMeta(manifestCheckedKey, String(now))
  }

  return { printingsUpdated, pricesUpdated }
}

async function runSevenDaySimulation(
  mode: SimulationReport["mode"],
  schedule: readonly SimulatedEvent[],
): Promise<SimulationReport> {
  catalogDb.clearAll()
  const origin = createSimulatedOrigin()
  const replacePrintingsSpy = jest.spyOn(catalogDb, "replacePrintingsAsync")
  const replacePricesSpy = jest.spyOn(catalogDb, "replacePricesAsync")
  const game = mode === "manifest-current" ? "pokemon" : "mtg"

  const runEvent = async (event: SimulatedEvent) => {
    origin.setClock(event.now)
    if (mode === "manifest-price-gated") {
      await syncManifestWithPricesMaxAge(game, {
        fetcher: origin.fetcher,
        now: event.now,
        ...(event.kind === "checkout"
          ? { pricesOnly: true, pricesMaxAgeMs: CHECKOUT_PRICES_MAX_AGE_MS }
          : {}),
      })
      return
    }
    await syncCatalogPrintingsAndPrices(game, {
      fetcher: origin.fetcher,
      now: event.now,
      ...(event.kind === "checkout"
        ? { pricesOnly: true, pricesMaxAgeMs: CHECKOUT_PRICES_MAX_AGE_MS }
        : {}),
    })
  }

  let ingestedAt: number | undefined
  try {
    for (const event of schedule) {
      await runEvent(event)
      if (
        ingestedAt === undefined &&
        event.now >= MIDWEEK_PRINTINGS_PUBLISHED_AT &&
        catalogDb.getPrinting(game, "scry-v1")
      ) {
        ingestedAt = event.now
      }
    }

    const sevenDaySnapshot = {
      ...origin.stats,
      replacePrintingsCalls: replacePrintingsSpy.mock.calls.length,
      replacePricesCalls: replacePricesSpy.mock.calls.length,
      printingsIngestedWithin7Days: ingestedAt !== undefined,
    }

    let postWindowDay = DAYS
    while (ingestedAt === undefined && postWindowDay < 14) {
      const base = DAY_0 + postWindowDay * DAY_MS
      for (const openHour of OPEN_HOURS) {
        const now = base + openHour * HOUR_MS
        await runEvent({ now, kind: "open" })
        if (catalogDb.getPrinting(game, "scry-v1")) {
          ingestedAt = now
          break
        }
      }
      postWindowDay += 1
    }

    if (ingestedAt === undefined) {
      throw new Error(`Mid-week printings update was never ingested in mode ${mode}`)
    }

    return {
      mode,
      ...sevenDaySnapshot,
      printingsStalenessLagHours: Number(
        ((ingestedAt - MIDWEEK_PRINTINGS_PUBLISHED_AT) / HOUR_MS).toFixed(2),
      ),
    }
  } finally {
    replacePrintingsSpy.mockRestore()
    replacePricesSpy.mockRestore()
  }
}

describe("catalogSync 7-day before-vs-after simulation benchmark", () => {
  beforeEach(() => {
    catalogDb.clearAll()
  })

  it("keeps mtg out of CATALOG_MANIFEST_GAMES while measuring legacy vs manifest flows over 7 days", async () => {
    expect(CATALOG_MANIFEST_GAMES.has("mtg")).toBe(false)
    expect(
      Buffer.byteLength(
        JSON.stringify({
          printings: hexId("a", 0),
          prices: hexId("b", 0),
          pricesAsOf: DAY_0,
        }),
      ),
    ).toBe(MANIFEST_BYTES)

    const schedule = buildSchedule(DAYS)
    expect(schedule).toHaveLength(21)

    const legacy = await runSevenDaySimulation("legacy", schedule)
    const manifestCurrent = await runSevenDaySimulation("manifest-current", schedule)
    const manifestPriceGated = await runSevenDaySimulation("manifest-price-gated", schedule)

    expect(legacy).toEqual({
      mode: "legacy",
      httpRequests: 15,
      status200: 8,
      status304: 7,
      manifestRequests: 0,
      printingsRequests: 1,
      pricesRequests: 14,
      immutablePackRequests: 0,
      bytesTransferred: MTG_PRINTINGS_GZ_BYTES + 7 * MTG_PRICES_GZ_BYTES,
      replacePrintingsCalls: 1,
      replacePricesCalls: 7,
      printingsIngestedWithin7Days: false,
      printingsStalenessLagHours: 93.32,
    })

    expect(manifestCurrent).toEqual({
      mode: "manifest-current",
      httpRequests: 37,
      status200: 37,
      status304: 0,
      manifestRequests: 21,
      printingsRequests: 2,
      pricesRequests: 14,
      immutablePackRequests: 16,
      bytesTransferred: 21 * MANIFEST_BYTES + 2 * MTG_PRINTINGS_GZ_BYTES + 14 * MTG_PRICES_GZ_BYTES,
      replacePrintingsCalls: 2,
      replacePricesCalls: 14,
      printingsIngestedWithin7Days: true,
      printingsStalenessLagHours: 9.32,
    })

    expect(manifestPriceGated).toEqual({
      mode: "manifest-price-gated",
      httpRequests: 30,
      status200: 30,
      status304: 0,
      manifestRequests: 21,
      printingsRequests: 2,
      pricesRequests: 7,
      immutablePackRequests: 9,
      bytesTransferred: 21 * MANIFEST_BYTES + 2 * MTG_PRINTINGS_GZ_BYTES + 7 * MTG_PRICES_GZ_BYTES,
      replacePrintingsCalls: 2,
      replacePricesCalls: 7,
      printingsIngestedWithin7Days: true,
      printingsStalenessLagHours: 9.32,
    })

    expect(manifestPriceGated.printingsStalenessLagHours).toBeLessThan(
      legacy.printingsStalenessLagHours / 9,
    )
    expect(manifestPriceGated.replacePricesCalls).toBe(legacy.replacePricesCalls)
    expect(manifestPriceGated.replacePricesCalls).toBe(manifestCurrent.replacePricesCalls / 2)
    expect(manifestCurrent.bytesTransferred - manifestPriceGated.bytesTransferred).toBe(
      7 * MTG_PRICES_GZ_BYTES,
    )
  })
})
