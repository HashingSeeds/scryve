import { isSystemVisible } from "@/features/game/systemVisibility"

import type { LegalDocumentContent } from "./legal"
import { SYSTEMS, type SystemId } from "../../convex/lib/systems"

const requiredNotices = (system: SystemId) =>
  SYSTEMS[system].integration.rights.requiredNotices.map((text) => ({
    type: "paragraph" as const,
    text,
  }))

/** why: a game's notices belong only in builds that show the game. */
const shownFor = <const Section extends LegalDocumentContent["sections"][number]>(
  system: SystemId,
  section: Section,
) => (isSystemVisible(system) ? [section] : [])

export const gameContentNotices = {
  id: "gameContentNotices",
  title: "THIRD-PARTY GAME CONTENT",
  version: "2026-11-06",
  effectiveDate: "November 6, 2026",
  sections: [
    {
      blocks: [
        {
          type: "paragraph",
          text: "Scryve is an independent game-management application. It is not affiliated with, endorsed by, sponsored by, or approved by the publishers of the games it supports unless a notice below expressly says otherwise.",
        },
        {
          type: "paragraph",
          text: "Card names, card images, rules information, trademarks, characters, and other third-party materials remain the property of their respective owners. Scryve displays them only where needed to identify cards and provide deck construction, play tracking, reference, and statistics features. Scryve does not offer card artwork as standalone downloadable content.",
        },
        {
          type: "paragraph",
          text: "Access to supported card catalogs, card images, and rules references is free. Paid Scryve features cover Scryve services such as additional saved decks, deck versions, synchronization, and statistics, not the sale of third-party game content.",
        },
      ],
    },
    {
      heading: "Magic: The Gathering",
      blocks: [
        ...requiredNotices("mtg"),
        {
          type: "paragraph",
          text: "Magic: The Gathering card data and images are provided through Scryfall. Scryve is not affiliated with Wizards of the Coast or Scryfall.",
        },
        {
          type: "paragraph",
          text: "Planechase plane and phenomenon cards and Archenemy scheme cards are shown from Wizards of the Coast's preconstructed decks, with images from Scryfall, under the Wizards of the Coast Fan Content Policy. Planechase and Archenemy are free in Scryve and are never part of a paid feature.",
        },
        {
          type: "paragraph",
          text: "The Magic: The Gathering Comprehensive Rules are downloaded from Wizards of the Coast to your device when you start a Magic game or open Rules, and shown with their original notices. Scryve does not host or distribute them. The official rules are at https://magic.wizards.com/en/rules.",
        },
      ],
    },
    {
      heading: "Yu-Gi-Oh!",
      blocks: [
        ...requiredNotices("ygo"),
        {
          type: "paragraph",
          text: "Scryve uses these materials for card identification, deck management, play tracking, and reference. Card data is provided through YGOPRODeck. Scryve is not affiliated with or endorsed by YGOPRODeck.",
        },
      ],
    },
    {
      heading: "Pokémon Trading Card Game",
      blocks: [
        ...requiredNotices("pokemon"),
        {
          type: "paragraph",
          text: "Scryve uses these materials for card identification, deck management, play tracking, and reference. Card data is provided through TCGdex, and tournament deck data is provided through Limitless. Scryve is not affiliated with or endorsed by TCGdex or Limitless.",
        },
      ],
    },
    ...shownFor("lorcana", {
      heading: "Disney Lorcana",
      blocks: [
        ...requiredNotices("lorcana"),
        {
          type: "paragraph",
          text: "Scryve uses these materials for card identification, deck management, play tracking, and reference. Card data and official starter deck lists are provided through LorcanaJSON, and card images load from Ravensburger. Scryve is not affiliated with or endorsed by LorcanaJSON.",
        },
      ],
    }),
    ...shownFor("fab", {
      heading: "Flesh and Blood",
      blocks: [
        ...requiredNotices("fab"),
        {
          type: "paragraph",
          text: "Card data is provided through the fab-cube dataset, and card images load from Legend Story Studios. Card images © Legend Story Studios. Official precon lists come from Legend Story Studios. Scryve uses these materials for card identification, deck management, play tracking, and reference.",
        },
        {
          type: "paragraph",
          text: "In the iOS and Android apps, the Flesh and Blood Comprehensive Rules are downloaded from Legend Story Studios to your device when you start a Flesh and Blood game or open Rules, and shown with their original notices. On the web, Rules links to the official page instead. Scryve does not host or distribute them. The official rules are at https://rules.fabtcg.com/en/.",
        },
      ],
    }),
    ...shownFor("riftbound", { heading: "Riftbound", blocks: requiredNotices("riftbound") }),
    ...shownFor("onepiece", {
      heading: "One Piece Card Game",
      blocks: [
        ...requiredNotices("onepiece"),
        {
          type: "paragraph",
          text: "Scryve uses these materials for card identification, deck management, play tracking, and reference. Card data is provided through punk-records, and card images load from Bandai. Scryve is not affiliated with or endorsed by punk-records.",
        },
        {
          type: "paragraph",
          text: "In the iOS and Android apps, the One Piece Card Game Comprehensive Rules PDF is downloaded directly from Bandai to your device when you start a game or open Rules, and extracted locally for offline search. On the web, Rules links to the official page instead. Scryve does not host or distribute the PDF. The official rules are at https://en.onepiece-cardgame.com/rules/.",
        },
      ],
    }),
    ...shownFor("gundam", {
      heading: "Gundam Card Game",
      blocks: [
        ...requiredNotices("gundam"),
        {
          type: "paragraph",
          text: "Scryve uses these materials for card identification, deck management, play tracking, and reference. Card data comes from the local printings dataset, and card images load from Bandai. Scryve is not affiliated with or endorsed by Bandai Namco Entertainment.",
        },
        {
          type: "paragraph",
          text: "In the iOS and Android apps, the Gundam Card Game Comprehensive Rules PDF is downloaded directly from Bandai to your device when you start a game or open Rules, and extracted locally for offline search. On the web, Rules links to the official page instead. Scryve does not host or distribute the PDF. The official rules are at https://gundam-gcg.com/en/rules/.",
        },
      ],
    }),
    {
      heading: "Open source",
      blocks: [
        {
          type: "paragraph",
          text: "Scryve's source-code license applies to Scryve's code. It does not grant rights to third-party game content. Publisher assets are fetched at runtime and are not distributed as part of the source repository.",
        },
      ],
    },
    {
      heading: "Questions from rights holders",
      blocks: [
        {
          type: "paragraph",
          text: "Rights holders with questions or concerns about content displayed in Scryve can contact contact@sowinghope.how.",
        },
      ],
    },
  ],
} as const satisfies LegalDocumentContent
