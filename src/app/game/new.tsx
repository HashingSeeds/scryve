import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Platform } from "react-native"
import { router, useFocusEffect, useLocalSearchParams } from "expo-router"

import { useAuthAccess } from "@/features/auth/AuthContext"
import type { CreatedLobby } from "@/features/connected/ConnectedHostSource"
import { ConnectedSetupSource } from "@/features/connected/ConnectedSetupSource"
import {
  LocalGamePublishSource,
  type PublishedGame,
} from "@/features/connected/LocalGamePublishSource"
import { LocalDeckChoicesSource, type DeckChoices } from "@/features/decks/LocalDeckChoicesSource"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { startLocalGame } from "@/features/game/gameSetup"
import { localGameRepository } from "@/features/game/localPersistence"
import {
  blocksNewGame,
  endMatch,
  handOffActiveGame,
  keepsDiscardOffer,
  localGamePhase,
} from "@/features/game/localSession"
import type { LocalGame, MatchSeatOutcome } from "@/features/game/types"
import { lanPlayAvailable } from "@/features/lan/lanAvailability"
import { translate } from "@/i18n/translate"
import {
  NewGameScreen,
  type ConnectedHostFeed,
  type LocalConnectFeed,
  type NewGameMode,
} from "@/screens/NewGameScreen"
import { goBack } from "@/utils/navigation"

function openLobby(lobby: Pick<CreatedLobby, "publicId">) {
  router.replace({ pathname: "/connected/lobby/[gameId]", params: { gameId: lobby.publicId } })
}

/**
 * A published game is live from the first moment, so it opens on the board rather
 * than a lobby, and the local copy is dropped: the server owns it now.
 *
 * Declared at module scope so the publish source sees one stable callback: it feeds
 * a memo whose consumer reports it upward from an effect.
 */
function openPublishedGame({ publicId }: PublishedGame) {
  handOffActiveGame()
  router.replace({
    pathname: "/connected/game/[gameId]",
    params: { gameId: publicId, invite: "1" },
  })
}

export function ReportLocalConnect({
  feed,
  onChange,
}: {
  feed: LocalConnectFeed
  onChange: (feed: LocalConnectFeed) => void
}) {
  const { busy, error, publish } = feed
  useEffect(() => onChange({ busy, error, publish }), [busy, error, publish, onChange])
  return null
}

