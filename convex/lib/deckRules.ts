import { normalizeCardName } from "./games/cards"
import { formatDefinition, systemDefinition, type DeckCheckId, type DeckRule } from "./systems"

export type CardFacets = readonly { key: string; value: string }[]

export type RuleCard = {
  name: string
  quantity: number
  section?: string
  board?: string
  commanderColor?: string
}

type FacetsFor<Card extends RuleCard> = (card: Card) => CardFacets | undefined

export type DeckIssue =
  | { code: "size"; sections: readonly string[]; count: number; target: number; exact: boolean }
  | { code: "copies"; name: string; count: number; max: number }
  | { code: "unique"; section: string; name: string; count: number }
  | { code: "legality"; name: string; format: string; status: string }
  | { code: "domain"; name: string; domains: string[]; identity: string[] }
  | { code: "champion"; name: string; champion: string[] }
  | { code: "signatureCount"; count: number; max: number }
  | { code: "signatureChampion"; name: string; champion: string[] }
  | { code: "colorIdentity"; name: string; colors: string; identity: string }
  | { code: "inkColors"; inks: string[]; max: number }
  | { code: "fabHero"; name: string; expected: "adult" | "young" }
  | { code: "fabHeroClass"; name: string; hero: string }
  | { code: "fabSection"; name: string; expected: "arena" | "main" | "hero" }

const SIGNATURE_LIMIT = 3
const LORCANA_MAX_INKS = 2
const FAB_CLASSES = new Set([
  "adjudicator",
  "assassin",
  "bard",
  "brute",
  "guardian",
  "illusionist",
  "mechanologist",
  "merchant",
  "necromancer",
  "ninja",
  "pirate",
  "ranger",
  "runeblade",
  "shapeshifter",
  "thief",
  "warrior",
  "wizard",
])
const FAB_TALENTS = new Set([
  "chaos",
  "demon",
  "draconic",
  "earth",
  "elemental",
  "ice",
  "light",
  "lightning",
  "mystic",
  "revered",
  "reviled",
  "royal",
  "shadow",
])
const FAB_DECK_TYPES = new Set([
  "action",
  "attack reaction",
  "block",
  "defense reaction",
  "instant",
  "mentor",
  "resource",
])
const FAB_ARENA_TYPES = new Set(["equipment", "weapon", "demi-hero", "companion"])

const sectionOf = (card: RuleCard) => card.section ?? card.board ?? "main"

function namedCounts<Card extends RuleCard>(cards: readonly Card[]) {
  const counts = new Map<string, { card: Card; count: number }>()
  for (const card of cards) {
    const key = normalizeCardName(card.name)
    const entry = counts.get(key)
    counts.set(key, { card: entry?.card ?? card, count: (entry?.count ?? 0) + card.quantity })
  }
  return [...counts.values()]
}

function facetValue(facets: CardFacets, key: string) {
  return facets.find((facet) => facet.key === key)?.value
}

function facetList(facets: CardFacets, key: string) {
  return (facetValue(facets, key) ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
}

const MTG_BASIC_LAND = /^(snow-covered )?(plains|island|swamp|mountain|forest|wastes)$/i
const NUMBER_WORDS: Partial<Record<string, number>> = {
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
}

/** why: basic lands and cards like Relentless Rats or Seven Dwarves set their own copy limit in Magic; unknown until the card text loads. */
function mtgCopyLimit(name: string, facets: CardFacets | undefined, max: number) {
  if (MTG_BASIC_LAND.test(name.trim())) return Infinity
  if (!facets) return undefined
  if (/\bBasic\b/.test(facetValue(facets, "typeLine") ?? "")) return Infinity
  const text = facetValue(facets, "oracleText") ?? ""
  if (/a deck can have any number of cards named/i.test(text)) return Infinity
  const upTo = /a deck can have up to (\w+) cards named/i.exec(text)?.[1]?.toLowerCase()
  return (upTo && NUMBER_WORDS[upTo]) || max
}

function riftboundIdentity<Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
): DeckIssue[] {
  const legend = cards.find((card) => sectionOf(card) === "legend")
  const legendFacets = legend && facetsFor(legend)
  const identity = legendFacets ? facetList(legendFacets, "domains") : []
  const champion = legendFacets ? facetList(legendFacets, "tags") : []
  const issues: DeckIssue[] = []
  const flagged = new Set<string>()
  const flag = (issue: Extract<DeckIssue, { name: string }>) => {
    const key = `${issue.code}:${normalizeCardName(issue.name)}`
    if (flagged.has(key)) return
    flagged.add(key)
    issues.push(issue)
  }
  let signatures = 0
  for (const card of cards) {
    const section = sectionOf(card)
    const facets = section === "legend" ? undefined : facetsFor(card)
    if (!facets) continue
    const supertype = facetValue(facets, "supertype")
    if (supertype === "Signature") signatures += card.quantity
    if (!legendFacets) continue
    const domains = facetList(facets, "domains").filter((domain) => domain !== "Colorless")
    if (domains.some((domain) => !identity.includes(domain)))
      flag({ code: "domain", name: card.name, domains, identity })
    const championCard =
      champion.length === 0 || facetList(facets, "tags").some((tag) => champion.includes(tag))
    if (section === "champion" && (supertype !== "Champion" || !championCard))
      flag({ code: "champion", name: card.name, champion })
    if (supertype === "Signature" && !championCard)
      flag({ code: "signatureChampion", name: card.name, champion })
  }
  return signatures > SIGNATURE_LIMIT
    ? [{ code: "signatureCount", count: signatures, max: SIGNATURE_LIMIT }, ...issues]
    : issues
}

