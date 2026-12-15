import { useEffect } from "react"
import { useQuery_experimental } from "convex/react"

import { useAuthAccess } from "@/features/auth/AuthContext"

import { GAME_RULES, RULES_TEXT_IN_APP, type GameRules } from "./gameRules"
import type { RemoteTextRules } from "./rulesCatalog"
import { applyLiveRulesPointers } from "./rulesSource"
import { api } from "../../../convex/_generated/api"
import { isAllowedRulesSourceUrl, isRemoteRulesGame } from "../../../convex/lib/rulesSources"

function isRemoteTextRules(value: GameRules): value is RemoteTextRules {
  return value.kind === "text" && value.format !== "bundled"
}

function LiveRulesSourcesSync() {
  const query = useQuery_experimental({ query: api.rulesSources.latest, args: {} })
  const sources = query.status === "success" ? query.data : undefined

  useEffect(() => {
    if (!sources?.length) return
    const updates = sources.flatMap((entry) => {
      if (!isRemoteRulesGame(entry.game) || !isAllowedRulesSourceUrl(entry.game, entry.url)) {
        return []
      }
      const catalog = GAME_RULES[entry.game]
      return isRemoteTextRules(catalog)
        ? [{ source: catalog, pointer: { url: entry.url, version: entry.version } }]
        : []
    })
    if (updates.length > 0) applyLiveRulesPointers(updates)
  }, [sources])

  return null
}

export function RulesSourcesSync() {
  const auth = useAuthAccess()
  if (!RULES_TEXT_IN_APP || !auth.configured) return null
  return <LiveRulesSourcesSync />
}
