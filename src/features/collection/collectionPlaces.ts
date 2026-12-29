import type { DeckAction } from "@/components/DeckActionsSheet"
import { translate } from "@/i18n/translate"

import type { CollectionSystem } from "./collectionGames"
import { listBinders, type StoredBinder } from "./collectionStore"

export type PlaceItem = { id: string; name: string; remove: () => void | Promise<void> }
export type PlaceMenu = { item: PlaceItem; actions: DeckAction[]; x: number; y: number }

export function listPlaces(game: CollectionSystem) {
  const here = (kind: "binder" | "deck") =>
    listBinders(kind)
      .filter((binder) => game === "all" || !binder.game || binder.game === game)
      .sort((a, b) => a.createdAt - b.createdAt)
  return [...here("binder"), ...here("deck")]
}

export function placeActions(
  places: readonly StoredBinder[],
  cardsIn: (binderId: string | undefined) => number,
  id: string,
  pick: (binderId: string | undefined) => void,
): DeckAction[] {
  return [undefined, ...places.map((binder) => binder.id)].map((binderId) => {
    const place = places.find((binder) => binder.id === binderId)
    return {
      id: `${id}-${binderId ?? "unsorted"}`,
      label: place?.name ?? translate("decks:collection.unsorted"),
      detail: translate("decks:cardCount", { count: cardsIn(binderId) }),
      section: place?.kind === "deck" ? translate("decks:collection.builtDecks") : undefined,
      onPress: () => pick(binderId),
    }
  })
}
