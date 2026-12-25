import type { GoldieConfig } from "goldie"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"

import { MAX_PLAYERS } from "../convex/lib/policy.ts"
import ar from "../src/i18n/ar/storefront.ts"
import en from "../src/i18n/en/storefront.ts"
import es from "../src/i18n/es/storefront.ts"
import fr from "../src/i18n/fr/storefront.ts"
import hi from "../src/i18n/hi/storefront.ts"
import ja from "../src/i18n/ja/storefront.ts"
import ko from "../src/i18n/ko/storefront.ts"

const APP_ROOT = fileURLToPath(new URL("..", import.meta.url))

export const APP_LANGUAGES = {
  "en-US": { appleLocale: "en_US", androidLocale: "en-US", rtl: false, copy: en },
  "es-MX": { appleLocale: "es_MX", androidLocale: "es-MX", rtl: false, copy: es },
  "fr-FR": { appleLocale: "fr_FR", androidLocale: "fr-FR", rtl: false, copy: fr },
  "ja": { appleLocale: "ja_JP", androidLocale: "ja-JP", rtl: false, copy: ja },
  "ko": { appleLocale: "ko_KR", androidLocale: "ko-KR", rtl: false, copy: ko },
  "hi": { appleLocale: "hi_IN", androidLocale: "hi-IN", rtl: false, copy: hi },
  "ar-SA": { appleLocale: "ar_SA", androidLocale: "ar-SA", rtl: true, copy: ar },
} as const
export type Locale = keyof typeof APP_LANGUAGES
type Storefront = (typeof APP_LANGUAGES)[Locale]["copy"]

const { fillStoreText } = createRequire(import.meta.url)("../scripts/i18n.cjs")
const locales = Object.keys(APP_LANGUAGES) as Locale[]
const byLocale = (text: (copy: Storefront) => string) =>
  Object.fromEntries(
    locales.map((locale) => [
      locale,
      fillStoreText(text(APP_LANGUAGES[locale].copy), { maxPlayers: MAX_PLAYERS }, locale),
    ]),
  )

/** why: `binders` runs last because it archives riley's decks until the next seed restore. */
export const V6_CAPTURE_FLOWS = [
  { flow: "commander-damage", outputs: ["commander-damage", "board-life"] },
  { flow: "board-points", outputs: ["board-points"] },
  { flow: "board-hp", outputs: ["board-hp"] },
  { flow: "board-twenty", outputs: ["board-twenty"] },
  { flow: "connected", outputs: ["lobby", "connected"] },
  { flow: "event", outputs: ["event"] },
  { flow: "history", outputs: ["history"] },
  { flow: "ten-players", outputs: ["ten-players"] },
  { flow: "deck", outputs: ["deck"] },
  { flow: "scan", outputs: ["scan"] },
  { flow: "binders", outputs: ["binders"] },
] as const

const screenshot = (id: string, caption: keyof Storefront["screenshots"], flow = id) => ({
  kind: "screenshot" as const,
  id,
  flow,
  headline: byLocale((copy) => copy.screenshots[caption]),
})

const config: GoldieConfig = {
  appRoot: APP_ROOT,
  appPath: "../build/goldie-ios/Scryve.app",
  bundleId: "com.sowinghope.count",
  android: {
    appPath: "../build/goldie-android/Scryve.apk",
    applicationId: "com.sowinghope.count",
  },
  flowsDir: "../.maestro/store-assets/scenes",

  devices: ["iphone-6.9", "ipad-13", "pixel-10-pro"],
  locales,
  localizedCaptures: true,
  appearance: "dark",

  frame: { variant: { "iphone-6.9": "17-pro-silver", "ipad-13": "ipad-pro-13-silver" } },

  theme: {
    background: "#000000",
    headlineColor: "#FFFFFF",
    subheadColor: "#B6ACA6",
    fontFamily: 'Rubik, "Kohinoor Devanagari", "Apple SD Gothic Neo"',
    fontFiles: [
      {
        family: "Rubik",
        files: {
          400: "../assets/fonts/Rubik-Regular.ttf",
          600: "../assets/fonts/Rubik-SemiBold.ttf",
          700: "../assets/fonts/Rubik-Bold.ttf",
        },
      },
    ],
    copyHeightRatio: 0.24,
    deviceWidthRatio: 0.84,
    copyBand: 0.16,
    copyScale: 0.95,
  },

  store: {
    name: byLocale((copy) => copy.listing.appStoreName)["en-US"],
    subtitle: byLocale((copy) => copy.listing.subtitle),
    developer: "Sowing Hope",
    category: "Games",
    rating: 4.8,
    ratingCount: "120 Ratings",
    ageRating: "4+",
    price: "Free",
    description: byLocale((copy) =>
      [
        copy.listing.description.players,
        copy.listing.description.play,
        copy.listing.description.collection,
        copy.listing.description.decks,
        copy.listing.description.events,
      ].join("\n\n"),
    ),
  },

  scenes: [
    screenshot("every-game", "everyGame", "commander-damage"),
    screenshot("scan", "scan"),
    screenshot("binders", "binders"),
    screenshot("deck", "deck"),
    screenshot("one-phone", "onePhone", "commander-damage"),
    screenshot("every-phone", "everyPhone", "connected"),
    screenshot("event", "events"),
    screenshot("history", "history"),
    screenshot("ten-players", "tenPlayers"),
    {
      kind: "preview",
      id: "preview",
      segments: [{ id: "play", flow: "preview" }],
    },
  ],
}

export default config
