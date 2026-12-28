import { playSystemShortLabel } from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"

import type { CollectionGame } from "./systemCapabilities"

export const COLLECTION_GAMES: readonly CollectionGame[] = VISIBLE_SYSTEM_IDS

export function collectionGameLabel(game: string) {
  return playSystemShortLabel(game)
}

export type CollectionSystem = CollectionGame | "all"
