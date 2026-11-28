import { useCallback, useEffect, useState } from "react"

export const PHONE_HINT_MS = 4_000
export const PHONE_HINT_FOLD_MS = 600

export type PhoneHint = "shown" | "folding" | "gone"

/**
 * why: the "Play on your phone" pill on each open seat's name. A game that starts fresh shows it; it folds back into the name after a few seconds or at the first life change, whichever comes first, and goes at once when a seat panel opens. A new `gameId` that starts fresh shows it again.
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
    if (phase === "gone") return
    const timer = setTimeout(
      () => setHint({ gameId, phase: phase === "shown" ? "folding" : "gone" }),
      phase === "shown" ? PHONE_HINT_MS : PHONE_HINT_FOLD_MS,
    )
    return () => clearTimeout(timer)
  }, [gameId, phase])

  const dismiss = useCallback(() => setHint({ gameId, phase: "gone" }), [gameId])
  return { phase, dismiss }
}
