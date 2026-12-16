import { playSystemShortLabel } from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import { buildEnvironment } from "@/utils/buildEnvironment"

import type { CollectionGame } from "./systemCapabilities"

export const COLLECTION_GAMES: readonly CollectionGame[] =
  buildEnvironment() === "production" ? VISIBLE_SYSTEM_IDS : [...VISIBLE_SYSTEM_IDS, "gundam"]

export function collectionGameLabel(game: string) {
  return game === "gundam" ? "Gundam" : playSystemShortLabel(game)
}
