import { useEffect, useMemo, useState } from "react"
import { Redirect, router } from "expo-router"

import { localGameRepository } from "@/features/game/localPersistence"
import { usePushBoardRules } from "@/features/game/usePushBoardRules"
import { lanPlayAvailable } from "@/features/lan/lanAvailability"
import { lanSession, useLanSession } from "@/features/lan/lanSession"
import { NearbyLogFeed } from "@/features/lan/NearbyLogFeed"
import { useLanGame } from "@/features/lan/useLanGame"
import { settingsHref } from "@/features/settings/settingsItems"
import { ConnectedBoardWithRuntime } from "@/screens/ConnectedBoardScreen"

const backToLobby = () => (router.canGoBack() ? router.back() : router.replace("/lan"))
const backToPlay = () => router.dismissTo({ pathname: "/", params: { destination: "play" } })
const showRecap = (publicId: string) =>
  router.replace({ pathname: "/history/[gameId]", params: { gameId: publicId } })
// why: a host from before finished games were sent leaves a guest nothing to show.
const openRecap = (publicId: string) =>
  localGameRepository.loadHistoryDetail(publicId) ? showRecap(publicId) : backToLobby()
// why: leaving clears the game, and the gameGone effect takes the player to Play without stopping at the lobby's closed screen.
const leaveGame = () => lanSession.leave()
const nearbyPregame = {
  rollFirst: () => lanSession.pregame({ kind: "roll" }),
  chooseFirst: (playerId: string) => lanSession.pregame({ kind: "choose", playerId }),
  keepHand: (_seat: number, mulligans: number) => lanSession.pregame({ kind: "keep", mulligans }),
}
const nearbyPregameWithSkip = {
  ...nearbyPregame,
  skipFirst: () => lanSession.pregame({ kind: "skip" }),
}

export default function LanGameRoute() {
  // why: resuming before useLanGame reads the session puts the saved game on the first render instead of leaving the route.
  useState(() => lanPlayAvailable() && lanSession.resumeHostedGame())
  const runtime = useLanGame()
  const pushRules = usePushBoardRules()
  const {
    projection,
    lobby,
    role,
    status,
    error,
    partners,
    turns,
    logs,
    turnedConditions,
    skipFirst,
  } = useLanSession()
  // why: with no game and no error, the lobby has nothing to show and would say "Connecting…" forever.
  const gameGone = lanPlayAvailable() && !projection && !error
  useEffect(() => {
    if (gameGone) backToPlay()
  }, [gameGone])
  const awayPlayerIds = useMemo(
    () => lobby?.seats.filter((seat) => !seat.connected).map((seat) => seat.key) ?? [],
    [lobby?.seats],
  )
  if (!lanPlayAvailable()) return <Redirect href="/" />
  if (!projection) return error ? <Redirect href="/lan" /> : null
  if (runtime.status !== "ready") return null
  return (
    <ConnectedBoardWithRuntime
      publicId={runtime.projection.publicId}
      ownerId={lanSession.getState().seatKey ?? "nearby"}
      runtime={runtime}
      cloud={false}
      partners={partners}
      turns={role === "host" || turns === true}
      turnedConditions={role === "host" || turnedConditions === true}
      logFeed={role === "host" || logs === true ? NearbyLogFeed : undefined}
      awayPlayerIds={awayPlayerIds}
      onRevealRole={lanSession.revealRole}
      pregame={role === "host" || skipFirst === true ? nearbyPregameWithSkip : nearbyPregame}
      onEndMatch={role === "host" ? lanSession.endMatch : undefined}
      roleRevealOnline={role === "host" || status === "connected"}
      peerLatency={role === "host" ? lanSession.peerLatency : undefined}
      onGameEnded={openRecap}
      onGameAbandoned={leaveGame}
      onLeave={leaveGame}
      onBack={backToLobby}
      onRules={pushRules}
      onSettings={(item) => router.push(settingsHref(item))}
      onSupport={() => router.push("/support")}
    />
  )
}
