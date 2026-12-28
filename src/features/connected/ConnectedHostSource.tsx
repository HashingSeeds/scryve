import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useMutation, usePaginatedQuery } from "convex/react"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { remotePage } from "@/features/async/remoteState"
import { useAuthAccess } from "@/features/auth/AuthContext"
import type { ResumableGame } from "@/features/connected/connectedCopy"
import {
  listGuestSessions,
  loadGuestDisplayName,
  loadGuestToken,
  removeGuestSession,
  saveGuestSession,
} from "@/features/connected/guestSession"
import { createLobbyIdentifiers } from "@/features/connected/identifiers"
import {
  connectedDeploymentScope,
  ConnectedGameRepository,
  GUEST_OWNER_ID,
} from "@/features/connected/persistence"
import {
  useConnectedProfile,
  type ConnectedProfileState,
} from "@/features/connected/useConnectedProfile"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { useResumeGames } from "@/features/connected/useResumeGames"
import { MAX_PLAYERS } from "@/features/game/domain"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { NO_PLAY_SYSTEM } from "@/features/game/playSystems"
import { translate, translateForStorage } from "@/i18n/translate"
import type { ConnectedHostFeed } from "@/screens/NewGameScreen"
import { captureAnalytics } from "@/utils/analytics"
import { convexErrorCode, convexErrorMessage } from "@/utils/convexError"

import { PLAYABLE_VARIANTS } from "./playableVariants"
import { api } from "../../../convex/_generated/api"
import { PLAYER_COLOR_CHOICES } from "../../../convex/lib/appearance"

export interface CreatedLobby {
  publicId: string
  inviteToken: string
  manualCode: string
  guestToken?: string
}

export function ConnectedHostSource({
  guestMode = false,
  onLobbyCreated,
  children,
}: {
  guestMode?: boolean
  onLobbyCreated: (lobby: CreatedLobby) => void
  children: (feed: ConnectedHostFeed) => ReactNode
}) {
  const connectedProfile = useConnectedProfile()
  return (
    <ConvexQueryBoundary
      resetKey={guestMode ? "guest" : connectedProfile.profile?.userId}
      fallback={({ retry }) =>
        children({
          ready: false,
          busy: false,
          error: translate("connected:host.checkFailed"),
          retry,
          host: () => undefined,
          exitGame: async () => false,
        })
      }
    >
      <ConnectedHostQuerySource
        guestMode={guestMode}
        connectedProfile={connectedProfile}
        onLobbyCreated={onLobbyCreated}
      >
        {children}
      </ConnectedHostQuerySource>
    </ConvexQueryBoundary>
  )
}