export default function NewLocalGameRoute() {
  const params = useLocalSearchParams<{
    mode?: string
    setup?: string
    deckId?: string
    afterDiscard?: string
  }>()
  const auth = useAuthAccess()
  const ownerId = auth.configured && auth.isSignedIn ? auth.userId : undefined
  // why: a signed-out setup still offers device decks, so it keeps a stable device owner instead of no account.
  const [deviceOwnerId] = useState(() => localGameRepository.getDeviceId())
  const effectiveOwnerId = ownerId ?? deviceOwnerId
  const [mode, setMode] = useState<NewGameMode>(params.mode === "connected" ? "connected" : "local")
  useEffect(() => {
    if (params.mode !== "connected" && params.mode !== "local") return
    setMode(params.mode)
    // why: clearing mode on native lets a repeated home-screen quick action switch back after a manual tab toggle.
    if (Platform.OS !== "web") router.setParams({ mode: undefined })
  }, [params.mode])
  const [connected, setConnected] = useState<ConnectedHostFeed>()
  const [localConnect, setLocalConnect] = useState<LocalConnectFeed>()
  const [decks, setDecks] = useState<DeckChoices>()
  const [activeGame, setActiveGame] = useState(() => localGameRepository.loadActiveGame())
  const [defaults] = useState(() => localGameRepository.loadSettings())
  const [recentSetups] = useState(() => localGameRepository.loadRecentSetups())
  const [defaultMeSeat] = useState(() => {
    const remembered = localGameRepository.loadMeSeat()
    return remembered === "none" ? undefined : (remembered ?? 0)
  })
  const [initialGame] = useState(activeGame ?? undefined)
  // why: the board that follows a Discard, here or on a deck page's Play, keeps the Undo offer.
  const discardedHere = useRef(params.afterDiscard === "1")
  // why: the flag is for the next board only, so a later reload of this URL (on web) must not carry it again.
  useEffect(() => {
    if (params.afterDiscard) router.setParams({ afterDiscard: undefined })
  }, [params.afterDiscard])
  // why: a match game settled before Keep playing has already changed storage, so setup re-reads on every answer.
  const { finishCurrentThen, sheet } = useFinishCurrentGame({
    ownerId,
    onSettled: () => setActiveGame(localGameRepository.loadActiveGame()),
  })
  useFocusEffect(
    useCallback(() => {
      setActiveGame(localGameRepository.loadActiveGame())
    }, []),
  )
  const phase = activeGame && localGamePhase(activeGame)
  const blocking = blocksNewGame(activeGame)
  const matchEndGame = useMemo((): LocalGame | undefined => {
    if (phase !== "betweenMatchGames" || !activeGame?.match) return undefined
    const latest = localGameRepository.latestMatchGame(activeGame.match.id)
    return latest ? localGameRepository.loadHistoryDetail(latest.id)?.game : undefined
  }, [activeGame, phase])

  function endSetupMatch(outcomes: MatchSeatOutcome[]) {
    if (!activeGame?.match) return
    endMatch(activeGame, activeGame.match.id, outcomes, { rematch: false })
    // why: End match keeps a discarded match game's Undo, so the board Start opens next keeps it too.
    if (localGameRepository.recentlyDiscarded()) discardedHere.current = true
    setActiveGame(null)
  }

  const connectableGame = phase === "playing" && mode === "local" ? activeGame : null
  // why: keep Connect mounted while the account loads after sign-in so pending continuation survives the profile/games fetch, without blocking on lobby-only hosted-game notices.
  const connectAllowed = Boolean(
    connected?.access || connected?.ready || (auth.configured && auth.isSignedIn),
  )

  return (
    <>
      <ConnectedSetupSource onChange={setConnected} onLobbyCreated={openLobby} />
      {ownerId ? <LocalDeckChoicesSource ownerId={ownerId} onChange={setDecks} /> : null}
      {connectableGame ? (
        <LocalGamePublishSource game={connectableGame} onPublished={openPublishedGame}>
          {(feed) => <ReportLocalConnect feed={feed} onChange={setLocalConnect} />}
        </LocalGamePublishSource>
      ) : null}
      <NewGameScreen
        initialDeckId={params.deckId}
        defaults={defaults}
        mode={mode}
        initialGame={initialGame}
        recentSetups={recentSetups}
        localGame={blocking ? activeGame : undefined}
        localMatchEnd={matchEndGame ? { game: matchEndGame, onEnd: endSetupMatch } : undefined}
        account={{ ownerId: effectiveOwnerId, defaultMeSeat, decks: ownerId ? decks : [] }}
        onAddDeck={() => router.push("/connected/decks/add")}
        onResumeLocal={() => goBack("/game/current")}
        finishCurrentThen={(next, keptPlaying) =>
          finishCurrentThen((previous) => {
            // why: End match settles with the match board "dropped" while a discard it kept is still held, so the flag follows the held discard, as setup's End match does.
            if (previous) discardedHere.current = keepsDiscardOffer(previous)
            next()
          }, keptPlaying)
        }
        // why: Play opens plain /game/new before its stored-game state catches up, so a running game's edits must persist on every entry.
        onSavePlayers={
          blocking
            ? (players, account) => {
                // why: a setup edit never moves a running game to another owner, so a device-owned game stays device-owned after sign-in.
                localGameRepository.updateActivePlayers(
                  activeGame.id,
                  players,
                  account && activeGame.account
                    ? { ...account, ownerId: activeGame.account.ownerId }
                    : account,
                )
                setActiveGame(localGameRepository.loadActiveGame())
              }
            : undefined
        }
        onModeChange={setMode}
        onBack={() => goBack({ pathname: "/", params: { destination: "play" } })}
        onStartLocal={(players, startingLife, setup) => {
          const result = startLocalGame(
            { players, startingLife, ...setup },
            { replacesDiscarded: discardedHere.current },
          )
          // why: a Start storage refuses throws before this, so a retry still replaces the discarded game.
          if ("started" in result) discardedHere.current = false
          else setActiveGame(localGameRepository.loadActiveGame())
        }}
        connected={connected}
        localConnect={
          connectableGame && localConnect && connectAllowed
            ? {
                ...localConnect,
                ...(connected?.access
                  ? { access: connected.access }
                  : connected?.guest && connected.signInToHost
                    ? {
                        access: {
                          kind: "signIn" as const,
                          label: translate("connected:setup.signInToHost"),
                          request: connected.signInToHost,
                        },
                      }
                    : {}),
                ready: Boolean(
                  (connected?.ready && !connected?.guest) ||
                  connected?.access ||
                  (connected?.guest && connected.signInToHost),
                ),
              }
            : undefined
        }
        onJoin={() => router.push("/connected/join")}
        onNearby={
          lanPlayAvailable()
            ? (setup) => router.push({ pathname: "/lan", params: { setup: JSON.stringify(setup) } })
            : undefined
        }
        onResumeConnected={(game) =>
          router.replace({
            pathname:
              game.status === "lobby" ? "/connected/lobby/[gameId]" : "/connected/game/[gameId]",
            params: { gameId: game.publicId },
          })
        }
      />
      {sheet}
    </>
  )
}
