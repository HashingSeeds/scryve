import { router } from "expo-router"

import type { LocalGameAccountInput } from "./localPersistence"
import { startGame } from "./localSession"
import type { LocalSetup } from "./recentSetups"

export function startLocalGame(
  setup: LocalSetup & { account?: LocalGameAccountInput },
  options?: { replacesAbandoned?: boolean },
) {
  const result = startGame(setup, options)
  // why: setup sits above the board it came from, so replacing it would stack a second board that never unmounts.
  if ("started" in result)
    router.dismissTo({
      pathname: "/",
      params: { destination: "play", prepared: JSON.stringify(setup) },
    })
  return result
}
