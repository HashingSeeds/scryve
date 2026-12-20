import { useBackToBoard } from "@/features/game/useBackToBoard"
import { LibraryTabs } from "@/features/library/LibraryTabs"

export default function EventsRoute() {
  const back = useBackToBoard()
  return <LibraryTabs initial="events" back={back} />
}
