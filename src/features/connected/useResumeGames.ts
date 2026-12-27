import { useEffect, useMemo, useState, useSyncExternalStore } from "react"

import { useAuthAccess } from "@/features/auth/AuthContext"
import { AUTH_LOAD_TIMEOUT_MS } from "@/features/auth/authLoadTimeout"

import {
  type ConnectedGameRepository,
  GUEST_OWNER_ID,
  getResumeIndexRevision,
  hasAnyResumeGame,
  loadNewestResumeGame,
  subscribeResumeIndex,
} from "./persistence"

function useResumeRevision() {
  return useSyncExternalStore(subscribeResumeIndex, getResumeIndexRevision, getResumeIndexRevision)
}

export function useResumeGames(repository: ConnectedGameRepository) {
  const revision = useResumeRevision()
  return useMemo(() => ({ revision, games: repository.loadResumeIndex() }), [repository, revision])
    .games
}

function useRestoreGaveUp(restoring: boolean) {
  const [gaveUp, setGaveUp] = useState(false)
  useEffect(() => {
    if (!restoring) return
    const timer = setTimeout(() => setGaveUp(true), AUTH_LOAD_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [restoring])
  return gaveUp
}

export function useNewestResumeGame(): ReturnType<typeof loadNewestResumeGame> | undefined {
  const revision = useResumeRevision()
  const { isLoaded, isSignedIn, userId, sessionHint } = useAuthAccess()
  const unknownAccount = (!isLoaded || (isSignedIn && !userId)) && !sessionHint
  const gaveUp = useRestoreGaveUp(unknownAccount)
  const waiting = unknownAccount && !gaveUp
  const ownerId = isSignedIn ? userId : (sessionHint?.userId ?? undefined)
  // why: an account that is still loading is not a guest, and must not land in a game played on this phone without one.
  const signedOut = isLoaded ? !isSignedIn : sessionHint?.userId === null
  const resumeOwner = ownerId ?? (signedOut ? GUEST_OWNER_ID : undefined)
  return useMemo(() => {
    if (waiting) return { revision, game: hasAnyResumeGame() ? undefined : null }
    return { revision, game: resumeOwner ? loadNewestResumeGame(resumeOwner) : null }
  }, [resumeOwner, waiting, revision]).game
}
