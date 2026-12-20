import { memo, useCallback, useEffect, useState, type ReactNode } from "react"
import { router, useFocusEffect } from "expo-router"

import { ConvexQueryBoundary } from "@/features/async/ConvexQueryBoundary"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { SessionRecoveryBanner } from "@/features/auth/SessionRecoveryNotice"
import {
  ConnectedHistorySource,
  type ConnectedHistoryFeed,
} from "@/features/connected/ConnectedHistorySource"
import { registerActiveHistorySurface } from "@/features/game/LocalGameClaimPrompt"
import { claimableLocalGames, localGameVisibleTo } from "@/features/game/localGameClaims"
import { localGameRepository } from "@/features/game/localPersistence"
import type { BackAction } from "@/features/game/useBackToBoard"
import type { HistorySource } from "@/screens/historyEntries"
import { HistoryScreen } from "@/screens/HistoryScreen"
import { captureAnalytics } from "@/utils/analytics"

function ReportHistory({
  feed,
  ownerId,
  onChange,
}: {
  feed: ConnectedHistoryFeed
  ownerId?: string
  onChange: (value: { ownerId?: string; feed: ConnectedHistoryFeed }) => void
}) {
  useEffect(() => onChange({ ownerId, feed }), [feed, ownerId, onChange])
  return null
}

const HistoryConnection = memo(function HistoryConnection({
  ownerId,
  onChange,
}: {
  ownerId?: string
  onChange: (value: { ownerId?: string; feed: ConnectedHistoryFeed }) => void
}) {
  return (
    <ConvexQueryBoundary
      resetKey={ownerId}
      fallback={({ retry }) => (
        <ReportHistory
          ownerId={ownerId}
          onChange={onChange}
          feed={{
            page: { status: "unavailable", retry },
            migration: { status: "complete" },
          }}
        />
      )}
    >
      <ConnectedHistorySource>
        {(feed) => <ReportHistory ownerId={ownerId} onChange={onChange} feed={feed} />}
      </ConnectedHistorySource>
    </ConvexQueryBoundary>
  )
})

export function HistoryTab({
  back,
  headerRight,
  initialSource,
  inTabBar = false,
  active = true,
}: {
  back: BackAction
  headerRight?: ReactNode
  initialSource?: HistorySource
  inTabBar?: boolean
  active?: boolean
}) {
  useFocusEffect(
    useCallback(() => {
      if (active) captureAnalytics("stats_viewed", { surface: "history" })
    }, [active]),
  )
  useEffect(() => (active ? registerActiveHistorySurface() : undefined), [active])
  const auth = useAuthAccess()
  // why: the claim picker stays closed while a game is running, so the link would do nothing.
  const [gameRunning, setGameRunning] = useState(() => localGameRepository.hasRunningGame())
  useFocusEffect(
    useCallback(() => {
      setGameRunning(localGameRepository.hasRunningGame())
    }, []),
  )
  const [connected, setConnected] = useState<{ ownerId?: string; feed: ConnectedHistoryFeed }>()
  const signedIn = auth.configured && auth.isSignedIn
  const connectedSignedIn = signedIn && auth.sessionRecovery?.kind !== "rejected"
  const [history, setHistory] = useState(() => localGameRepository.loadHistory())
  useEffect(
    () => localGameRepository.onHistoryChanged(() => setHistory(localGameRepository.loadHistory())),
    [],
  )
  // why: a game claimed by one account stays private to it on a shared device; unclaimed games stay visible to everyone except the accounts that declined them.
  const games = history.filter((game) =>
    localGameVisibleTo(game, signedIn ? auth.userId : undefined),
  )
  const ownerId = signedIn ? auth.userId : undefined
  const hasPastGames =
    ownerId !== undefined && !gameRunning && claimableLocalGames(history, ownerId).length > 0
  const openAddMatch = () => router.push("/connected/decks/match")
  return (
    <>
      {connectedSignedIn ? (
        <HistoryConnection ownerId={auth.userId} onChange={setConnected} />
      ) : null}
      <HistoryScreen
        games={games}
        initialSource={initialSource}
        onBack={back.onPress}
        back={back}
        headerRight={headerRight}
        inTabBar={inTabBar}
        onSelectLocal={(gameId: string) =>
          router.push({ pathname: "/history/[gameId]", params: { gameId } })
        }
        onSelectConnected={(gameId: string) =>
          router.push({ pathname: "/history/[gameId]", params: { gameId, source: "connected" } })
        }
        onSelectManual={(publicId: string) =>
          router.push({ pathname: "/history/match/[publicId]", params: { publicId } })
        }
        onLogGame={() => router.push("/history/log")}
        {...(ownerId !== undefined && hasPastGames
          ? { onAddPastGames: () => localGameRepository.reopenClaims(ownerId) }
          : {})}
        {...(signedIn ? { onAddMatch: openAddMatch } : {})}
        headerNotice={auth.configured ? <SessionRecoveryBanner surface="history" /> : undefined}
        connected={
          connectedSignedIn && auth.userId !== undefined && connected?.ownerId === auth.userId
            ? connected?.feed
            : undefined
        }
      />
    </>
  )
}
