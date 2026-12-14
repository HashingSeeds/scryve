// why: kept free of React Native so Node scripts can load the same rules the app does.
import { BANDAI_RULE_REFERENCE, parseBandaiRules } from "./bandaiRules"
import type { ComprehensiveRules } from "./comprehensiveRules"
import { FAB_RULE_REFERENCE, parseFabRules } from "./fabRules"
import { fabKeyword, magicKeyword, onePieceKeyword, type KeywordRule } from "./keywords"
import { MAGIC_RULE_REFERENCE, parseMagicRules } from "./magicRules"
import { MAGIC_PHRASINGS } from "./phrasings"
import { FAB_SLANG, MAGIC_SLANG } from "./slang"
import type { Sliced } from "./slices"
import type { SYSTEMS, SystemId } from "../../../convex/lib/systems"

type MagicTable = (typeof SYSTEMS)["mtg"]["table"]
type MagicTableItemId = (MagicTable["counters"] | MagicTable["designations"])[number]["id"]
type FabTableItemId = (typeof SYSTEMS)["fab"]["table"]["designations"][number]["id"]
type OnePieceTableItemId = (typeof SYSTEMS)["onepiece"]["table"]["counters"][number]["id"]

export type TextRules = {
  kind: "text"
  format?: "text" | "pdf"
  url: string
  pageUrl: string
  publisher: string
  cacheKey: string
  parse: (text: string) => Sliced<ComprehensiveRules | undefined>
  references: RegExp
  revalidate?: true
  keyword?: (rules: ComprehensiveRules, name: string) => KeywordRule | undefined
  tableItemRules: Readonly<Partial<Record<string, string>>>
}
export type GameRules = TextRules | { kind: "link"; pageUrl: string }

function* searchable(
  parse: Sliced<ComprehensiveRules | undefined>,
  search: Pick<ComprehensiveRules, "slang" | "phrasings" | "references">,
): Sliced<ComprehensiveRules | undefined> {
  const rules = yield* parse
  return rules && { ...rules, ...search }
}

export const GAME_RULES = {
  mtg: {
    kind: "text",
    url: "https://media.wizards.com/2026/downloads/MagicCompRules%2020260925.txt",
    pageUrl: "https://magic.wizards.com/en/rules",
    publisher: "Wizards of the Coast",
    cacheKey: "scryve.rules",
    parse: (text) =>
      searchable(parseMagicRules(text), {
        slang: MAGIC_SLANG,
        phrasings: MAGIC_PHRASINGS,
        references: MAGIC_RULE_REFERENCE,
      }),
    references: MAGIC_RULE_REFERENCE,
    keyword: magicKeyword,
    tableItemRules: {
      poison: "104.3d",
      energy: "107.14",
      commanderTax: "903.8",
      monarch: "725",
      initiative: "726",
    } satisfies Partial<Record<MagicTableItemId, string>>,
  },
  pokemon: { kind: "link", pageUrl: "https://www.pokemon.com/us/pokemon-tcg/rules" },
  ygo: { kind: "link", pageUrl: "https://www.yugioh-card.com/en/rulebook/" },
  lorcana: { kind: "link", pageUrl: "https://www.disneylorcana.com/en-US/resources" },
  fab: {
    kind: "text",
    url: "https://rules.fabtcg.com/txt/latest/en-fab-cr.txt",
    pageUrl: "https://rules.fabtcg.com/en/",
    publisher: "Legend Story Studios",
    cacheKey: "scryve.rules.fab",
    parse: (text) =>
      searchable(parseFabRules(text), { slang: FAB_SLANG, references: FAB_RULE_REFERENCE }),
    references: FAB_RULE_REFERENCE,
    revalidate: true,
    keyword: fabKeyword,
    tableItemRules: { marked: "9.3" } satisfies Partial<Record<FabTableItemId, string>>,
  },
  riftbound: {
    kind: "link",
    pageUrl: "https://playriftbound.com/en-us/news/rules-and-releases/",
  },
  onepiece: {
    kind: "text",
    format: "pdf",
    url: "https://en.onepiece-cardgame.com/pdf/rule_comprehensive.pdf",
    pageUrl: "https://en.onepiece-cardgame.com/rules/",
    publisher: "Bandai",
    cacheKey: "scryve.rules.onepiece",
    parse: (text) =>
      searchable(parseBandaiRules(text), {
        references: BANDAI_RULE_REFERENCE,
      }),
    references: BANDAI_RULE_REFERENCE,
    revalidate: true,
    keyword: onePieceKeyword,
    tableItemRules: { don: "6-4" } satisfies Partial<Record<OnePieceTableItemId, string>>,
  },
} satisfies Record<SystemId, GameRules>
