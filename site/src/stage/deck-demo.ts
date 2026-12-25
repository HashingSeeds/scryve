import signet from "../assets/cards/arcane-signet-normal.webp?url"
import signetSmall from "../assets/cards/arcane-signet-small.webp?url"
import atraxa from "../assets/cards/atraxa-normal.webp?url"
import atraxaSmall from "../assets/cards/atraxa-small.webp?url"
import cultivate from "../assets/cards/cultivate-normal.webp?url"
import cultivateSmall from "../assets/cards/cultivate-small.webp?url"
import fellwar from "../assets/cards/fellwar-stone-normal.webp?url"
import fellwarSmall from "../assets/cards/fellwar-stone-small.webp?url"
import mindStone from "../assets/cards/mind-stone-normal.webp?url"
import mindStoneSmall from "../assets/cards/mind-stone-small.webp?url"
import solRing from "../assets/cards/sol-ring-normal.webp?url"
import solRingSmall from "../assets/cards/sol-ring-small.webp?url"

// Sample printings from Scryfall, commander first. The prices are samples too.
export const demoCards = [
  {
    name: "Atraxa, Praetors' Voice",
    type: "Legendary Creature — Phyrexian Angel Horror",
    set: "2XM",
    number: "190",
    cents: 1420,
    thumbnail: atraxaSmall,
    image: atraxa,
  },
  {
    name: "Sol Ring",
    type: "Artifact",
    set: "FRC",
    number: "21",
    cents: 135,
    thumbnail: solRingSmall,
    image: solRing,
  },
  {
    name: "Arcane Signet",
    type: "Artifact",
    set: "FRC",
    number: "20",
    cents: 80,
    thumbnail: signetSmall,
    image: signet,
  },
  {
    name: "Fellwar Stone",
    type: "Artifact",
    set: "MBC",
    number: "74",
    cents: 110,
    thumbnail: fellwarSmall,
    image: fellwar,
  },
  {
    name: "Mind Stone",
    type: "Artifact",
    set: "MBC",
    number: "76",
    cents: 55,
    thumbnail: mindStoneSmall,
    image: mindStone,
  },
  {
    name: "Cultivate",
    type: "Sorcery",
    set: "MSC",
    number: "172",
    cents: 45,
    thumbnail: cultivateSmall,
    image: cultivate,
  },
] as const

export type DemoCard = (typeof demoCards)[number]
