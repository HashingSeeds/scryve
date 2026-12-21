import { useEffect, useState } from "react"

export const PHONE_HINT_FOLD_MS = 600

export type PhoneHint = "shown" | "folding" | "gone"

/**
 * why: the phone hint on each open seat's name. A game that starts fresh shows it; it folds into the name when the board is first played. A new `gameId` that starts fresh shows it again.
 */
export function usePhoneHint(gameId: string, fresh: boolean) {
  const [hint, setHint] = useState<{ gameId: string; phase: PhoneHint }>(() => ({
    gameId,
    phase: fresh ? "shown" : "gone",
  }))
  if (hint.gameId !== gameId) setHint({ gameId, phase: fresh ? "shown" : "gone" })
  else if (hint.phase === "shown" && !fresh) setHint({ gameId, phase: "folding" })
  const phase = hint.gameId === gameId ? hint.phase : fresh ? "shown" : "gone"

  useEffect(() => {
    if (phase !== "folding") return
    const timer = setTimeout(() => setHint({ gameId, phase: "gone" }), PHONE_HINT_FOLD_MS)
    return () => clearTimeout(timer)
  }, [gameId, phase])

  return { phase }
}
