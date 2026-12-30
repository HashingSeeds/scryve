import { createGameFiles } from "@/features/downloads/gameFiles"
import { localGameRepository } from "@/features/game/localPersistence"

import { GAME_FILE_FOLDERS } from "../../../convex/lib/gameFiles"
import { ruleEncoder } from "../../../modules/rule-encoder"

function gamesPlayed() {
  const { askWhatYouPlay, playedSystems = [], defaultSystem } = localGameRepository.loadSettings()
  if (askWhatYouPlay) return []
  return defaultSystem ? [...playedSystems, defaultSystem] : playedSystems
}

export const rulesSearchFiles = createGameFiles({
  key: "scryve.rulesSearch.v1",
  published: GAME_FILE_FOLDERS.rulesSearch,
  folder: ruleEncoder?.folder,
  gamesPlayed,
})
