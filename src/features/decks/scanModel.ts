import { useEffect, useMemo } from "react"

import { createGameFiles } from "@/features/downloads/gameFiles"

import { GAME_FILE_FOLDERS } from "../../../convex/lib/gameFiles"
import { scanModelFolder } from "../../../modules/card-text-reader"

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
    return uris && { model: uris.model, coreMl: uris.coreMl, cards: uris.file }
  }, [installed, game])
}
