import { useLocalSearchParams } from "expo-router"

import { useBackToBoard } from "@/features/game/useBackToBoard"
import { LibraryTabs } from "@/features/library/LibraryTabs"
import type { HistorySource } from "@/screens/historyEntries"

export default function HistoryRoute() {
  const { source } = useLocalSearchParams<{ source?: string }>()
  const back = useBackToBoard()
  const initialSource =
    source === "connected" || source === "local" || source === "manual"
      ? (source as HistorySource)
      : undefined
  return <LibraryTabs initial="history" back={back} historySource={initialSource} />
}
