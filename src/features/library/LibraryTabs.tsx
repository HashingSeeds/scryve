import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { router, useFocusEffect } from "expo-router"

import { AppTabBar, type AppTab } from "@/components/AppTabBar"
import { AppUtilityHeaderButton } from "@/components/AppUtilityMenu"
import { useAccountEntry } from "@/features/auth/useAccountEntry"
import { CardsCollection, type CollectionSystem } from "@/features/collection/CardsCollection"
import { COLLECTION_GAMES } from "@/features/collection/collectionGames"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { CardSearch } from "@/features/decks/CardSearchScreen"
import { DeckLibrary } from "@/features/decks/DeckLibrary"
import { useEventsEntry } from "@/features/events/openEvents"
import { localGameRepository } from "@/features/game/localPersistence"
import { playSystemFormat, playSystemId } from "@/features/game/playSystems"
import type { BackAction } from "@/features/game/useBackToBoard"
import { HistoryTab } from "@/features/history/HistoryTab"
import { prereleaseBuild } from "@/features/updates/appUpdate"
import type { DeckSelection } from "@/screens/DecksScreen"
import type { HistorySource } from "@/screens/historyEntries"
import { captureAnalytics } from "@/utils/analytics"

export function LibraryTabs({
  initial,
  focus,
  back,
  decksSystem,
  cardsGame,
  historySource,
  scan,
}: {
  initial: AppTab
  focus?: string
  back: BackAction
  decksSystem?: string
  cardsGame?: string
  historySource?: HistorySource
  scan?: boolean
}) {
  const eventsEntry = useEventsEntry()
  const showEvents = Boolean(eventsEntry) || initial === "events"
  const [tab, setTab] = useState(initial)
  const [focused, setFocused] = useState(true)
  useFocusEffect(
    useCallback(() => {
      setFocused(true)
      return () => setFocused(false)
    }, []),
  )
  const [opened, setOpened] = useState<ReadonlySet<AppTab>>(() => new Set([initial]))
  const account = useAccountEntry()
  const [myCardsSystem, setMyCardsSystem] = useState<CollectionSystem>(() => {
    const requested = decksSystem ?? (initial === "cards" ? cardsGame : undefined)
    return COLLECTION_GAMES.find((id) => id === requested) ?? "all"
  })
  const [searchGame, setSearchGame] = useState<CollectionGame>(
    () =>
      COLLECTION_GAMES.find((id) => id === cardsGame) ??
      COLLECTION_GAMES.find((id) => id === decksSystem) ??
      playSystemId(localGameRepository.loadActiveGame()?.system),
  )
  const openedRef = useRef(opened)
  openedRef.current = opened
  const myCardsSystemRef = useRef(myCardsSystem)
  myCardsSystemRef.current = myCardsSystem
  const selectTab = useCallback((next: AppTab) => {
    if (
      next === "search" &&
      !openedRef.current.has("search") &&
      myCardsSystemRef.current !== "all"
    ) {
      setSearchGame(myCardsSystemRef.current)
    }
    setOpened((current) => (current.has(next) ? current : new Set([...current, next])))
    setTab(next)
  }, [])
  useEffect(() => {
    if (focus) selectTab(initial)
  }, [focus, initial, selectTab])
  useFocusEffect(
    useCallback(() => {
      if (tab === "cards") captureAnalytics("deck_used", { feature: "library" })
    }, [tab]),
  )

  const utility = useMemo(
    () => ({
      accountEntry: account.accountEntry,
      onAccount: account.onAccount,
      onSettings: () => router.push("/settings"),
      onSupport: () => router.push("/support"),
    }),
    [account.accountEntry, account.onAccount],
  )
  const headerUtility = useMemo(() => <AppUtilityHeaderButton utility={utility} />, [utility])
  const historyOpened = opened.has("history")
  const eventsOpened = showEvents && opened.has("events")

  return (
    <View style={$fill}>
      {PRELOADED_TABS.map((id) => (
        // why: a tab not yet opened renders at idle priority while hidden, so its first tap only shows it; once opened it stays mounted, since hiding it again would drop its Convex subscriptions.
        <Activity key={id} mode={opened.has(id) ? "visible" : "hidden"}>
          <View style={tab === id ? $fill : $hidden}>
            {id === "cards" ? (
              <MyCardsTab
                active={focused && tab === "cards"}
                back={back}
                system={myCardsSystem}
                scan={scan}
                ownerId={account.ownerId}
                canSharePullList={Boolean(account.isSignedIn)}
                onRequestSignIn={account.requestSignIn}
                headerUtility={headerUtility}
                onSystemChange={setMyCardsSystem}
              />
            ) : (
              <SearchTab
                active={focused && tab === "search"}
                back={back}
                system={searchGame}
                headerUtility={headerUtility}
                onSystemChange={setSearchGame}
              />
            )}
          </View>
        </Activity>
      ))}
      {historyOpened ? (
        <View style={tab === "history" ? $fill : $hidden}>
          <HistoryTab
            back={back}
            headerRight={headerUtility}
            initialSource={historySource}
            inTabBar
            active={focused && tab === "history"}
          />
        </View>
      ) : null}
      {eventsOpened ? (
        <View style={tab === "events" ? $fill : $hidden}>
          <LazyEventsTab back={back} headerRight={headerUtility} inTabBar />
        </View>
      ) : null}
      <AppTabBar tab={tab} showEvents={showEvents} onSelect={selectTab} />
    </View>
  )
}

