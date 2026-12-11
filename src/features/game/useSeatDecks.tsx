import { useCallback, useEffect, useRef, useState, type ComponentProps } from "react"

import type { SeatPanelContent } from "@/components/SeatPanel"
import { guestDeckRouteId, useGuestDecks } from "@/features/decks/guestDeck"
import type { DeckChoices } from "@/features/decks/LocalDeckChoicesSource"
import { loadSharedDecks } from "@/features/decks/sharedDecks"
import type { LobbyDeckPicker } from "@/features/lobby/LobbyDeckPicker"
import {
  allDeckChoices,
  deckChoiceForRoute,
  deckChoiceId,
  pinDeckChoice,
} from "@/features/stats/deckChoices"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import { localTeams, validateStartingLife } from "./domain"
import { isDeviceGameOwner } from "./localGameClaims"
import type { LocalGameAccountInput, LocalGameRepository } from "./localPersistence"
import type { LocalGame } from "./types"
import { mulliganHandSize } from "../../../convex/lib/mulligans"
import { identitySection } from "../../../convex/lib/systems"

const SHOWN_DECKS = 2

/** why: lazy, because the deck source and library reach Clerk, which jest-expo can't parse, and only a signed-in fresh board needs them. */
function AccountDecks({
  ownerId,
  onLoad,
}: {
  ownerId: string
  onLoad: (loaded: OwnedDecks) => void
}) {
  const { LocalDeckChoicesSource } =
    require("@/features/decks/LocalDeckChoicesSource") as typeof import("@/features/decks/LocalDeckChoicesSource")
  const onChange = useCallback(
    (decks: DeckChoices) => onLoad({ ownerId, decks }),
    [onLoad, ownerId],
  )
  return <LocalDeckChoicesSource ownerId={ownerId} onChange={onChange} />
}

type OwnedDecks = { ownerId: string; decks: DeckChoices }

function DeckLibraryPicker(props: ComponentProps<typeof LobbyDeckPicker>) {
  const { LobbyDeckPicker: Picker } =
    require("@/features/lobby/LobbyDeckPicker") as typeof import("@/features/lobby/LobbyDeckPicker")
  return <Picker {...props} />
}

