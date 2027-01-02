import type { CardFinish } from "../../../convex/lib/cardPricing"
import type { SystemId } from "../../../convex/lib/systems"
import type { CollectorScanProfile } from "../decks/cardScan"

export const STORES = {
  cardkingdom: "Card Kingdom",
  manapool: "Mana Pool",
  tcgplayer: "TCGplayer",
} as const

export type Store = keyof typeof STORES
export type CollectionGame = SystemId
export type ScanProfile = CollectorScanProfile

export interface TcgplayerProductLine {
  readonly productLine: string
  readonly searchSlug: string
  readonly massEntry: boolean
}

const POKEMON_FINISH_VARIANTS = new Set([
  "cosmos holo",
  "galaxy foil",
  "cracked ice holo",
  "water web holo",
  "confetti holo",
  "mirror holo",
  "tinsel holo",
  "crosshatch holo",
  "sequin holo",
  "line holo",
  "sheen holo",
  "mirage holo",
  "sparkle holo",
  "pixel holo",
  "energy symbol pattern",
  "energy symbol holo",
  "energy symbol foil",
  "poké ball",
  "poke ball",
  "poké ball foil",
  "poke ball foil",
  "poké ball pattern",
  "poke ball pattern",
  "master ball foil",
  "master ball pattern",
  "great ball foil",
  "great ball pattern",
  "ultra ball foil",
  "ultra ball pattern",
  "dusk ball",
  "dusk ball foil",
  "dusk ball pattern",
  "love ball",
  "love ball foil",
  "love ball pattern",
  "friend ball",
  "friend ball foil",
  "friend ball pattern",
  "quick ball",
  "quick ball foil",
  "quick ball pattern",
])

const GUNDAM_FINISH_VARIANT = /^(?:(?:sp\s+)?(?:lr|c|u|r)\+{1,2}(?:\s+(?:sp|link rare))?)$/i

export interface SystemCommerceCapabilities {
  readonly printingsAndPrices: boolean
  readonly printingsPackRevision?: string
  readonly scanning: boolean
  readonly deckNameScanning?: boolean
  readonly scanProfile?: ScanProfile
  readonly foilStarDetection?: boolean
  readonly printingLevelIdentity?: boolean
  readonly faceSignatures?: boolean
  readonly finishes: readonly CardFinish[]
  readonly finishVariants?: ReadonlySet<string>
  readonly finishVariantPattern?: RegExp
  readonly stores: readonly Store[]
  readonly tcgplayer?: TcgplayerProductLine
  readonly wantsExample?: string
}

const DEFAULT_CAPABILITIES: SystemCommerceCapabilities = {
  printingsAndPrices: false,
  scanning: false,
  finishes: ["nonfoil"],
  stores: [],
}

export const SYSTEM_COMMERCE_CAPABILITIES: Readonly<
  Record<CollectionGame, SystemCommerceCapabilities>
> = {
  mtg: {
    printingsAndPrices: true,
    // why: bumping this downloads the MTG pack again once on every install, past the CDN's day-long copy, so new set data such as border colors reaches players before the weekly check.
    printingsPackRevision: "borders1",
    scanning: true,
    scanProfile: "magic",
    foilStarDetection: true,
    finishes: ["nonfoil", "foil", "etched"],
    stores: ["cardkingdom", "manapool", "tcgplayer"],
    tcgplayer: {
      productLine: "Magic",
      searchSlug: "magic",
      massEntry: true,
    },
    wantsExample: "sol ring nonfoil\nbattle angels of tyr clb",
  },
  pokemon: {
    printingsAndPrices: true,
    printingsPackRevision: "signatures3",
    scanning: true,
    scanProfile: "pokemon_tcg",
    printingLevelIdentity: true,
    faceSignatures: true,
    finishes: ["nonfoil", "foil", "reverse_holo"],
    finishVariants: POKEMON_FINISH_VARIANTS,
    stores: ["tcgplayer"],
    tcgplayer: {
      productLine: "Pokemon",
      searchSlug: "pokemon",
      massEntry: true,
    },
  },
  ygo: {
    printingsAndPrices: true,
    scanning: true,
    scanProfile: "yugioh",
    finishes: ["nonfoil", "first_ed"],
    stores: ["tcgplayer"],
    tcgplayer: {
      productLine: "YuGiOh",
      searchSlug: "yugioh",
      massEntry: true,
    },
  },
  lorcana: {
    printingsAndPrices: false,
    scanning: false,
    deckNameScanning: true,
    scanProfile: "lorcana",
    finishes: ["nonfoil", "foil"],
    stores: [],
    tcgplayer: {
      productLine: "Lorcana TCG",
      searchSlug: "lorcana-tcg",
      massEntry: false,
    },
  },
  fab: {
    printingsAndPrices: false,
    scanning: false,
    finishes: ["nonfoil", "foil"],
    stores: [],
    tcgplayer: {
      productLine: "Flesh & Blood TCG",
      searchSlug: "flesh-and-blood-tcg",
      massEntry: false,
    },
  },
  onepiece: {
    printingsAndPrices: true,
    scanning: true,
    scanProfile: "onepiece",
    printingLevelIdentity: true,
    finishes: ["nonfoil", "foil"],
    stores: ["tcgplayer"],
    tcgplayer: {
      productLine: "One Piece Card Game",
      searchSlug: "one-piece-card-game",
      massEntry: true,
    },
  },
  gundam: {
    printingsAndPrices: true,
    scanning: true,
    scanProfile: "gundam",
    printingLevelIdentity: true,
    finishes: ["nonfoil", "foil"],
    finishVariantPattern: GUNDAM_FINISH_VARIANT,
    stores: ["tcgplayer"],
    tcgplayer: {
      productLine: "Gundam Card Game",
      searchSlug: "gundam-card-game",
      massEntry: false,
    },
  },
  riftbound: {
    printingsAndPrices: false,
    scanning: false,
    finishes: ["nonfoil", "foil"],
    stores: [],
    tcgplayer: {
      productLine: "Riftbound League of Legends Trading Card Game",
      searchSlug: "riftbound-league-of-legends-trading-card-game",
      massEntry: false,
    },
  },
}

export function systemCommerceCapabilities(game: string | undefined): SystemCommerceCapabilities {
  if (!game) return DEFAULT_CAPABILITIES
  const key = game === "pokemon-ja" ? "pokemon" : game
  if (!(key in SYSTEM_COMMERCE_CAPABILITIES)) return DEFAULT_CAPABILITIES
  return SYSTEM_COMMERCE_CAPABILITIES[key as CollectionGame]
}

export function supportsCardScanning(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).scanning
}

export function supportsDeckScanning(game: string | undefined): boolean {
  const capabilities = systemCommerceCapabilities(game)
  return capabilities.scanning || Boolean(capabilities.deckNameScanning)
}

export function supportsCardPricing(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).printingsAndPrices
}

export function supportsStoreCheckout(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).stores.length > 0
}

export function isSystemFinishVariant(game: string, variant: string | undefined): boolean {
  if (!variant) return false
  const trimmed = variant.trim()
  if (!trimmed || trimmed.includes("·") || trimmed.includes("(")) return false
  const lower = trimmed.toLowerCase()
  if (lower.endsWith(" foil")) return true
  const capabilities = systemCommerceCapabilities(game)
  if (capabilities.finishVariants?.has(lower)) return true
  if (capabilities.finishVariantPattern?.test(trimmed)) return true
  return false
}