const MyCardsTab = memo(function MyCardsTab({
  active,
  back,
  system,
  scan,
  ownerId,
  canSharePullList,
  onRequestSignIn,
  headerUtility,
  onSystemChange,
}: {
  active: boolean
  back: BackAction
  system: CollectionSystem
  scan?: boolean
  ownerId?: string
  canSharePullList: boolean
  onRequestSignIn?: (reason: string) => void
  headerUtility: ReactElement
  onSystemChange: (system: CollectionSystem) => void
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
  const onAddDeck = useCallback(() => {
    if (navigating.current) return
    navigating.current = true
    router.navigate("/connected/decks/add")
  }, [])
  const onSelectDeck = useCallback((deck: DeckSelection) => {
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
        ...(deck.cardQuantity !== undefined ? { deckCardQuantity: String(deck.cardQuantity) } : {}),
      },
    })
  }, [])

  const onOpenPullList = useCallback((token: string) => {
    router.push({ pathname: "/deck/[token]", params: { token } })
  }, [])

  if (prereleaseBuild()) {
    return (
      <CardsCollection
        surface="myCards"
        active={active}
        back={back}
        game={system}
        scan={scan}
        ownerId={ownerId}
        canSharePullList={canSharePullList}
        onRequestSignIn={onRequestSignIn}
        onOpenPullList={onOpenPullList}
        headerUtility={headerUtility}
        onGameChange={onSystemChange}
        onAddDeck={onAddDeck}
        onSelectDeck={onSelectDeck}
      />
    )
  }

  return (
    <DeckLibrary
      initialSystem={system === "all" ? undefined : system}
      back={back}
      titleTx="common:appNavigation.myCards"
      headerRight={headerUtility}
      onAddDeck={onAddDeck}
      onSystemChange={(next) => {
        if (next === "all") onSystemChange("all")
        else {
          const found = COLLECTION_GAMES.find((id) => id === next)
          if (found) onSystemChange(found)
        }
      }}
      onSelect={onSelectDeck}
    />
  )
})

const SearchTab = memo(function SearchTab({
  active,
  back,
  system,
  headerUtility,
  onSystemChange,
}: {
  active: boolean
  back: BackAction
  system: CollectionGame
  headerUtility: ReactElement
  onSystemChange: (system: CollectionGame) => void
}) {
  const shared = {
    game: system,
    format: playSystemFormat(system),
    back,
    headerUtility,
  }
  return prereleaseBuild() ? (
    <CardsCollection
      surface="search"
      {...shared}
      onGameChange={(next) => {
        if (next !== "all") onSystemChange(next)
      }}
      active={active}
    />
  ) : (
    <CardSearch
      key={system}
      {...shared}
      onGameChange={onSystemChange}
      presentation="screen"
      onClose={back.onPress}
    />
  )
})

const PRELOADED_TABS: readonly ("cards" | "search")[] = ["cards", "search"]

/** why: lazy, because EventsTab reaches CloudScreen and Clerk, which jest-expo can't parse when testing other tabs. */
function LazyEventsTab(props: {
  back: BackAction
  headerRight?: ReactElement
  inTabBar?: boolean
}) {
  const { EventsTab } =
    require("@/features/events/EventsTab") as typeof import("@/features/events/EventsTab")
  return <EventsTab {...props} />
}

const $fill: ViewStyle = { flex: 1 }
const $hidden: ViewStyle = { display: "none" }
