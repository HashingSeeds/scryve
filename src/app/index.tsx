import { useCallback, useEffect, useRef, useState } from "react"
import { AppState, View, type ViewStyle } from "react-native"
import { Redirect, router, useFocusEffect, useLocalSearchParams } from "expo-router"

import { Button } from "@/components/Button"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { SessionRecoveryToast } from "@/features/auth/SessionRecoveryNotice"
import { useAccountEntry } from "@/features/auth/useAccountEntry"
import type { ResumableGame } from "@/features/connected/connectedCopy"
import { useLocalPhoneSeat } from "@/features/connected/LocalPhoneSeatDialog"
import { useNewestResumeGame } from "@/features/connected/useResumeGames"
import { createLocalGame, PLAYER_COLORS } from "@/features/game/domain"
import { localGameRepository, type LocalSettings } from "@/features/game/localPersistence"
import { discardActiveGame, localGamePhase } from "@/features/game/localSession"
import { usePushBoardRules } from "@/features/game/usePushBoardRules"
import { settingsForReturning, settingsForWelcome } from "@/features/game/welcomeSettings"
import { lanPlayAvailable, savedHostedGame } from "@/features/lan/lanAvailability"
import { chooseRulesSearch } from "@/features/rules/rulesSearchDownload"
import { settingsHref } from "@/features/settings/settingsItems"
import { restartIntoNewestUpdate } from "@/features/updates/appUpdate"
import { updateFromStore, useStoreUpdate } from "@/features/updates/storeUpdate"
import { translate } from "@/i18n/translate"
import { CurrentGameScreen } from "@/screens/CurrentGameScreen"
import { NewerGameScreen } from "@/screens/NewerGameScreen"
import { WelcomeScreen } from "@/screens/WelcomeScreen"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

const LAUNCH_HREFS = { decks: "/connected/decks", events: "/events" } as const

const STALE_GAME_HOURS = 24
const STALE_GAME_MS = STALE_GAME_HOURS * 60 * 60 * 1000

function createPreparedGame(value: string | undefined) {
  if (!value) return undefined
  try {
    const input = JSON.parse(value) as unknown
    if (
      typeof input !== "object" ||
      input === null ||
      !Array.isArray((input as { players?: unknown }).players) ||
      (input as { players: unknown[] }).players.length === 0 ||
      !Number.isFinite((input as { startingLife?: unknown }).startingLife)
    )
      return undefined
    return createLocalGame(input as Parameters<typeof createLocalGame>[0])
  } catch {
    return undefined
  }
}

function createFreshGame(prepared: string | undefined, settings: LocalSettings) {
  return (
    createPreparedGame(prepared) ??
    createLocalGame({
      players: Array.from({ length: settings.defaultPlayerCount }, (_, index) => ({
        name: translate("board:playerNames.default", { number: index + 1 }),
        color: PLAYER_COLORS[index],
      })),
      startingLife: settings.defaultStartingLife,
      ...(settings.defaultSystem ? { system: settings.defaultSystem } : {}),
      ...(settings.defaultFormat ? { format: settings.defaultFormat } : {}),
    })
  )
}

function resumeRedirectFor(
  localUpdatedAt: number | undefined,
  destination: string | undefined,
  prepared: string | undefined,
  newest: ResumableGame | null,
) {
  if (destination === "play" || prepared) return null
  if (!newest || newest.updatedAt <= (localUpdatedAt ?? 0)) return null
  return {
    pathname: newest.status === "lobby" ? "/connected/lobby/[gameId]" : "/connected/game/[gameId]",
    params: { gameId: newest.publicId },
  } as const
}