export function useSeatDecks({
  game,
  seat,
  ownerId,
  repository,
  attachDeck,
  onAddDeck,
}: {
  game: LocalGame
  seat: number | undefined
  ownerId: string | undefined
  repository: LocalGameRepository
  attachDeck: (gameId: string, account: LocalGameAccountInput, life?: number) => void
  onAddDeck?: () => void
}) {
  // why: the board outlives a sign-in change, so a list stays tied to the account it came from.
  const [loaded, setLoaded] = useState<OwnedDecks>()
  // why: a device owner has no synced decks, so skipping its query keeps another account's shelf out of this device's cache.
  const deviceOwned = ownerId !== undefined && isDeviceGameOwner(ownerId)
  const syncedDecks = loaded?.ownerId === ownerId ? loaded?.decks : undefined
  const accountDecks = deviceOwned ? "unavailable" : syncedDecks
  const guestDecks = useGuestDecks(seat !== undefined && Boolean(ownerId))
  const [sharedDecks] = useState(loadSharedDecks)
  const [viewingAll, setViewingAll] = useState(false)
  const picking = useRef<symbol>(undefined)
  // why: a pick still saving when the account changes would attach under the old owner.
  useEffect(() => () => void (picking.current = undefined), [ownerId])
  if (seat === undefined || !ownerId) return { deck: undefined, view: null }

  const { system, format, account } = game
  // why: View all opens the deck library, which has no shared decks, so a shared deck past the first two could never be picked here.
  const choices = allDeckChoices(
    accountDecks === "unavailable" ? undefined : accountDecks,
    guestDecks,
    sharedDecks,
  )
    .filter((choice) => choice.system === system && choice.format === format)
    .sort((left, right) => (right.lastPlayedAt ?? 0) - (left.lastPlayedAt ?? 0))
  const sharedIds = new Set(
    choices
      .filter((choice) => choice.sharedToken !== undefined)
      .map((choice) => deckChoiceId(choice)),
  )
  // why: only the attached version is picked; another version of the same deck stays a choice, named by its version.
  const attached = (choice: (typeof choices)[number]) =>
    account?.deckVersionId !== undefined
      ? choice.versionId === account.deckVersionId
      : account?.deckKey !== undefined && choice.deckKey === account.deckKey
  const chosen = choices.find(attached)
  const chosenId = chosen ? deckChoiceId(chosen) : (account?.deckVersionId ?? account?.deckKey)
  const ranked = [
    ...(chosen ? [chosen] : []),
    ...choices.filter((choice) => choice !== chosen),
  ].map((choice) => ({
    id: deckChoiceId(choice)!,
    name:
      !chosen && account?.deckKey !== undefined && choice.deckKey === account.deckKey
        ? joinParts([choice.name, choice.versionLabel])
        : choice.name,
  }))
  // why: a deck setup attached that no list holds now (offline, or deleted) still shows as chosen, so it can be cleared.
  const listed =
    chosenId === undefined || chosen
      ? ranked
      : [
          { id: chosenId, name: account?.deckName ?? translate("play:newGame.deckFallbackName") },
          ...ranked,
        ]

  async function pick(id?: string) {
    const request = Symbol()
    picking.current = request
    const choice = choices.find((candidate) => deckChoiceId(candidate) === id)
    // why: re-pinning the same deck would drop the hand already kept for it.
    if (choice ? attached(choice) : id === undefined && chosenId === undefined) return
    if (!ownerId || seat === undefined || (id !== undefined && !choice)) return
    const pinned = choice ? await pinDeckChoice(choice, ownerId) : {}
    if (picking.current !== request) return
    const heroLife = choice?.startingValue
    const tracksMulligans = !localTeams(game) && mulliganHandSize(system) !== undefined
    attachDeck(
      game.id,
      {
        ownerId,
        meSeat: seat,
        ...pinned,
        ...(tracksMulligans
          ? { freeMulligans: repository.freeMulligans(system, format, game.players.length) }
          : {}),
      },
      identitySection(system, format)?.startingValueFacet
        ? heroLife !== undefined && validateStartingLife(heroLife, system)
          ? heroLife
          : game.startingLife
        : undefined,
    )
  }
  const choose = (id?: string) =>
    void pick(id).catch((cause: unknown) =>
      reportCrash(cause instanceof Error ? cause : new Error(String(cause)), ErrorType.HANDLED),
    )

  // why: View all lists only the deck library, so every matching shared deck stays inline.
  const shownDecks = listed.slice(0, SHOWN_DECKS)
  const inlineSharedDecks = listed.slice(SHOWN_DECKS).filter((entry) => sharedIds.has(entry.id))

  const deck: Extract<SeatPanelContent["deck"], { kind: "pick" }> = {
    kind: "pick",
    // why: device decks are already here, so a slow account query never blocks them.
    decks:
      accountDecks === undefined && choices.length === 0
        ? "loading"
        : [...shownDecks, ...inlineSharedDecks],
    chosenId,
    onPick: choose,
    onViewAll: listed.length > SHOWN_DECKS ? () => setViewingAll(true) : undefined,
    onAddDeck,
  }
  const view = (
    <>
      {deviceOwned ? null : <AccountDecks ownerId={ownerId} onLoad={setLoaded} />}
      {viewingAll ? (
        <DeckLibraryPicker
          backLabel={translate("common:appNavigation.game")}
          request={{
            system,
            deckIds: new Set(
              choices.flatMap((choice) =>
                choice.deckId
                  ? [choice.deckId]
                  : choice.localId
                    ? [guestDeckRouteId(choice.localId)]
                    : [],
              ),
            ),
            pick: (routeId) => {
              const choice = deckChoiceForRoute(choices, routeId)
              if (choice) choose(deckChoiceId(choice))
            },
          }}
          onClose={() => setViewingAll(false)}
          onAddDeck={onAddDeck}
        />
      ) : null}
    </>
  )
  return { deck, view }
}