function commanderIdentity<Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
): DeckIssue[] {
  const commanders = cards.filter((card) => sectionOf(card) === "commander")
  const identities = commanders.map((card) => {
    const facets = facetsFor(card)
    return facets && facetValue(facets, "colorIdentity")
  })
  if (commanders.length === 0 || identities.some((colors) => colors === undefined)) return []
  const identity = new Set([
    ...identities.join(""),
    ...commanders.flatMap((card) => card.commanderColor ?? []),
  ])
  const shown = [...identity].join("")
  return namedCounts(cards.filter((card) => sectionOf(card) === "main")).flatMap(({ card }) => {
    const facets = facetsFor(card)
    const colors = facets && facetValue(facets, "colorIdentity")
    return colors !== undefined && [...colors].some((color) => !identity.has(color))
      ? [{ code: "colorIdentity" as const, name: card.name, colors, identity: shown }]
      : []
  })
}

function pairingAbilitiesFromFacets(facets: CardFacets) {
  return new Set(
    (facetValue(facets, "oracleText") ?? facetValue(facets, "keywords") ?? "")
      .split("\n")
      .map((line) =>
        line
          .replace(/\s*\(.*$/, "")
          .replace(/\u2019/g, "'")
          .trim()
          .toLowerCase(),
      ),
  )
}

function pairingTextKnown(facets: CardFacets | undefined): facets is CardFacets {
  return (
    facets !== undefined &&
    (facetValue(facets, "oracleText") !== undefined || facetValue(facets, "keywords") !== undefined)
  )
}

function isUncommonPauperBackground(facets: CardFacets) {
  const front = (facetValue(facets, "typeLine") ?? "").split(" // ")[0] ?? ""
  if (!/\bBackground\b/.test(front)) return false
  const rarity = facetValue(facets, "rarity")
  const pdh = facetValue(facets, "legality:paupercommander")
  const hasUncommon = facetValue(facets, "hasUncommonPrinting") === "true"
  return rarity === "uncommon" || pdh === "restricted" || hasUncommon
}

function formsPauperPair(
  first: { name: string; facets: CardFacets },
  second: { name: string; facets: CardFacets },
) {
  if (normalizeCardName(first.name) === normalizeCardName(second.name)) return false
  const own = pairingAbilitiesFromFacets(first.facets)
  const other = pairingAbilitiesFromFacets(second.facets)
  const isDoctor = (facets: CardFacets) =>
    /\bTime Lord Doctor\b/.test(facetValue(facets, "typeLine") ?? "")
  const both = (ability: string) => own.has(ability) && other.has(ability)
  return (
    both("partner") ||
    both("friends forever") ||
    (own.has(`partner with ${second.name.toLowerCase()}`) &&
      other.has(`partner with ${first.name.toLowerCase()}`)) ||
    (own.has("choose a background") && isUncommonPauperBackground(second.facets)) ||
    (other.has("choose a background") && isUncommonPauperBackground(first.facets)) ||
    (own.has("doctor's companion") && isDoctor(second.facets)) ||
    (other.has("doctor's companion") && isDoctor(first.facets))
  )
}

function pauperCommander<Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
): DeckIssue[] {
  const commanders = namedCounts(cards.filter((card) => sectionOf(card) === "commander")).map(
    ({ card }) => ({ card, facets: facetsFor(card) }),
  )
  const issues = commanders.flatMap(({ card, facets }) => {
    if (!facets) return []
    const pdh = facetValue(facets, "legality:paupercommander")
    if (pdh === "banned")
      return [
        { code: "legality" as const, name: card.name, format: "paupercommander", status: pdh },
      ]
    const commander = facetValue(facets, "legality:commander")
    if (commander && commander !== "legal")
      return [
        {
          code: "legality" as const,
          name: card.name,
          format: "paupercommander",
          status: commander === "banned" ? "banned" : "not_legal",
        },
      ]
    const typeLine = facetValue(facets, "typeLine")
    if (!typeLine) return []
    const front = typeLine.split(" // ")[0] ?? ""
    const rarity = facetValue(facets, "rarity")
    const hasUncommonPrinting = facetValue(facets, "hasUncommonPrinting") === "true"
    const uncommon = rarity === "uncommon" || pdh === "restricted" || hasUncommonPrinting
    const rarityKnown = rarity !== undefined || pdh === "restricted" || hasUncommonPrinting
    if (/\bBackground\b/.test(front)) {
      if (rarityKnown && !uncommon)
        return [
          {
            code: "legality" as const,
            name: card.name,
            format: "paupercommander",
            status: "not_legal",
          },
        ]
      const others = commanders.filter((entry) => entry.card !== card)
      const otherTextUnknown = others.some((entry) => !pairingTextKnown(entry.facets))
      const pairedWithChooseBackground = others.some(
        (entry) =>
          entry.facets && pairingAbilitiesFromFacets(entry.facets).has("choose a background"),
      )
      if (!pairedWithChooseBackground && !otherTextUnknown)
        return [
          {
            code: "legality" as const,
            name: card.name,
            format: "paupercommander",
            status: "not_legal",
          },
        ]
      return []
    }
    const power = facetValue(facets, "power")
    const validType =
      /\bCreature\b/.test(front) ||
      /\bVehicle\b/.test(front) ||
      (/\bSpacecraft\b/.test(front) && power !== undefined)
    if (!validType || (rarityKnown && !uncommon))
      return [
        {
          code: "legality" as const,
          name: card.name,
          format: "paupercommander",
          status: "not_legal",
        },
      ]
    return []
  })
  if (issues.length === 0 && commanders.length === 2) {
    const [first, second] = commanders
    if (
      pairingTextKnown(first.facets) &&
      pairingTextKnown(second.facets) &&
      facetValue(first.facets, "typeLine") &&
      facetValue(second.facets, "typeLine") &&
      !formsPauperPair(
        { name: first.card.name, facets: first.facets },
        { name: second.card.name, facets: second.facets },
      )
    ) {
      return [
        {
          code: "legality" as const,
          name: second.card.name,
          format: "paupercommander",
          status: "not_legal",
        },
      ]
    }
  }
  return issues
}

