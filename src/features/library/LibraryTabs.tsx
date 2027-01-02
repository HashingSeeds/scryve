import {
  Activity,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react"
import type { ViewStyle } from "react-native"
import { StyleSheet, View } from "react-native"
import { router, useFocusEffect } from "expo-router"
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated"
import { scheduleOnRN } from "react-native-worklets"

import { AppTabBar, type AppTab } from "@/components/AppTabBar"
import { AppUtilityHeaderButton } from "@/components/AppUtilityMenu"
import { useAccountEntry } from "@/features/auth/useAccountEntry"
import { CardsCollection } from "@/features/collection/CardsCollection"
import { COLLECTION_GAMES, type CollectionSystem } from "@/features/collection/collectionGames"
import type { OpenedCards } from "@/features/collection/collectionPlaces"
import {
  CollectionScanner,
  type ScanPlace,
  scanStart,
} from "@/features/collection/CollectionScanner"
import type { CollectionGame } from "@/features/collection/systemCapabilities"
import { TabActiveContext } from "@/features/collection/tabActive"
import { useEventsEntry } from "@/features/events/openEvents"
import { localGameRepository } from "@/features/game/localPersistence"
import { playSystemFormat, playSystemId } from "@/features/game/playSystems"
import type { BackAction } from "@/features/game/useBackToBoard"
import { HistoryTab } from "@/features/history/HistoryTab"
import type { DeckSelection } from "@/screens/DecksScreen"
import type { HistorySource } from "@/screens/historyEntries"
import { captureAnalytics } from "@/utils/analytics"
import { motionDuration, useReducedMotion } from "@/utils/useReducedMotion"

import { canReadCardText } from "../../../modules/card-text-reader"

export function LibraryTabs({
  initial,
  focus,
  back,
  decksSystem,
  cardsGame,
  searchQuery,
  historySource,
  scan,
}: {
  initial: AppTab
  focus?: string
  back: BackAction
  decksSystem?: string
  cardsGame?: string
  searchQuery?: string
  historySource?: HistorySource
  scan?: boolean
}) {
  const eventsEntry = useEventsEntry()
  const showEvents = Boolean(eventsEntry) || initial === "events"
  const [{ tab, leaving }, setTabs] = useState<{ tab: AppTab; leaving?: AppTab }>({ tab: initial })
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
  const [linkedQuery, setLinkedQuery] = useState(searchQuery)
  const changeSearchGame = useCallback((next: CollectionGame) => {
    setSearchGame(next)
    setLinkedQuery(undefined)
  }, [])
  const system = tab === "search" ? searchGame : tab === "cards" ? myCardsSystem : "all"
  const systemRef = useRef(system)
  systemRef.current = system
  const [scanner, setScanner] = useState(() =>
    scan && canReadCardText ? scanStart(system) : undefined,
  )
  const returnsAfterScan = useRef(Boolean(scanner))
  const scanInto = useCallback(
    (place?: ScanPlace) => setScanner(scanStart(systemRef.current, place)),
    [],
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
    setTabs((current) => (current.tab === next ? current : { tab: next, leaving: current.tab }))
  }, [])
  const finishFade = useCallback((shown: AppTab) => {
    setTabs((current) => (current.tab === shown && current.leaving ? { tab: shown } : current))
  }, [])
  const panes = { tab, leaving, onShown: finishFade }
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
      <View style={$fill}>
        {PRELOADED_TABS.map((id) => (
          // why: a tab not yet opened renders at idle priority while hidden, so its first tap only shows it; once opened it stays mounted, since hiding it again would drop its Convex subscriptions.
          <Activity key={id} mode={opened.has(id) ? "visible" : "hidden"}>
            <TabPane id={id} {...panes}>
              <TabActiveContext value={focused && tab === id}>
                {id === "cards" ? (
                  <MyCardsTab
                    back={back}
                    system={myCardsSystem}
                    scanning={Boolean(scanner)}
                    onScan={scanInto}
                    ownerId={account.ownerId}
                    canSharePullList={Boolean(account.isSignedIn)}
                    onRequestSignIn={account.requestSignIn}
                    headerUtility={headerUtility}
                    onSystemChange={setMyCardsSystem}
                  />
                ) : (
                  <SearchTab
                    back={back}
                    system={searchGame}
                    initialQuery={linkedQuery}
                    scanning={Boolean(scanner)}
                    onScan={scanInto}
                    headerUtility={headerUtility}
                    onSystemChange={changeSearchGame}
                  />
                )}
              </TabActiveContext>
            </TabPane>
          </Activity>
        ))}
        {historyOpened ? (
          <TabPane id="history" {...panes}>
            <MemoHistoryTab
              back={back}
              headerRight={headerUtility}
              initialSource={historySource}
              inTabBar
              active={focused && tab === "history"}
            />
          </TabPane>
        ) : null}
        {eventsOpened ? (
          <TabPane id="events" {...panes}>
            <LazyEventsTab back={back} headerRight={headerUtility} inTabBar />
          </TabPane>
        ) : null}
      </View>
      <AppTabBar
        tab={tab}
        showEvents={showEvents}
        onSelect={selectTab}
        onScan={canReadCardText ? () => setScanner(scanStart(system)) : undefined}
      />
      {scanner ? (
        <CollectionScanner
          start={scanner}
          onGameChange={(next) => {
            if (tab === "search") changeSearchGame(next)
            else if (system !== "all") setMyCardsSystem(next)
          }}
          onClose={() => {
            setScanner(undefined)
            if (!returnsAfterScan.current) return
            returnsAfterScan.current = false
            back.onPress()
          }}
        />
      ) : null}
    </View>
  )
}

