import { scanModelFiles } from "@/features/decks/scanModel"
import { rulesSearchFiles } from "@/features/rules/rulesSearchFiles"

import { gameFilesIn } from "../../../convex/lib/gameFiles"

export function useDownloadedMegabytes() {
  const installedFiles = [rulesSearchFiles.useInstalled(), scanModelFiles.useInstalled()]
  return Math.round(
    installedFiles
      .flatMap((installed) => (installed ? gameFilesIn(installed) : []))
      .reduce((sum, { bytes }) => sum + bytes, 0) / 1e6,
  )
}
