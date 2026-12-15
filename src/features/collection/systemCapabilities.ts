import type { CardFinish } from "../../../convex/lib/cardPricing"
import type { SystemId } from "../../../convex/lib/systems"

export const STORES = {
  cardkingdom: "Card Kingdom",
  manapool: "Mana Pool",
  tcgplayer: "TCGplayer",
} as const

export type Store = keyof typeof STORES
export type ScanProfile = "mtg" | "pokemon" | "ygo"

export interface TcgplayerProductLine {
  readonly productLine: string
  readonly searchSlug: string
  readonly massEntry: boolean
}

export interface SystemCommerceCapabilities {
  readonly printingsAndPrices: boolean
  readonly scanning: boolean
  readonly scanProfile?: ScanProfile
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

export const SYSTEM_COMMERCE_CAPABILITIES: Readonly<Record<SystemId, SystemCommerceCapabilities>> =
  {
    mtg: {
      printingsAndPrices: true,
      scanning: true,
      scanProfile: "mtg",
      finishes: ["nonfoil", "foil", "etched"],
      stores: ["cardkingdom", "manapool", "tcgplayer"],
      tcgplayer: {
        productLine: "Magic",
        searchSlug: "magic",
        massEntry: true,
      },
    },
    pokemon: {
      printingsAndPrices: false,
      scanning: false,
      finishes: ["nonfoil", "foil"],
      stores: [],
      tcgplayer: {
        productLine: "Pokemon",
        searchSlug: "pokemon",
        massEntry: true,
      },
    },
    ygo: {
      printingsAndPrices: false,
      scanning: false,
      finishes: ["nonfoil"],
      stores: [],
      tcgplayer: {
        productLine: "YuGiOh",
        searchSlug: "yugioh",
        massEntry: true,
      },
    },
    lorcana: {
      printingsAndPrices: false,
      scanning: false,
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
      printingsAndPrices: false,
      scanning: false,
      finishes: ["nonfoil", "foil"],
      stores: [],
      tcgplayer: {
        productLine: "One Piece Card Game",
        searchSlug: "one-piece-card-game",
        massEntry: true,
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
  return SYSTEM_COMMERCE_CAPABILITIES[game as SystemId]
}

export function supportsCardScanning(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).scanning
}

export function supportsCardPricing(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).printingsAndPrices
}

export function supportsStoreCheckout(game: string | undefined): boolean {
  return systemCommerceCapabilities(game).stores.length > 0
}
