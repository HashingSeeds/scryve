import { Activity, memo, useCallback, useEffect, useRef, useState } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { router, useFocusEffect } from "expo-router"

import { AppTabBar, type AppTab } from "@/components/AppTabBar"
import { useAccountEntry } from "@/features/auth/useAccountEntry"
import { CardsCollection } from "@/features/collection/CardsCollection"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { CardSearch } from "@/features/decks/CardSearchScreen"
import { DeckLibrary } from "@/features/decks/DeckLibrary"
import { localGameRepository } from "@/features/game/localPersistence"
import { isPlaySystemId, playSystemFormat, playSystemId } from "@/features/game/playSystems"
import type { BackAction } from "@/features/game/useBackToBoard"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import { captureAnalytics } from "@/utils/analytics"

export function LibraryTabs({
  initial,
  focus,
  back,
  decksSystem,
  cardsGame,
  scan,
}: {
  initial: AppTab
  focus?: string
  back: BackAction
  decksSystem?: string
  cardsGame?: string
  scan?: boolean
}) {
  const [tab, setTab] = useState(initial)
  useEffect(() => {
    if (focus) setTab(initial)
  }, [focus, initial])
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, []),
  )
  const [opened, setOpened] = useState<ReadonlySet<AppTab>>(() => new Set([initial]))
  const account = useAccountEntry()
  const [cardsSystem, setCardsSystem] = useState<CollectionGame>(
    () =>
      COLLECTION_GAMES.find((id) => id === cardsGame) ??
      playSystemId(localGameRepository.loadActiveGame()?.system),
  )
  // why: the scanner opens with the first collection only unless the user switched games from inside the scanner.
  const [scanFirst, setScanFirst] = useState<boolean | "switch" | undefined>(scan)
  const chooseCardsSystem = useCallback(
    (system: CollectionGame, options?: { keepScanning?: boolean }) => {
      setScanFirst(options?.keepScanning ? "switch" : false)
      setCardsSystem(system)
    },
    [],
  )
  const shelfSystem = useRef<string>(undefined)
  const rememberShelfSystem = useCallback((system: string) => {
    shelfSystem.current = system
  }, [])
  useFocusEffect(
    useCallback(() => {
      if (tab === "decks") captureAnalytics("deck_used", { feature: "library" })
    }, [tab]),
  )

  return (
    <View style={$fill}>
      {TABS.map((id) => (
        // why: a tab not yet opened renders at idle priority while hidden, so its first tap only shows it; once opened it stays mounted, since hiding it again would drop its Convex subscriptions.
        <Activity key={id} mode={opened.has(id) ? "visible" : "hidden"}>
          <View style={tab === id ? $fill : $hidden}>
            {id === "decks" ? (
              <DecksTab
                back={back}
                initialSystem={decksSystem}
                onSystemChange={rememberShelfSystem}
              />
            ) : (
              <CardsTab
                active={focused && tab === "cards"}
                back={back}
                system={cardsSystem}
                scan={scanFirst}
                onSystemChange={chooseCardsSystem}
              />
            )}
          </View>
        </Activity>
      ))}
      <AppTabBar
        tab={tab}
        onSelect={(next) => {
          if (next === "cards" && !opened.has("cards") && isPlaySystemId(shelfSystem.current))
            chooseCardsSystem(shelfSystem.current)
          setOpened((current) => (current.has(next) ? current : new Set([...current, next])))
          setTab(next)
        }}
        utility={{
          accountEntry: account.accountEntry,
          onAccount: account.onAccount,
          onHistory: () => router.push("/history"),
          onSettings: () => router.push("/settings"),
          onSupport: () => router.push("/support"),
        }}
      />
    </View>
  )
}

const DecksTab = memo(function DecksTab({
  back,
  initialSystem,
  onSystemChange,
}: {
  back: BackAction
  initialSystem?: string
  onSystemChange: (system: string) => void
}) {
  const navigating = useRef(false)
  useFocusEffect(
    useCallback(() => {
      navigating.current = false
      return () => {
        navigating.current = false
      }
    }, []),
  )
  return (
    <DeckLibrary
      initialSystem={initialSystem}
      back={back}
      onAddDeck={() => {
        if (navigating.current) return
        navigating.current = true
        router.navigate("/connected/decks/add")
      }}
      onSystemChange={onSystemChange}
      onSelect={(deck) => {
        if (navigating.current) return
        navigating.current = true
        router.navigate({
          pathname: "/connected/decks/[deckId]",
          params: {
            deckId: deck.deckId,
            ...(deck.reviewChanges ? { reviewChanges: "true" } : {}),
            deckName: deck.name,
            deckGame: deck.game,
            deckFormat: deck.format,
            ...(deck.cardQuantity !== undefined
              ? { deckCardQuantity: String(deck.cardQuantity) }
              : {}),
          },
        })
      }}
    />
  )
})

const CardsTab = memo(function CardsTab({
  active,
  back,
  system,
  scan,
  onSystemChange,
}: {
  active: boolean
  back: BackAction
  system: CollectionGame
  scan?: boolean | "switch"
  onSystemChange: (system: CollectionGame, options?: { keepScanning?: boolean }) => void
}) {
  const shared = {
    game: system,
    format: system === "gundam" ? "" : playSystemFormat(system),
    back,
    onGameChange: onSystemChange,
  }
  return prereleaseBuild() ? (
    <CardsCollection key={system} {...shared} scan={scan} active={active} />
  ) : (
    <CardSearch
      key={system}
      {...shared}
      onGameChange={(next) => onSystemChange(next)}
      presentation="screen"
      onClose={back.onPress}
    />
  )
})

const TABS: readonly AppTab[] = ["decks", "cards"]

const $fill: ViewStyle = { flex: 1 }
const $hidden: ViewStyle = { display: "none" }
