import { useRef, useState, type ComponentProps } from "react"

import type { SeatPanelContent } from "@/components/SeatPanel"
import { guestDeckRouteId, useGuestDecks } from "@/features/decks/guestDeck"
import type { DeckChoices } from "@/features/decks/LocalDeckChoicesSource"
import type { LobbyDeckPicker } from "@/features/lobby/LobbyDeckPicker"
import {
  allDeckChoices,
  deckChoiceForRoute,
  deckChoiceId,
  pinDeckChoice,
} from "@/features/stats/deckChoices"
import { translate } from "@/i18n/translate"
import { ErrorType, reportCrash } from "@/utils/crashReporting"

import { localTeams } from "./domain"
import type { LocalGameAccountInput, LocalGameRepository } from "./localPersistence"
import type { LocalGame } from "./types"
import { mulliganHandSize } from "../../../convex/lib/mulligans"
import { identitySection } from "../../../convex/lib/systems"

const SHOWN_DECKS = 2

/** why: lazy, because the deck source and library reach Clerk, which jest-expo can't parse, and only a signed-in fresh board needs them. */
function AccountDecks(props: { ownerId: string; onChange: (decks: DeckChoices) => void }) {
  const { LocalDeckChoicesSource } =
    require("@/features/decks/LocalDeckChoicesSource") as typeof import("@/features/decks/LocalDeckChoicesSource")
  return <LocalDeckChoicesSource {...props} />
}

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
  const [accountDecks, setAccountDecks] = useState<DeckChoices>()
  const guestDecks = useGuestDecks()
  const [viewingAll, setViewingAll] = useState(false)
  const picking = useRef<symbol>(undefined)
  if (seat === undefined || !ownerId) return { deck: undefined, view: null }

  const { system, format, account } = game
  // why: View all opens the deck library, which has no shared decks, so a shared deck past the first two could never be picked here.
  const choices = allDeckChoices(
    accountDecks === "unavailable" ? undefined : accountDecks,
    guestDecks,
    [],
  )
    .filter((choice) => choice.system === system && choice.format === format)
    .sort((left, right) => (right.lastPlayedAt ?? 0) - (left.lastPlayedAt ?? 0))
  const chosen = choices.find(
    (choice) =>
      deckChoiceId(choice) === (account?.deckVersionId ?? account?.deckKey) ||
      (account?.deckKey !== undefined && choice.deckKey === account.deckKey),
  )
  const chosenId = chosen ? deckChoiceId(chosen) : (account?.deckVersionId ?? account?.deckKey)
  const ranked = [
    ...(chosen ? [chosen] : []),
    ...choices.filter((choice) => choice !== chosen),
  ].map((choice) => ({ id: deckChoiceId(choice)!, name: choice.name }))
  // why: a deck setup attached that no list holds now (offline, or deleted) still shows as chosen, so it can be cleared.
  const listed =
    chosenId === undefined || chosen
      ? ranked
      : [
          { id: chosenId, name: account?.deckName ?? translate("play:newGame.deckFallbackName") },
          ...ranked,
        ]

  async function pick(id?: string) {
    // why: re-pinning the same deck would drop the hand already kept for it.
    if (id === chosenId) return
    const choice = choices.find((candidate) => deckChoiceId(candidate) === id)
    if (!ownerId || seat === undefined || (id !== undefined && !choice)) return
    const request = Symbol()
    picking.current = request
    const pinned = choice ? await pinDeckChoice(choice, ownerId) : {}
    if (picking.current !== request) return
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
        ? (choice?.startingValue ?? game.startingLife)
        : undefined,
    )
  }
  const choose = (id?: string) =>
    void pick(id).catch((cause: unknown) =>
      reportCrash(cause instanceof Error ? cause : new Error(String(cause)), ErrorType.HANDLED),
    )

  const deck: Extract<SeatPanelContent["deck"], { kind: "pick" }> = {
    kind: "pick",
    decks: accountDecks === undefined ? "loading" : listed.slice(0, SHOWN_DECKS),
    chosenId,
    onPick: choose,
    onViewAll: listed.length > SHOWN_DECKS ? () => setViewingAll(true) : undefined,
    onAddDeck,
  }
  const view = (
    <>
      <AccountDecks ownerId={ownerId} onChange={setAccountDecks} />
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
