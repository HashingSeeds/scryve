import type { CardCatalog } from "./cards"
import type { DeckFeed, DeckLinkSource, DeckListRules } from "./decks"
import { FAB_CUBE_DATASET, FAB_DECK_LIST, FAB_PRECON_FEED } from "./fleshAndBlood"
import { GUNDAM_DATASET, GUNDAM_DECK_LIST } from "./gundam"
import { LIMITLESS_FEED, LIMITLESS_LINK } from "./limitless"
import { LORCANA_DECK_LIST, LORCANA_JSON_DATASET, LORCANA_STARTER_DECKS } from "./lorcana"
import { ONEPIECE_DECK_LIST, PUNK_RECORDS_DATASET } from "./onePiece"
import { POKEMON_DECK_LIST, TCGDEX_CATALOG } from "./pokemon"
import { RIFTBOUND_DECK_LIST, RIOT_RIFTBOUND_DATASET } from "./riftbound"
import { YGOPRODECK_CATALOG } from "./yugioh"
import { YDK_DECK_LIST, YGOPRODECK_FEED, YGOPRODECK_LINK } from "./yugiohDecks"
import type { GameSystemId } from "../integrations"

type GameProvider = {
  readonly catalog: CardCatalog
  readonly deckList: DeckListRules
  readonly deckLink: DeckLinkSource | null
  readonly deckFeed: DeckFeed | null
}

export type ProviderGame = Exclude<GameSystemId, "mtg">

export const GAME_PROVIDERS: Readonly<Record<ProviderGame, GameProvider>> = {
  ygo: {
    catalog: YGOPRODECK_CATALOG,
    deckList: YDK_DECK_LIST,
    deckLink: YGOPRODECK_LINK,
    deckFeed: YGOPRODECK_FEED,
  },
  pokemon: {
    catalog: TCGDEX_CATALOG,
    deckList: POKEMON_DECK_LIST,
    deckLink: LIMITLESS_LINK,
    deckFeed: LIMITLESS_FEED,
  },
  lorcana: {
    catalog: { bulk: LORCANA_JSON_DATASET },
    deckList: LORCANA_DECK_LIST,
    deckLink: null,
    deckFeed: LORCANA_STARTER_DECKS,
  },
  fab: {
    catalog: { bulk: FAB_CUBE_DATASET },
    deckList: FAB_DECK_LIST,
    deckLink: null,
    deckFeed: FAB_PRECON_FEED,
  },
  riftbound: {
    catalog: { bulk: RIOT_RIFTBOUND_DATASET },
    deckList: RIFTBOUND_DECK_LIST,
    deckLink: null,
    deckFeed: null,
  },
  onepiece: {
    catalog: { bulk: PUNK_RECORDS_DATASET },
    deckList: ONEPIECE_DECK_LIST,
    deckLink: null,
    deckFeed: null,
  },
  gundam: {
    catalog: { bulk: GUNDAM_DATASET },
    deckList: GUNDAM_DECK_LIST,
    deckLink: null,
    deckFeed: null,
  },
}

export function isProviderGame(game: string | undefined): game is ProviderGame {
  return game !== undefined && Object.hasOwn(GAME_PROVIDERS, game)
}
