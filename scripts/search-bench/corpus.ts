import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as wait } from "node:timers/promises"

import { cardEffectIndex } from "../../convex/lib/cardEffects"
import { fetchCardNameCatalog } from "../../convex/lib/cardNameCatalog"
import { MAGIC_DATASET_URL, type MagicDataset } from "../../convex/lib/magicDataset"
import { objectRecord, SCRYFALL_BASE_URL, SCRYFALL_HEADERS } from "../../convex/lib/scryfall"
import { catalogNameIndex } from "../../src/features/decks/cardNameMatch"
import { parseMagicCards } from "../../src/features/decks/localMagicSearch"
import {
  type ComprehensiveRules,
  findRules,
  ruleReferences,
  type RuleSearchResult,
} from "../../src/features/rules/comprehensiveRules"
import {
  GAME_RULES,
  type RemoteTextRules,
  type TextRules,
} from "../../src/features/rules/rulesCatalog"
import { finish } from "../../src/features/rules/slices"

const CACHE_HOURS = 12
// why: Scryfall answers 429 to card searches sent faster than about two a second.
const SCRYFALL_GAP_MS = 600

export type RuleCase = {
  query: string
  rules: (string | string[])[]
  source: "app" | "web" | "written"
  url?: string
  asked?: string
  excerpt?: string
}

async function cached(dir: string, name: string, load: () => Promise<string>, hours = CACHE_HOURS) {
  const file = path.join(tmpdir(), dir, name)
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < hours * 3_600_000)
    return readFileSync(file, "utf8")
  const text = await load()
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
  return text
}

async function download(url: string, headers?: Record<string, string>) {
  const response = await fetch(url, { headers })
  if (!response.ok) throw new Error(`${url} answered ${response.status}`)
  return response
}

async function scryfall(route: string) {
  await wait(SCRYFALL_GAP_MS)
  const url = route.startsWith("https:") ? route : `${SCRYFALL_BASE_URL}${route}`
  return objectRecord(await (await download(url, SCRYFALL_HEADERS)).json())
}

export async function loadRules(system: "mtg" | "fab") {
  const source: RemoteTextRules = GAME_RULES[system]
  const text = await cached("scryve-rules-search-eval", encodeURIComponent(source.url), async () =>
    (await download(source.url)).text(),
  )
  const rules = finish(source.parse(text))
  if (!rules) throw new Error(`${system}: the downloaded rules no longer parse`)
  return { source, rules }
}

export function openedId(source: TextRules, result: RuleSearchResult) {
  if (result.kind === "rule") return result.rule.id
  return ruleReferences(result.entry.text, source.references).find(
    (part) => typeof part !== "string",
  )?.id
}

export function screenOpenedBy(
  rules: ComprehensiveRules,
  source: TextRules,
  result: RuleSearchResult,
) {
  const id = openedId(source, result)
  return new Set(id ? (findRules(rules, id)?.rules.map((rule) => rule.id) ?? []) : [])
}

export function rankOf(screens: ReadonlySet<string>[], wanted: RuleCase["rules"]) {
  const ranks = wanted.map((answer) =>
    screens.findIndex((screen) => [answer].flat().some((id) => screen.has(id))),
  )
  return ranks.includes(-1) ? -1 : Math.max(...ranks)
}

export function answerRank(
  screens: ReadonlySet<string>[],
  wanted: RuleCase["rules"],
  accepted: number,
) {
  const labelled = rankOf(screens, wanted)
  const answers = wanted.flat()
  const leads =
    labelled >= 0 &&
    screens.slice(0, labelled + 1).every((screen) => answers.some((id) => screen.has(id)))
  const found = [labelled, accepted].filter((rank) => rank >= 0)
  return { rank: found.length ? Math.min(...found) : -1, first: leads || accepted === 0 }
}

export async function loadMagicCards(file?: string) {
  const text = file
    ? readFileSync(file, "utf8")
    : await cached("scryve-card-search-eval", "cards.json", async () =>
        (await download(MAGIC_DATASET_URL)).text(),
      )
  const names = await cached("scryve-card-search-eval", "card-names.json", async () =>
    JSON.stringify(await fetchCardNameCatalog(scryfall)),
  )
  const catalog: { names: string; alternateNames: string } = JSON.parse(names)
  const dataset: MagicDataset = JSON.parse(text)
  // why: the published file may predate a change to the effects, and this must score the code in the checkout.
  const current = JSON.stringify({ ...dataset, effectIndex: cardEffectIndex(dataset.cards) })
  return { magicCards: parseMagicCards(current), nameIndex: catalogNameIndex(catalog) }
}

export async function taggedCards(tag: string) {
  const text = await cached(
    "scryve-card-search-eval",
    `otag-${tag}.json`,
    async () => {
      const names: string[] = []
      let next: string | undefined = `/cards/search?${new URLSearchParams({ q: `otag:${tag}` })}`
      while (next) {
        const page = await scryfall(next)
        if (!Array.isArray(page?.data)) throw new Error(`otag:${tag} has no cards`)
        for (const card of page.data) names.push(String(objectRecord(card)?.name))
        next = typeof page.next_page === "string" ? page.next_page : undefined
      }
      return JSON.stringify(names)
    },
    30 * 24,
  )
  const names: string[] = JSON.parse(text)
  return new Set(names)
}