function lorcanaCopyLimit(facets: CardFacets | undefined, max: number) {
  if (!facets) return undefined
  const limit = facetValue(facets, "maxCopies")
  if (limit === "unlimited") return Infinity
  if (limit !== undefined) {
    const parsed = Number(limit)
    if (Number.isInteger(parsed) && parsed > 0) return parsed
  }
  const text = facetValue(facets, "oracleText") ?? ""
  if (/any number of cards named/i.test(text)) return Infinity
  return max
}

function fabCopyLimit(facets: CardFacets | undefined, max: number, format: string) {
  if (!facets) return max
  const keywords = new Set(facetList(facets, "keywords").map((keyword) => keyword.toLowerCase()))
  if (keywords.has("unlimited")) return Infinity
  if (keywords.has("legendary")) return 1
  if (facetValue(facets, `legality:${format}`) === "restricted") return 1
  return max
}

function lorcanaInkColors<Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
): DeckIssue[] {
  const inks = new Set<string>()
  for (const card of cards) {
    if (sectionOf(card) !== "main") continue
    const facets = facetsFor(card)
    const color = facets && facetValue(facets, "color")
    if (!color) continue
    for (const part of color.split(/[-,]/)) {
      const ink = part.trim()
      if (ink) inks.add(ink)
    }
  }
  const list = [...inks]
  return list.length > LORCANA_MAX_INKS
    ? [{ code: "inkColors", inks: list, max: LORCANA_MAX_INKS }]
    : []
}