/** why: fades in over the tab it replaces, which stays opaque underneath so the header controls they share never blink. */
function TabPane({
  id,
  tab,
  leaving,
  onShown,
  children,
}: {
  id: AppTab
  tab: AppTab
  leaving?: AppTab
  onShown: (id: AppTab) => void
  children: ReactNode
}) {
  const selected = tab === id
  const visible = selected || leaving === id
  const duration = motionDuration(useReducedMotion(), TAB_FADE_MS)
  const opacity = useSharedValue(selected && !leaving ? 1 : 0)
  useEffect(() => {
    if (selected) {
      opacity.value = withTiming(1, { duration, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) scheduleOnRN(onShown, id)
      })
    } else {
      // why: a tab tapped away from mid-fade turns opaque, so the next one never fades in over bare background; a hidden tab rests transparent, so showing it again never flashes it at full opacity first.
      opacity.value = visible ? 1 : 0
    }
  }, [duration, id, onShown, opacity, selected, visible])
  const $fade = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View
      pointerEvents={selected ? "auto" : "none"}
      style={[StyleSheet.absoluteFill, selected && $onTop, !visible && $hidden, $fade]}
    >
      {children}
    </Animated.View>
  )
}

const MyCardsTab = memo(function MyCardsTab({
  back,
  system,
  scanning,
  onScan,
  ownerId,
  canSharePullList,
  onRequestSignIn,
  headerUtility,
  onSystemChange,
}: {
  back: BackAction
  system: CollectionSystem
  scanning: boolean
  onScan: (place?: ScanPlace) => void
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
        ...(deck.openAction ? { openAction: deck.openAction } : {}),
        deckName: deck.name,
        deckGame: deck.game,
        deckFormat: deck.format,
        ...(deck.cardQuantity !== undefined ? { deckCardQuantity: String(deck.cardQuantity) } : {}),
      },
    })
  }, [])

  const onOpenCards = useCallback(
    (cards: OpenedCards, unconfirmed?: boolean) => {
      if (navigating.current) return
      navigating.current = true
      router.navigate({
        pathname: "/connected/decks/place",
        params: {
          system,
          ...(cards.kind === "all" ? { all: "true" } : {}),
          ...(cards.kind === "place" && cards.binderId ? { binderId: cards.binderId } : {}),
          ...(unconfirmed ? { unconfirmed: "true" } : {}),
        },
      })
    },
    [system],
  )

  const onOpenPullList = useCallback((token: string) => {
    router.push({ pathname: "/deck/[token]", params: { token } })
  }, [])

  return (
    <CardsCollection
      surface="myCards"
      back={back}
      game={system}
      scanning={scanning}
      onScan={onScan}
      ownerId={ownerId}
      canSharePullList={canSharePullList}
      onRequestSignIn={onRequestSignIn}
      onOpenPullList={onOpenPullList}
      headerUtility={headerUtility}
      onGameChange={onSystemChange}
      onAddDeck={onAddDeck}
      onSelectDeck={onSelectDeck}
      onOpenCards={onOpenCards}
    />
  )
})

const MemoHistoryTab = memo(HistoryTab)

const SearchTab = memo(function SearchTab({
  back,
  system,
  initialQuery,
  scanning,
  onScan,
  headerUtility,
  onSystemChange,
}: {
  back: BackAction
  system: CollectionGame
  initialQuery?: string
  scanning: boolean
  onScan: (place?: ScanPlace) => void
  headerUtility: ReactElement
  onSystemChange: (system: CollectionGame) => void
}) {
  return (
    <CardsCollection
      surface="search"
      game={system}
      format={playSystemFormat(system)}
      initialQuery={initialQuery}
      back={back}
      scanning={scanning}
      onScan={onScan}
      headerUtility={headerUtility}
      onGameChange={(next) => {
        if (next !== "all") onSystemChange(next)
      }}
    />
  )
})

const TAB_FADE_MS = 150

const PRELOADED_TABS: readonly ("cards" | "search")[] = ["cards", "search"]

/** why: lazy, because EventsTab reaches CloudScreen and Clerk, which jest-expo can't parse when testing other tabs. */
const LazyEventsTab = memo(function LazyEventsTab(props: {
  back: BackAction
  headerRight?: ReactElement
  inTabBar?: boolean
}) {
  const { EventsTab } =
    require("@/features/events/EventsTab") as typeof import("@/features/events/EventsTab")
  return <EventsTab {...props} />
})

const $fill: ViewStyle = { flex: 1 }
const $onTop: ViewStyle = { zIndex: 1 }
const $hidden: ViewStyle = { display: "none" }
