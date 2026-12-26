// why: kept free of React Native so Node scripts can load the same rules the app does.
import { BANDAI_RULE_REFERENCE, parseBandaiRules } from "./bandaiRules"
import type { ComprehensiveRules } from "./comprehensiveRules"
import { FAB_RULE_REFERENCE, parseFabRules } from "./fabRules"
import { fabKeyword, magicKeyword, onePieceKeyword, type KeywordRule } from "./keywords"
import { MAGIC_RULE_REFERENCE, parseMagicRules } from "./magicRules"
import { MAGIC_PHRASINGS } from "./phrasings"
import {
  LORCANA_QUICK_REFERENCE,
  POKEMON_QUICK_REFERENCE,
  QUICK_REFERENCE_RULE,
  quickReferenceKeyword,
  YGO_QUICK_REFERENCE,
} from "./quickReference"
import { FAB_SLANG, MAGIC_SLANG } from "./slang"
import type { Sliced } from "./slices"
import type { SYSTEMS, SystemId } from "../../../convex/lib/systems"

type MagicTable = (typeof SYSTEMS)["mtg"]["table"]
type MagicTableItemId = (MagicTable["counters"] | MagicTable["designations"])[number]["id"]
type FabTableItemId = (typeof SYSTEMS)["fab"]["table"]["designations"][number]["id"]
type OnePieceTableItemId = (typeof SYSTEMS)["onepiece"]["table"]["counters"][number]["id"]

type BaseTextRules = {
  kind: "text"
  pageUrl: string
  publisher: string
  cacheKey: string
  references: RegExp
  keyword?: (rules: ComprehensiveRules, name: string) => KeywordRule | undefined
  tableItemRules: Readonly<Partial<Record<string, string>>>
}

export type RemoteTextRules = BaseTextRules & {
  format?: "text" | "pdf"
  url: string
  parse: (text: string) => Sliced<ComprehensiveRules | undefined>
  revalidate?: true
  playerQuestions?: "mtg" | "fab"
}

export type BundledTextRules = BaseTextRules & {
  format: "bundled"
  bundled: () => ComprehensiveRules
}

export type TextRules = RemoteTextRules | BundledTextRules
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
    url: "https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt",
    pageUrl: "https://magic.wizards.com/en/rules",
    publisher: "Wizards of the Coast",
    cacheKey: "scryve.rules",
    parse: (text) =>
      searchable(parseMagicRules(text), {
        slang: MAGIC_SLANG,
        phrasings: MAGIC_PHRASINGS,
        references: MAGIC_RULE_REFERENCE,
      }),
    playerQuestions: "mtg",
    references: MAGIC_RULE_REFERENCE,
    keyword: magicKeyword,
    tableItemRules: {
      poison: "104.3d",
      energy: "107.14",
      commanderTax: "903.8",
      monarch: "726",
      initiative: "727",
    } satisfies Partial<Record<MagicTableItemId, string>>,
  },
  pokemon: {
    kind: "text",
    format: "bundled",
    pageUrl: "https://www.pokemon.com/us/pokemon-tcg/rules",
    publisher: "Pokémon",
    cacheKey: "scryve.rules.pokemon",
    bundled: () => POKEMON_QUICK_REFERENCE,
    references: QUICK_REFERENCE_RULE,
    keyword: quickReferenceKeyword,
    tableItemRules: {},
  },
  ygo: {
    kind: "text",
    format: "bundled",
    pageUrl: "https://www.yugioh-card.com/en/rulebook/",
    publisher: "Konami",
    cacheKey: "scryve.rules.ygo",
    bundled: () => YGO_QUICK_REFERENCE,
    references: QUICK_REFERENCE_RULE,
    keyword: quickReferenceKeyword,
    tableItemRules: {},
  },
  lorcana: {
    kind: "text",
    format: "bundled",
    pageUrl: "https://www.disneylorcana.com/en-US/resources",
    publisher: "Ravensburger",
    cacheKey: "scryve.rules.lorcana",
    bundled: () => LORCANA_QUICK_REFERENCE,
    references: QUICK_REFERENCE_RULE,
    keyword: quickReferenceKeyword,
    tableItemRules: {},
  },
  fab: {
    kind: "text",
    url: "https://rules.fabtcg.com/txt/latest/en-fab-cr.txt",
    pageUrl: "https://rules.fabtcg.com/en/",
    publisher: "Legend Story Studios",
    cacheKey: "scryve.rules.fab",
    parse: (text) =>
      searchable(parseFabRules(text), { slang: FAB_SLANG, references: FAB_RULE_REFERENCE }),
    playerQuestions: "fab",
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
  gundam: {
    kind: "text",
    format: "pdf",
    url: "https://www.gundam-gcg.com/en/pdf/comprehensiverules_en.pdf",
    pageUrl: "https://gundam-gcg.com/en/rules/",
    publisher: "Bandai",
    cacheKey: "scryve.rules.gundam",
    parse: (text) =>
      searchable(parseBandaiRules(text), {
        references: BANDAI_RULE_REFERENCE,
      }),
    references: BANDAI_RULE_REFERENCE,
    revalidate: true,
    tableItemRules: {},
  },
} satisfies Record<SystemId, GameRules>