const TALENT_PATTERN = [...FAB_TALENTS].sort((a, b) => b.length - a.length).join("|")
const ESSENCE_RE = new RegExp(
  `\\bessence of ((?:${TALENT_PATTERN})\\b(?:(?:\\s*,\\s*(?:and\\s+)?|\\s+and\\s+)(?:${TALENT_PATTERN})\\b)*)`,
  "gi",
)

function fabHeroIdentity(facets: CardFacets) {
  const types = facetList(facets, "types").map((type) => type.toLowerCase())
  const classes = new Set(types.filter((type) => FAB_CLASSES.has(type)))
  const talents = new Set(types.filter((type) => FAB_TALENTS.has(type)))
  const rawKeywords = facetValue(facets, "keywords") ?? ""
  for (const match of rawKeywords.matchAll(ESSENCE_RE)) {
    for (const part of match[1].split(/\s*(?:,|and)\s*/i)) {
      const talent = part.trim().toLowerCase()
      if (FAB_TALENTS.has(talent)) talents.add(talent)
    }
  }
  const allowsAnySpecialization = /specialization cards of any hero in your deck/i.test(
    facetValue(facets, "oracleText") ?? "",
  )
  return { classes, talents, allowsAnySpecialization }
}

function heroMatchesSpecialization(heroName: string, specName: string) {
  const base = heroName.split(",")[0].trim().toLowerCase()
  const target = specName.trim().toLowerCase()
  return (
    base === target ||
    base.startsWith(`${target} `) ||
    base.endsWith(` ${target}`) ||
    base.includes(` ${target} `)
  )
}

function fabDeckCheck<Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
  { expected, minDeck }: { expected: "adult" | "young"; minDeck: number },
): DeckIssue[] {
  const issues: DeckIssue[] = []
  const heroes = cards.filter((card) => sectionOf(card) === "hero")
  for (const { card } of namedCounts(heroes)) {
    const facets = facetsFor(card)
    if (!facets) continue
    const types = new Set(facetList(facets, "types").map((type) => type.toLowerCase()))
    if (types.size === 0) continue
    const isHero = types.has("hero")
    const isYoung = types.has("young")
    const isPitFighter = types.has("pit-fighter")
    const valid = isHero && (expected === "young" ? isYoung : !isYoung && !isPitFighter)
    if (!valid) issues.push({ code: "fabHero", name: card.name, expected })
  }

  const hero = heroes.length === 1 ? heroes[0] : undefined
  const heroFacets = hero && facetsFor(hero)
  const heroIdentity = heroFacets ? fabHeroIdentity(heroFacets) : undefined
  const flagged = new Set<string>()
  const flagOnce = (issue: Extract<DeckIssue, { name: string }>) => {
    const key = `${issue.code}:${normalizeCardName(issue.name)}`
    if (flagged.has(key)) return
    flagged.add(key)
    issues.push(issue)
  }

  let eligibleMain = 0
  for (const card of cards) {
    const section = sectionOf(card)
    if (section !== "main" && section !== "arena") continue
    const facets = facetsFor(card)
    const types = facets ? facetList(facets, "types").map((type) => type.toLowerCase()) : []
    let eligible = true
    if (types.length > 0) {
      const isDeck = types.some((type) => FAB_DECK_TYPES.has(type))
      const isArena = types.some((type) => FAB_ARENA_TYPES.has(type))
      if (section === "main" && !isDeck) {
        if (isArena) flagOnce({ code: "fabSection", name: card.name, expected: "arena" })
        else if (types.includes("hero"))
          flagOnce({ code: "fabSection", name: card.name, expected: "hero" })
        eligible = false
      } else if (section === "arena" && (isDeck || !isArena)) {
        if (isDeck) flagOnce({ code: "fabSection", name: card.name, expected: "main" })
        else if (types.includes("hero"))
          flagOnce({ code: "fabSection", name: card.name, expected: "hero" })
      }
      if (
        hero &&
        heroIdentity &&
        (heroIdentity.classes.size > 0 || heroIdentity.talents.size > 0)
      ) {
        const cardClasses = types.filter((type) => FAB_CLASSES.has(type))
        const cardTalents = types.filter((type) => FAB_TALENTS.has(type))
        const specializations =
          facets !== undefined
            ? facetList(facets, "keywords").flatMap((keyword) => {
                const match = /^(.+?)\s+specialization$/i.exec(keyword)
                return match ? match[1].split(/\s+or\s+/i).map((name) => name.trim()) : []
              })
            : []
        const isSpecialization = specializations.length > 0
        const specializationOk =
          !isSpecialization ||
          heroIdentity.allowsAnySpecialization ||
          specializations.some((spec) => heroMatchesSpecialization(hero.name, spec))
        const specializedForHero = heroIdentity.allowsAnySpecialization && isSpecialization
        const classOk =
          cardClasses.length === 0 || cardClasses.some((cls) => heroIdentity.classes.has(cls))
        const talentOk =
          cardTalents.length === 0 ||
          cardTalents.every((talent) => heroIdentity.talents.has(talent))
        if (!specializationOk || (!specializedForHero && (!classOk || !talentOk))) {
          flagOnce({ code: "fabHeroClass", name: card.name, hero: hero.name })
          eligible = false
        }
      }
    }
    if (section === "main" && eligible) eligibleMain += card.quantity
  }

  if (eligibleMain < minDeck) {
    issues.unshift({
      code: "size",
      sections: ["main"],
      count: eligibleMain,
      target: minDeck,
      exact: false,
    })
  }
  return issues
}