function ConnectedHostQuerySource({
  guestMode,
  connectedProfile,
  onLobbyCreated,
  children,
}: {
  guestMode: boolean
  connectedProfile: ConnectedProfileState
  onLobbyCreated: (lobby: CreatedLobby) => void
  children: (feed: ConnectedHostFeed) => ReactNode
}) {
  const auth = useAuthAccess()
  const isWebSocketConnected = useConvexOnline()
  const createLobby = useMutation(api.games.createLobby)
  const localRepository = useMemo(() => new LocalGameRepository(), [])
  const deviceId = useMemo(() => localRepository.getDeviceId(), [localRepository])
  const connectedUserId = guestMode ? undefined : connectedProfile.profile?.userId
  const resumeRepository = useMemo(
    () =>
      new ConnectedGameRepository(
        undefined,
        guestMode ? GUEST_OWNER_ID : (connectedUserId ?? "anonymous"),
        {},
        connectedDeploymentScope(),
      ),
    [connectedUserId, guestMode],
  )
  const migrationRepository = useMemo(
    () => (connectedUserId ? resumeRepository : null),
    [resumeRepository, connectedUserId],
  )
  const migrateMemberships = useMutation(api.games.migrateMyGameMemberships)
  const leaveGame = useMutation(api.games.leaveMyGame)
  const abandonGame = useMutation(api.games.abandonGame)
  const [hostError, setHostError] = useState<string>()
  const [guestRateLimited, setGuestRateLimited] = useState(false)
  const [exitError, setExitError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const hostingRef = useRef(false)
  const ready = !guestMode && connectedProfile.status === "ready"
  const activeGames = usePaginatedQuery(
    api.games.activeConnectedGames,
    ready ? { variants: PLAYABLE_VARIANTS, maxSeats: MAX_PLAYERS } : "skip",
    {
      initialNumItems: 10,
    },
  )
  const activeGamesState = useMemo(
    () => (ready ? remotePage(activeGames, 10) : { status: "loading" as const }),
    [ready, activeGames],
  )
  const hasHostedGame =
    !guestMode &&
    activeGamesState.status === "ready" &&
    activeGamesState.items.some((game) => game.isHost)
  const preparationStatus = guestMode
    ? undefined
    : connectedProfile.status === "loading"
      ? translate("connected:setup.connecting")
      : ready && activeGamesState.status === "loading"
        ? translate("connected:host.checkingGames")
        : undefined
  const hostReady = guestMode ? isWebSocketConnected : ready && activeGamesState.status === "ready"

  useEffect(() => {
    if (!guestMode) setGuestRateLimited(false)
  }, [guestMode])

  useEffect(() => {
    if (!ready || !migrationRepository || migrationRepository.isMembershipMigrationComplete())
      return
    let cancelled = false
    void (async () => {
      let cursor: string | null = null
      let isDone = false
      while (!isDone && !cancelled) {
        const result: { continueCursor: string; isDone: boolean } = await migrateMemberships({
          cursor,
        })
        cursor = result.continueCursor
        isDone = result.isDone
      }
      if (!cancelled) migrationRepository.markMembershipMigrationComplete()
    })().catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [migrateMemberships, migrationRepository, ready])

  useEffect(() => {
    if (!connectedUserId || activeGamesState.status !== "ready") return
    resumeRepository.syncResumeIndex(
      activeGamesState.items as readonly ResumableGame[],
      activeGamesState.nextPage.status === "exhausted",
    )
  }, [connectedUserId, resumeRepository, activeGamesState])
  const cachedResumeGames = useResumeGames(resumeRepository)

  async function host(setup: Parameters<ConnectedHostFeed["host"]>[0]) {
    if (hostingRef.current) return
    captureAnalytics("connection_attempt", { action: "create", stage: "started" })
    if (guestMode ? !isWebSocketConnected : connectedProfile.status === "offline") {
      captureAnalytics("connection_attempt", {
        action: "create",
        stage: "failed",
        reason: "offline",
      })
      setHostError(translate("connected:host.reconnectToHost"))
      return
    }
    if (!guestMode && (connectedProfile.status !== "ready" || !hostReady)) {
      captureAnalytics("connection_attempt", {
        action: "create",
        stage: "failed",
        reason: "profile",
      })
      setHostError(
        connectedProfile.status === "error"
          ? connectedProfile.message
          : (preparationStatus ?? translate("connected:host.profileNotReady")),
      )
      return
    }
    hostingRef.current = true
    let requestSucceeded = false
    try {
      setBusy(true)
      setHostError(undefined)
      setGuestRateLimited(false)
      const ids = await createLobbyIdentifiers()
      const { system, hostDisplayName: requestedHostName, ...lobbySetup } = setup
      const hostDisplayName = guestMode
        ? requestedHostName?.trim() ||
          loadGuestDisplayName() ||
          translateForStorage("board:playerNames.default", { number: 1 })
        : connectedProfile.status === "ready"
          ? connectedProfile.profile.displayName
          : translateForStorage("board:playerNames.default", { number: 1 })
      const previousGuestHostToken = guestMode
        ? listGuestSessions().find((session) => session.isHost)?.guestToken
        : undefined
      const lobby = await createLobby({
        ...ids,
        ...lobbySetup,
        system: system ?? NO_PLAY_SYSTEM,
        hostDisplayName,
        hostColor: PLAYER_COLOR_CHOICES[0],
        deviceId,
        editsAnySeat: true,
        maxSeats: MAX_PLAYERS,
        ...(previousGuestHostToken ? { replaceGuestToken: previousGuestHostToken } : {}),
      })
      if (guestMode && lobby.guestToken) {
        saveGuestSession({
          publicId: lobby.publicId,
          guestToken: lobby.guestToken,
          seat: 1,
          isHost: true,
          displayName: hostDisplayName,
        })
      }
      requestSucceeded = true
      captureAnalytics("connection_attempt", { action: "create", stage: "succeeded" })
      localRepository.rememberSetup({ mode: "connected", lobby: setup })
      onLobbyCreated(lobby)
    } catch (cause) {
      if (!requestSucceeded)
        captureAnalytics("connection_attempt", {
          action: "create",
          stage: "failed",
          reason: "request",
        })
      if (guestMode && convexErrorCode(cause) === "guest_rate_limited") {
        setGuestRateLimited(true)
        return
      }
      setHostError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:host.createFailed"),
        ),
      )
    } finally {
      hostingRef.current = false
      setBusy(false)
    }
  }

  async function exitGame(game: ResumableGame) {
    if (busy) return false
    if (guestMode ? !isWebSocketConnected : connectedProfile.status === "offline") {
      setExitError(translate("connected:host.reconnectToExit"))
      return false
    }
    if (!hostReady) {
      setExitError(preparationStatus ?? translate("connected:host.profileNotReady"))
      return false
    }
    try {
      setBusy(true)
      setExitError(undefined)
      const guestToken = guestMode ? loadGuestToken(game.publicId) : undefined
      const guestArg = guestToken ? { guestToken } : {}
      if (game.isHost) await abandonGame({ publicId: game.publicId, ...guestArg })
      else await leaveGame({ publicId: game.publicId, deviceId, ...guestArg })
      resumeRepository.removeResumeEntry(game.publicId)
      if (guestMode) removeGuestSession(game.publicId)
      return true
    } catch (cause) {
      setExitError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:host.exitFailed"),
        ),
      )
      return false
    } finally {
      setBusy(false)
    }
  }

  return children({
    ready: hostReady,
    guest: guestMode,
    guestRateLimited,
    clearGuestLimit: () => setGuestRateLimited(false),
    busy,
    status: preparationStatus,
    blockedReason: guestMode
      ? !isWebSocketConnected
        ? translate("connected:host.offline")
        : undefined
      : connectedProfile.status === "offline"
        ? translate("connected:host.offline")
        : hasHostedGame
          ? translate("connected:host.alreadyHosting")
          : undefined,
    error: guestMode
      ? hostError
      : (hostError ?? (connectedProfile.status === "error" ? connectedProfile.message : undefined)),
    exitError,
    retry: guestMode
      ? undefined
      : connectedProfile.status === "error" && connectedProfile.reason !== "sync"
        ? auth.openAuth
        : connectedProfile.retry,
    ...(!guestMode && activeGamesState.status === "ready"
      ? {
          activeGames: activeGamesState.items as readonly ResumableGame[],
          activeGamesNextPage: activeGamesState.nextPage,
        }
      : cachedResumeGames.length
        ? { activeGames: cachedResumeGames }
        : {}),
    host: (setup) => void host(setup),
    exitGame,
  })
}