export default function Index() {
  const { prepared, destination } = useLocalSearchParams<{
    prepared?: string
    destination?: string
  }>()
  const auth = useAuthAccess()
  const { onPhoneSeat, phoneSeatDialog } = useLocalPhoneSeat()
  const account = useAccountEntry()
  const pushRules = usePushBoardRules()
  const { themed, theme } = useAppTheme()
  const [settings, setSettings] = useState(() => localGameRepository.loadSettings())
  // why: the board stays mounted across games, so a choice about one stale game must not answer for the next.
  const [oldGameChoice, setOldGameChoice] = useState<{
    gameId: string
    choice: "continue" | "end"
  }>()
  const [activeGame, setActiveGame] = useState(() => localGameRepository.loadActiveGame())
  const [newerGame, setNewerGame] = useState(() => localGameRepository.hasNewerActiveGame())
  const [freshGame, setFreshGame] = useState(() => createFreshGame(prepared, settings))
  const [resumingNearbyGame] = useState(() => lanPlayAvailable() && Boolean(savedHostedGame()))
  const [checkedAt, setCheckedAt] = useState(Date.now)
  const readRevision = useRef<string>(`${prepared}:${localGameRepository.boardRevision()}`)
  const hasMountedFocus = useRef(false)
  const reload = useCallback(
    ({ returning }: { returning: boolean }) => {
      // why: a game goes stale with time, not storage, so a day in the background must still raise the old-game prompt.
      setCheckedAt(Date.now())
      const revision = () => `${prepared}:${localGameRepository.boardRevision()}`
      // why: a reread hands the board new objects, and a fresh game gets new seat ids, so returning to an unchanged board would remount every seat.
      if (readRevision.current === revision()) {
        // why: a finished board passes over a read of the game saved to follow it while its summary is up, so returning to the board hands it that game again. A foreground alone is not the player moving on.
        if (returning) setActiveGame((current) => current && localGameRepository.loadActiveGame())
        return
      }
      const nextSettings = localGameRepository.loadSettings()
      setSettings(nextSettings)
      setActiveGame(localGameRepository.loadActiveGame())
      setNewerGame(localGameRepository.hasNewerActiveGame())
      setFreshGame(createFreshGame(prepared, nextSettings))
      // why: loadSettings can rewrite the saved settings, so the revision is taken after it.
      readRevision.current = revision()
    },
    [prepared],
  )
  const [boardReturns, setBoardReturns] = useState(0)
  useFocusEffect(
    useCallback(() => {
      if (!hasMountedFocus.current) {
        hasMountedFocus.current = true
        return
      }
      setBoardReturns((count) => count + 1)
      reload({ returning: true })
    }, [reload]),
  )
  // why: the board saves without telling this route, so a reopened app rereads the saved game; otherwise the old-game prompt judges, continues, or ends the game this route loaded at launch.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") reload({ returning: false })
    })
    return () => subscription.remove()
  }, [reload])
  const newestResumeGame = useNewestResumeGame()
  const storeUpdate = useStoreUpdate()
  const resumeRedirect = resumeRedirectFor(
    activeGame?.updatedAt,
    destination,
    prepared,
    newestResumeGame ?? null,
  )
  const restoringAccount = newestResumeGame === undefined && destination !== "play" && !prepared

  const started = activeGame !== null && localGamePhase(activeGame) === "playing"
  const stale = activeGame && started ? checkedAt - activeGame.updatedAt >= STALE_GAME_MS : false
  const staleChoice = oldGameChoice?.gameId === activeGame?.id ? oldGameChoice?.choice : undefined

  if (resumingNearbyGame) return <Redirect href="/lan/game" />
  if (resumeRedirect) return <Redirect href={resumeRedirect} />
  if (restoringAccount) return null

  if (settings.askWhatYouPlay && !activeGame && !prepared) {
    const finish = (next: LocalSettings) => {
      localGameRepository.saveSettings(next)
      setSettings(next)
      setFreshGame(createFreshGame(prepared, next))
    }
    return (
      <WelcomeScreen
        onStart={(answers) => {
          finish(settingsForWelcome(localGameRepository.loadSettings(), answers))
          if (answers.rulesSearch !== undefined) chooseRulesSearch(answers.rulesSearch)
        }}
        onReturn={(newestDeck) =>
          finish(settingsForReturning(localGameRepository.loadSettings(), newestDeck))
        }
      />
    )
  }

  if (destination !== "play" && (!activeGame || stale) && settings.launchDestination !== "play") {
    return <Redirect href={LAUNCH_HREFS[settings.launchDestination]} />
  }

  if (newerGame) {
    return (
      <NewerGameScreen
        onCheckForUpdates={restartIntoNewestUpdate}
        storeUpdate={storeUpdate}
        onStoreUpdate={updateFromStore}
        onSupport={() => router.push("/support")}
        onDeleteGame={() => {
          localGameRepository.clearActiveGame()
          setNewerGame(false)
        }}
      />
    )
  }

  if (activeGame && stale && !staleChoice) {
    return (
      <Screen
        preset="auto"
        safeAreaEdges={["top", "bottom"]}
        backgroundColor={theme.colors.surface}
        contentContainerStyle={themed($oldGame)}
      >
        <View style={themed($oldGameCopy)}>
          <Text tx="play:launch.staleTitle" preset="heading" accessibilityRole="header" />
          <Text tx="play:launch.staleMessage" txOptions={{ count: STALE_GAME_HOURS }} />
        </View>
        <View style={themed($oldGameActions)}>
          <Button
            tx="play:launch.continue"
            preset="primary"
            style={themed($primaryAction)}
            onPress={() => setOldGameChoice({ gameId: activeGame.id, choice: "continue" })}
          />
          <Button
            tx="play:launch.finishGame"
            style={themed($secondaryAction)}
            onPress={() => setOldGameChoice({ gameId: activeGame.id, choice: "end" })}
          />
          <Button
            tx="play:discard"
            style={themed($secondaryAction)}
            onPress={() => {
              discardActiveGame("stale_game_prompt")
              // why: Undo on the next board brings this game back, and it should not ask again.
              setOldGameChoice({ gameId: activeGame.id, choice: "continue" })
              setActiveGame(null)
            }}
          />
        </View>
      </Screen>
    )
  }

  return (
    <>
      <CurrentGameScreen
        boardReturns={boardReturns}
        initialGame={activeGame ?? freshGame}
        fresh={!started}
        initialEndOpen={staleChoice === "end"}
        onDecks={() => router.push("/connected/decks")}
        onHistory={() => router.push("/history")}
        onRules={pushRules}
        onSetup={() => router.push("/game/new")}
        onAddDeck={() => router.push("/connected/decks/add")}
        onDeckDetails={(gameId) =>
          router.push({ pathname: "/connected/decks/add", params: { gameId } })
        }
        onOpenDeck={(deckId) =>
          router.push({ pathname: "/connected/decks/[deckId]", params: { deckId } })
        }
        onSettings={(item) => router.push(settingsHref(item))}
        onSupport={() => router.push("/support")}
        onAccount={account.onAccount}
        accountEntry={account.accountEntry}
        onGameDiscarded={() => router.replace({ pathname: "/", params: { destination: "play" } })}
        ownerId={auth.isSignedIn ? auth.userId : undefined}
        onPhoneSeat={onPhoneSeat}
      />
      {phoneSeatDialog}
      <SessionRecoveryToast />
    </>
  )
}

const $oldGame: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  width: "100%",
  maxWidth: 480,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
  paddingVertical: spacing.lg,
})

const $oldGameCopy: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  justifyContent: "center",
  gap: spacing.sm,
})

const $oldGameActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.sm,
})

const $primaryAction: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.xl,
})
const $secondaryAction: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.xl,
  borderWidth: 2,
})
