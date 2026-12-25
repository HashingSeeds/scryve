// why: copy shown outside the app. The app never loads it; `pnpm i18n:paywall` fills RevenueCat's CSV and `pnpm store:play` and `pnpm store:apple` send the listings.
const storefront = {
  // The screen where a player buys Scryve Pro, the paid plan. Free is the plan without Pro.
  paywall: {
    title: "Scryve Pro",
    perks: {
      decks: "Sync up to {{proDecks}} decks (free syncs {{freeDecks}})",
      versions: "Keep {{proVersions}} versions of each deck (free keeps {{freeVersions}})",
      // Compare two versions of a deck's card list.
      compare: "Compare your lists side by side",
      // A small Pro badge next to the player's name on their seat in connected games.
      seatMark: "A Pro mark on your seat in shared games",
      // Extra icons for the app on the home screen.
      appIcons: "Pro app icons",
    },
    // A badge on the yearly plan. The variable becomes a percentage such as 17%. Keep {{ product.relative_discount }} exactly as written.
    save: "Save {{ product.relative_discount }}",
    // The yearly price shown per month. Abbreviate "per month" the way prices do in your language. Keep {{ product.price_per_month }} exactly as written.
    perMonth: "Only {{ product.price_per_month }}/mo",
    // Fine print under the plans. The variable becomes a price with its period, such as $9.99/yr. Keep {{ product.price_per_period_abbreviated }} exactly as written.
    billedAt: "Billed at {{ product.price_per_period_abbreviated }}.",
    // The button that starts the purchase.
    continue: "Continue",
    // The button that brings back a past purchase.
    restore: "Restore Purchases",
    // A short link to the Terms of Use, next to the Privacy link at the bottom.
    terms: "Terms",
    // A short link to the Privacy Policy, next to the Terms link at the bottom.
    privacy: "Privacy",
  },
  // Captions on the App Store and Google Play screenshots, one short headline per tile in large bold type. Write them the way top apps in your language caption their screenshots. Keep each headline as short as the English so it fits cleanly on two lines.
  screenshots: {
    // Opener tile showing four different trading card game seats on one screen.
    everyGame: "One app, every game",
    // Scanning a trading card with the phone camera to see its market price.
    scan: "Scan a card, see its price",
    // Binders showing the total value of a player's card collection.
    binders: "Know what your cards are worth",
    // A deck list showing which cards the player owns and which ones are still missing.
    deck: "See what a deck still needs",
    // Left tile of a two-tile pair: tracking every hit on one shared phone at the table. Continues in screenshots.everyPhone.
    onePhone: "Every hit on one phone",
    // Right tile of a two-tile pair, continuing screenshots.onePhone: connecting phones so everyone tracks hits on their own phone.
    everyPhone: "Or on every phone",
    // Running Swiss or pod events for a game store from a phone.
    events: "Run your store's events",
    // Saved match history combining local and connected games.
    history: "Every game, saved",
    // A ten-player life counter board on one phone.
    tenPlayers: "Room for ten players",
  },
  // The app's page on the App Store and Google Play. Write store copy that sells, the way top apps in your language do.
  listing: {
    // The app's name on the App Store. At most 30 characters.
    // ja: Use exactly: Scryve: ライフカウンター＆トレカ価格スキャン
    // fr: Use exactly: Scryve : vie et scanner JCC
    // es: Use exactly: Scryve: Contador y escáner TCG
    // ar: Use exactly: Scryve: عداد حياة وماسح بطاقات
    appStoreName: "Scryve: Life Counter & Scanner",
    // The app's name on Google Play. At most 30 characters.
    // ja: Use exactly: Scryve: ライフカウンター＆トレカ価格スキャン
    // fr: Use exactly: Scryve : vie et scanner JCC
    // es: Use exactly: Scryve: Contador y escáner TCG
    // ar: Use exactly: Scryve: عداد حياة وماسح بطاقات
    playTitle: "Scryve: Life Counter & Scanner",
    // The line under the app's name on the App Store. At most 30 characters. The App Store already searches the words in the app's name, so use none of them here.
    // ja: Use exactly: ダメカン・コレクション・デッキ管理・対戦記録
    // fr: Use exactly: Collection, decks et tournois
    // es: Use exactly: Vida, precios, mazos y eventos
    // ko: Use exactly: TCG 컬렉션 · 덱 · 시세 · 이벤트
    // ar: Separate the items with · instead of و, so each word stands alone in search.
    subtitle: "TCG collection, decks & events",
    // Google Play's one-line summary. At most 80 characters.
    // ja: Use: カメラでトレカをスキャンして価格を確認。ライフ・ダメカン管理やデッキ勝率、店舗イベントもこれ1つで。
    shortDescription:
      "Scan TCG cards for prices, track life and Commander, manage decks and events.",
    // Each game's full official name in your language, as its publisher prints it.
    gameName: {
      mtg: "Magic: The Gathering",
      ygo: "Yu-Gi-Oh!",
      pokemon: "Pokémon TCG",
      lorcana: "Disney Lorcana",
      fab: "Flesh and Blood",
      riftbound: "Riftbound",
    },
    // Paragraphs of the store description, in order.
    description: {
      // Commander (EDH) is a Magic format. Keep EDH in Latin letters.
      // ja: Life and damage counters: ライフやダメカン.
      players:
        "A life counter for up to {{maxPlayers}} players, with commander damage for Commander (EDH) and damage counters for Pokémon.",
      play: "Share one phone, connect phones on the same Wi-Fi to share life totals, or sign in to play from anywhere.",
      // {{games}} is a list of full game names, already translated.
      // ko: Use exactly: {{games}} 지원.
      games: "Works with {{games}}.",
      decks: "Save your decks and track win rates and match records.",
      // Scanning uses the phone's camera to add trading cards to a list of the cards you own.
      collection:
        "Scan Magic, Pokémon and Yu-Gi-Oh! cards with your camera, check prices, sort your collection into binders, and import or export it.",
      // A store TV is a TV in a game store showing the event to everyone.
      events:
        "Run Swiss or pod events from your phone, even over store Wi-Fi without internet. Players report results from their phones, and a store TV can show pairings, the clock and standings.",
      noAccount:
        "No account needed for one-phone or Wi-Fi games, and one-phone games work offline.",
      // A heading on its own line.
      // ja: 【Scryve Pro】
      proHeading: "Scryve Pro",
      pro: "Sync up to {{proDecks}} decks instead of {{freeDecks}}, and keep up to {{proVersions}} versions of each deck. Compare win rates by version to see how your changes play out, and compare lists side by side. Pro also puts a Pro mark on your seat in shared games and unlocks Pro app icons.",
      // Apple's required subscription terms. Apple Account is Apple's name for the account; write it the way Apple does in your language.
      appleBilling_one:
        "Scryve Pro is an auto-renewing subscription. Payment is charged to your Apple Account at confirmation of purchase. The subscription renews automatically unless canceled at least {{count}} hour before the end of the current period. Manage or cancel in your Apple Account settings.",
      appleBilling_other:
        "Scryve Pro is an auto-renewing subscription. Payment is charged to your Apple Account at confirmation of purchase. The subscription renews automatically unless canceled at least {{count}} hours before the end of the current period. Manage or cancel in your Apple Account settings.",
      // Google Play's subscription terms.
      googleBilling:
        "Scryve Pro is an auto-renewing subscription charged to your Google Play account. It renews automatically until you cancel. Manage or cancel anytime in your Google Play subscriptions.",
      // Apple's standard license agreement.
      // ja: 利用許諾契約（EULA）: {{url}}
      eula: "Terms of Use (EULA): {{url}}",
      // ja: サービス利用規約: {{url}}
      terms: "Terms of Service: {{url}}",
      privacy: "Privacy Policy: {{url}}",
    },
    // The App Store and Google Play release notes for this version. Keep the • bullets and the line breaks. No emoji (App Store Connect rejects them). At most 500 characters.
    // ja: Pull lists: ピッキングリスト. Never プルリスト.
    // ar: Binders: ألبومات. Never مجلدات.
    whatsNew:
      "The biggest Scryve update yet.\n\n• Scan Magic, Pokémon and Yu-Gi-Oh! cards with your camera, with prices as you go.\n• Keep a collection: sort cards into binders, see what each deck is missing, and import or export lists.\n• Work out trades and share pull lists for your decks.\n• A new welcome sets Scryve up for playing, selling cards or running a store.\n• Sign in on a new device to bring back your decks and games.",
  },
}

export default storefront