const fabAdultDeck60 = <Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
) => fabDeckCheck(cards, facetsFor, { expected: "adult", minDeck: 60 })

const fabYoungDeck40 = <Card extends RuleCard>(
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
) => fabDeckCheck(cards, facetsFor, { expected: "young", minDeck: 40 })

const DECK_CHECKS = {
  riftboundIdentity,
  commanderIdentity,
  pauperCommander,
  lorcanaInkColors,
  fabAdultDeck60,
  fabYoungDeck40,
} satisfies Record<
  DeckCheckId,
  <Card extends RuleCard>(cards: readonly Card[], facetsFor: FacetsFor<Card>) => DeckIssue[]
>

function ruleIssues<Card extends RuleCard>(
  rule: DeckRule,
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
  format: string,
): DeckIssue[] {
  switch (rule.kind) {
    case "size": {
      const { sections, min, max } = rule
      const count = cards.reduce(
        (total, card) => total + (sections.includes(sectionOf(card)) ? card.quantity : 0),
        0,
      )
      const target =
        min !== undefined && count < min ? min : max !== undefined && count > max ? max : undefined
      return target === undefined
        ? []
        : [{ code: "size", sections, count, target, exact: min === max }]
    }
    case "copies":
      return namedCounts(cards.filter((card) => rule.sections.includes(sectionOf(card)))).flatMap(
        ({ card, count }) => {
          const max =
            rule.allowance === "mtgCardText"
              ? mtgCopyLimit(card.name, facetsFor(card), rule.max)
              : rule.allowance === "lorcanaCardLimit"
                ? lorcanaCopyLimit(facetsFor(card), rule.max)
                : rule.allowance === "fabCardLimit"
                  ? fabCopyLimit(facetsFor(card), rule.max, format)
                  : rule.max
          return max !== undefined && count > max
            ? [{ code: "copies" as const, name: card.name, count, max }]
            : []
        },
      )
    case "unique":
      return namedCounts(cards.filter((card) => sectionOf(card) === rule.section))
        .filter(({ count }) => count > 1)
        .map(({ card, count }) => ({
          code: "unique",
          section: rule.section,
          name: card.name,
          count,
        }))
    case "legal": {
      const checked = rule.sections
        ? cards.filter((card) => rule.sections?.includes(sectionOf(card)))
        : cards
      return namedCounts(checked).flatMap(({ card }) => {
        const facets = facetsFor(card)
        const status = facets && facetValue(facets, `legality:${rule.format}`)
        return status && status !== "legal" && !(rule.allowRestricted && status === "restricted")
          ? [{ code: "legality" as const, name: card.name, format: rule.format, status }]
          : []
      })
    }
    case "check":
      return DECK_CHECKS[rule.check](cards, facetsFor)
  }
}

export function deckIssues<Card extends RuleCard>(
  game: string,
  format: string,
  cards: readonly Card[],
  facetsFor: FacetsFor<Card>,
): DeckIssue[] {
  return (formatDefinition(game, format)?.rules ?? []).flatMap((rule) =>
    ruleIssues(rule, cards, facetsFor, format),
  )
}

export function readsCardDetails(game: string, format?: string) {
  const formats = systemDefinition(game)?.formats ?? []
  return formats.some(
    (candidate) =>
      (format === undefined || candidate.id === format) &&
      candidate.rules?.some(
        (rule) =>
          rule.kind === "check" ||
          rule.kind === "legal" ||
          (rule.kind === "copies" && rule.allowance !== undefined),
      ),
  )
}
