import { useEffect, useMemo } from "react"

import { createGameFiles } from "@/features/downloads/gameFiles"

import { GAME_FILE_FOLDERS } from "../../../convex/lib/gameFiles"
import { scanModelFolder } from "../../../modules/card-text-reader"

/** why: these run to tens of megabytes a game, so only opening the scanner asks for them. */
export const scanModelFiles = createGameFiles({
  key: "scryve.scanModel.v1",
  published: GAME_FILE_FOLDERS.scanModel,
  folder: scanModelFolder,
})

export function useScanModel(game: string) {
  const installed = scanModelFiles.useInstalled()
  useEffect(() => scanModelFiles.opened(game), [game])
  return useMemo(() => {
    const uris = installed && scanModelFiles.uris(installed, game)
    return uris && { model: uris.model, cards: uris.file }
  }, [installed, game])
}
