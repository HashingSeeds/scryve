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
  readonly stores: readonly Store[]
  readonly tcgplayer?: TcgplayerProductLine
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
    // why: bumping this downloads the MTG pack again once on every install, past the CDN's day-long copy, for the foil-treatment variant column added in schema 11.
    printingsPackRevision: "variants1",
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
  },
  pokemon: {
    printingsAndPrices: true,
    // why: bumping this downloads the Pokémon pack again once on every install, past the CDN's day-long copy, for linked variant rows and their face signatures.
    printingsPackRevision: "signatures2",
    scanning: true,
    scanProfile: "pokemon_tcg",
    printingLevelIdentity: true,
    faceSignatures: true,
    finishes: ["nonfoil", "foil", "reverse_holo"],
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
  if (!game || !(game in SYSTEM_COMMERCE_CAPABILITIES)) return DEFAULT_CAPABILITIES
  return SYSTEM_COMMERCE_CAPABILITIES[game as CollectionGame]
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
