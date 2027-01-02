const decks = {
  cardCount_one: "{{count}} card",
  cardCount_other: "{{count}} cards",
  // A pasted deck list line the import could not read, shown in quotes. Use your language's quotation marks.
  importProblemLine: '"{{line}}"',
  // A deck list row read aloud, as in "4× Lightning Bolt".
  cardQuantity: "{{quantity}}× {{card}}",
  saving: "Saving…",
  hiddenNameWarning: 'Other players will see "{{hiddenName}}" instead.',
  numberedVersion: "Version {{number}}",
  // The name of a deck's newest version until the player renames it.
  currentVersion: "Current",
  record: {
    noGames: "No games yet",
    // A win rate out of a number of games, such as "53% of 17".
    winRate: "{{rate, percent}} of {{games}}",
  },
  stats: {
    compare: "Compare",
    // Accessibility label for the on-device glyph tap that copies a device deck into the account.
    syncDeckLabel: "Sync {{name}} to your account",
    // hi: “{{count}} से कम नतीजों का सैंपल छोटा होता है।”
    smallSample: "Under {{count}} results is a small sample.",
    emptyHint: "Play a game with this deck, or add a match result on its page.",
    ofGames: "of {{count}}",
    gameCount_one: "{{count}} game",
    gameCount_other: "{{count}} games",
    // {{expected}} is the win rate luck alone gives at this table size.
    // ja: "chance" is the win rate pure chance gives (one in pod size), not 期待値: {{podSize}}人対戦で{{rate, percent}} · 偶然なら{{expected, percent}}.
    // fr: {{expected}} is the win rate pure luck gives at this table size (25 % at 4 players), not this deck’s odds: "… · au hasard : {{expected, percent}}".
    chance: "{{rate, percent}} in {{podSize}}-player games · {{expected, percent}} by chance",
    // ja: A confidence range, not a forecast: 推定{{low, percent}}〜{{high, percent}}. Never 予想.
    likely: "Likely {{low, percent}} to {{high, percent}}",
    lists: "Lists",
    matchups: "Matchups",
    // Compact toggle in the Matchups header for 2-player games, e.g. "2P".
    scopeDuel: "{{count}}P",
    // Compact toggle in the Matchups header for 3 or more player pods, e.g. "3+P".
    scopeMultiplayer: "{{count, orMore}}P",
    showAllMatchups: "Show all {{count}}",
    showFewerMatchups: "Show fewer",
    turnOrder: "Turn order",
    wentFirst: "Went first",
    notFirst: "Not first",
    turnOrderNotTracked: "Turn order not tracked",
    // Stats grouped by how many cards the player kept in their opening hand after mulligans.
    openingHand: "Opening hand",
    // ar: Opening hand size kept: "الاحتفاظ بـ{{count}}".
    keptHand: "Kept {{count}}",
    // {{value}} is an average with one decimal, as in "0.4 mulligans per game".
    mulligansPerGame: "{{value}} mulligans per game",
    podSize: "Pod size",
    sources: "Source",
    current: "Current",
    moreChanges: "{{count}} more",
    // A card added or cut between lists, as in "+2 Lightning Bolt". {{change}} is a signed count.
    cardChange: "{{change}} {{card}}",
    // Same label for a row whose section is shown, as in "+1 Forest, Sideboard".
    cardChangeInSection: "{{change}} {{card}}, {{section}}",
    notTracked: "Not tracked",
    // fr: French date range: "Du {{first}} au {{last}}".
    dateSpan: "{{first}} to {{last}}",
    players_one: "{{count}} player",
    players_other: "{{count}} players",
    unknownPod: "Pod size not tracked",
    opponentsMissing: "Opponents not tracked",
    moreGames: "More games",
    record: "Record",
    winRate: "Win rate",
    cardChanges: "Card changes",
    missingLists: "One or both lists are not on this device.",
    noChanges: "No card changes.",
    comparePro: "Compare lists with Scryve Pro.",
    unavailable: "Stats unavailable.",
    signIn: "Sign in to see deck stats",
    onDeviceLabel: "{{name}}, on this device",
    limited: "Breakdowns cover the latest {{count}} results.",
    compareList: "List",
    compareWith: "Compared with",
    // hi: Hindi has no one-letter form; use the full word: “जीत”, never जी.
    winLetter: "W",
    // hi: Use the full word: “हार”, never हा.
    lossLetter: "L",
    // hi: Use the full word: “ड्रॉ”.
    drawLetter: "D",
    unknownLetter: "?",
    datesMissing: "Dates not tracked",
    loading: "Loading stats…",
    snapshotFailed: "Could not load lists on this device.",
    manual: "Manual",
    all: "All",
    games: "Games",
    matchesRecord: "Matches {{record}}",
    noResults: "No results yet",
  },
  commander: {
    multipleUnsupported: "Changing decks with multiple commanders is not supported yet.",
    chooseCardInDeck: "Choose a card already in this deck.",
    ineligible: "This card cannot be a commander.",
    eligibilityUnchecked: "Commander eligibility has not been checked for this card.",
    // {{format}} is a format name such as Commander or Pauper Commander.
    banned: "This card is banned in {{format}}.",
    legalityUnconfirmed: "Commander legality has not been confirmed for this card.",
    chooseColor: "Choose a color for this commander.",
    pairUnchecked: "Can't check this pair until your current commander's details load.",
    copyLimit: "This change would exceed the {{limit}}-copy limit for a card entry.",
    detailsMissing:
      "Some card details are missing. Deck color identity has not been fully checked.",
    duplicateCommander: "Another copy of this commander remains in the deck.",
    colorIdentityConflict: "Outside this commander's color identity: {{names}}.",
    colorIdentityConflictMore_one:
      "Outside this commander's color identity: {{names}} and {{count}} more.",
    colorIdentityConflictMore_other:
      "Outside this commander's color identity: {{names}} and {{count}} more.",
  },
  draft: {
    // ar: The limit is on copies of one card: "الحد الأقصى لنسخ البطاقة الواحدة: {{limit}}."
    // ja: Players say 同名カード: 同名カードは{{limit}}枚までです。
    copyLimit: "A card can have at most {{limit}} copies.",
    entryLimit: "A deck can have at most {{limit}} entries.",
  },
  sync: {
    editFailed: "Could not sync this edit",
    cardChangesFailed: "Could not sync these card changes",
  },
  syncReason: {
    deckConflict: "Deck changed on another device. Choose which copy to keep.",
    deckRejected: "The server can't accept this edit. Discard it and edit again.",
    versionConflict: "Deck cards changed on another device. Choose which card list to keep.",
    versionQueueConflict: "An earlier card edit conflicted. Choose which card list to keep.",
    // hi: Discard is छोड़ें, as in deckRejected and versionRejected: “यह ऑफ़लाइन ड्राफ़्ट कभी सिंक नहीं हुआ। इसे छोड़ दें और वर्शन दोबारा बनाएँ।”
    draftUnsynced: "This offline draft was never synced. Discard it and create the version again.",
    versionRejected: "The server can't accept these changes. Discard them and edit again.",
  },
  conflict: {
    name: "Name",
    format: "Format",
    notes: "Notes",
    syncFailed: "This edit could not be synced. Try again or discard it.",
    later: "Later",
    keepWhichCards: "Keep which card list?",
    reviewCards: "Review saved card edits",
    deletedCards: "Deck deleted. Your card edits are saved on this device.",
    changedCards:
      "The card list changed on another device after you saved. Your edits are still saved on this device.",
    cardsSummary: "{{cards}} cards · {{entries}} entries",
    noCards: "No cards",
    // ar: The revision number of the account copy: "التعديل رقم {{revision}}". مراجعة means review.
    accountCopy: "Account copy: {{cards}} cards · {{entries}} entries · revision {{revision}}",
    keepMine: "Keep mine",
    retrySync: "Retry sync",
    // Button: keep the deck version saved in the account and drop this device's edit.
    keepAccount: "Keep account copy",
    discardLocal: "Discard local edit",
    saveCardsFailed: "Could not save your card changes",
    discardCardsFailed: "Could not discard local card edits",
    keepWhichVersion: "Keep which copy?",
    reviewLocal: "Review local edit",
    thisDevice: "This device",
    account: "Account",
    empty: "Empty",
    localValue: "{{field}}, this device: {{value}}",
    accountValue: "{{field}}, account: {{value}}",
    bothMatch: "Both versions match.",
    deletedEdit: "Deck deleted. Your edit is saved on this device.",
    nameLine: "Name: {{name}}",
    formatLine: "Format: {{format}}",
    noteLine: "Note: {{note}}",
    noNote: "No note",
    saveFailed: "Could not save your changes",
    discardFailed: "Could not discard local edit",
  },
  detail: {
    notFound: "Deck not found",
    unavailable: "Deck unavailable",
    loading: "Loading deck",
    maybeDeleted: "This deck may have been deleted.",
    newList: "New list. Earlier results stay with the old one.",
    loadFailed: "Could not load this deck.",
    offlineCard: "You’re offline. Cards already in your decks can be added.",
    saveFailed: "Could not save deck",
    versionLimit_one: "This deck holds up to {{count}} version. Delete one to add another.",
    versionLimit_other: "This deck holds up to {{count}} versions. Delete one to add another.",
    cardsNotSaved: "Saved cards are not available. Reconnect or create an empty version.",
    createVersionFailed: "Could not create version",
    reconnectForVersions: "Reconnect to create versions.",
    updateVersionFailed: "Could not update version",
    deleteVersionFailed: "Could not delete version",
    updateFailed: "Could not update deck",
    deleteFailed: "Could not delete deck",
    reviewChanges: "Review changes",
    noOfflineCards: "No offline cards yet. Open cards online and they'll be available here.",
    newVersion: "New version",
    createVersion: "Create version",
    versionDetails: "Version details",
    versions: "Versions",
    // hi: “अभी नहीं खेला”.
    unplayed: "Unplayed",
    keepVersion: "Keep this version",
    deleteVersionTitle: "Delete this version?",
    deleteVersionBody:
      "Games already played with it keep their record, but the list will no longer be editable or selectable.",
    keepDeck: "Keep this deck",
    deleteDeckTitle: "Delete this deck?",
    keepEditing: "Keep editing",
    discardTitle: "Discard changes?",
    discardBody: "Your edits will be lost.",
    // Button that throws away unsaved edits. Must not read like Cancel.
    discard: "Discard",
  },
  guestStorage: {
    readFailed: "Unable to read guest decks.",
    malformed: "Stored guest deck is malformed; delete it explicitly first.",
    unsupported: "Stored guest deck is unsupported; delete it explicitly first.",
    saveFailed: "Unable to save guest deck.",
    deleteFailed: "Unable to delete guest deck.",
    deleteAllFailed: "Unable to delete guest decks.",
    invalid: "Guest deck payload is invalid.",
  },
  localSync: {
    seePro: "See Pro",
    syncing: "Syncing…",
    addAsNew: "Add to your account as a new deck",
    addAsNewConfirm: "Add new deck",
    // A deck moved out of another account stays on this device when the player adds a separate copy.
    otherAccount:
      "This deck came from another account. Add a new deck with empty stats? You'll see it twice: synced and on this device.",
    failed: "Sync failed. The deck stays on this device.",
    limit_reached: "No free deck slots. The deck stays on this device.",
    version_limit: "More versions than your account keeps. Delete some to sync.",
    versionLimit:
      "This deck has {{versions}} versions. Free accounts keep {{limit}}. Delete {{remove}} to sync.",
    conflict: "This deck changed on another device. It stays on this device.",
    kept_newer_edits: "This deck has newer edits. It stays on this device.",
  },
  cardDetails: {
    offline: "You're offline. Showing saved card info.",
    facesFailed: "Could not load both faces. Showing saved card info.",
    commanderRulesStale: "Commander rules could not be refreshed. Showing saved card info.",
    none: "No additional card details are available.",
    loadFailed: "Could not load card details",
  },
  actions: {
    nameAndFormat: "Name and format",
    moveToDevice: "Move to this device",
    sync: "Sync to account",
    share: "Share deck",
    stopSharing: "Stop sharing",
    // Takes every card out of the open decklist. The deck itself stays, and the player can undo it before saving.
    clear: "Clear deck",
    delete: "Delete deck",
    // Shown under a blocked action while unsaved deck edits are open.
    saveFirst: "Save or discard your changes first.",
    // Shown under Move while edits made on this device are still uploading.
    editsSyncing: "Waiting for your changes to sync.",
  },
  settings: {
    title: "Name and format",
    name: "Deck name",
    format: "Format",
    save: "Save changes",
  },
  versionDialog: {
    name: "Version name",
    nameHelper: 'Something you will recognise later, like "vs Control" or "Budget swap".',
    notes: "Notes",
    notesHelper: "What changed, and what are you testing?",
    copyFrom: "Copy {{version}}",
    copyDetail: "Start from the current list",
    empty: "Start empty",
    emptyDetail: "Build this version from scratch",
    delete: "Delete version",
  },
  // Compares two saved versions of the same deck: cards added/cut, mana curve, lands, ramp, and price deltas.
  versionCompare: {
    open: "Compare versions",
    title: "Compare versions",
    // Label above the starting (base) version picker.
    from: "From",
    // Label above the target version picker being compared against From.
    to: "To",
    // Accessibility label for the button that swaps the From and To versions.
    swap: "Swap versions",
    sameVersion: "Pick two different versions to compare.",
    unavailable: "One or both versions are not on this device. Reconnect to compare them.",
    loadFailed: "Could not load these versions. Try again.",
    noCardChanges: "No card changes between these versions.",
    // Summary chip for cards added in the target version, e.g. "+4 added".
    summaryAdded: "{{count, signed}} added",
    // Summary chip for cards removed from the base version, e.g. "−4 cut".
    summaryCut: "{{count, signed}} cut",
    // Section heading over cards added in the target version.
    added: "Added",
    // Section heading over cards removed from the base version.
    cut: "Cut",
    // Section heading over metric deltas (cards, price, curve, lands, ramp).
    overview: "Changes",
    cards: "Cards",
    averageMana: "Average mana value",
    price: "Est. price",
    // Shown under price comparison when some cards in the deck have no catalog price.
    unpriced_one: "Excludes {{count}} unpriced card.",
    unpriced_other: "Excludes {{count}} unpriced cards.",
    // Shows a metric moving from one version's value to another's, e.g. "36 → 38".
    // ar: Use a left-pointing arrow for right-to-left reading: "{{from}} ← {{to}}".
    fromTo: "{{from}} → {{to}}",
    loadingAnalysis: "Loading card stats…",
    // Shown instead of the metric deltas when some card details never loaded, so the numbers would be wrong.
    detailsMissing: "Card details are missing, so stats are not compared.",
  },
  loading: {
    cards: "Cards",
  },
  filters: {
    remove: "Remove filter {{label}}",
    label: "Filters",
    withCount: "Filters ({{count}})",
  },
  image: {
    missing: "No image found",
    offline: "Image unavailable offline",
    loadingLabel: "{{card}}: Loading image",
    missingLabel: "{{card}}: No image found",
    offlineLabel: "{{card}}: Image unavailable offline",
  },
  colors: {
    white: "White",
    blue: "Blue",
    black: "Black",
    red: "Red",
    green: "Green",
    colorless: "Colorless",
    withChosen: "{{colors}} + chosen color",
    chooseColor: "Choose a color",
    identity: "Color identity: {{identity}}",
    identityBothFaces: "Color identity: {{identity}} · Both faces",
  },
  cardFocus: {
    close: "Close card details",
    // Moves one copy of the card to another deck section, e.g. "Move one to Sideboard".
    moveTo: "Move one to {{section}}",
    // Opens a list of this card's printings so the player can pick the one they have or want.
    changePrinting: "Change printing",
    // Button under a printing the player swiped to. Tapping it makes their copy that printing.
    usePrinting: "Use this printing",
    // Header of the list of every printing of this card.
    printings: "Printings",
    // Shows the previous printing of this card.
    previousPrinting: "Previous printing",
    // Shows the next printing of this card.
    nextPrinting: "Next printing",
    // Adds the card the player is looking at to the To buy list.
    toBuy: "To buy",
    // Read aloud as the To buy button's value once the card is on the list, e.g. "2 in To buy".
    inToBuy: "{{count}} in To buy",
    // The front face of a double-faced card.
    front: "Front",
    // The back face of a double-faced card, not navigation.
    back: "Back",
    loadingDetails: "Loading details…",
    // Screen reader action that shows what a card's keyword ability (such as Flying) means.
    defineKeyword: "Define {{keyword}}",
    // Label shown when a keyword's explanation comes from card reminder text instead of a Comprehensive Rules entry.
    reminderText: "Reminder text",
    // Attribution naming the card whose reminder text explains a mechanic, e.g. "From The Borg Queen".
    fromCard: "From {{card}}",
    // Expands a keyword's definition to list its numbered Comprehensive Rules entries.
    showRules: "Show rules",
    // Hides a keyword's numbered Comprehensive Rules entries again.
    hideRules: "Hide rules",
    // Screen reader label for the button that closes a keyword's definition.
    closeKeyword: "Close definition",
    // Official rulings from Wizards of the Coast that clarify how this card works.
    rulings: "Rulings",
    loadingRulings: "Loading rulings…",
    noRulings: "No rulings for this card yet.",
    rulingsFailed: "Couldn't load rulings.",
    commanderColor: "Commander color",
    setCommander: "Set as commander",
    addToDeck: "Add to deck",
    quantityIn: "{{quantity}}× in {{section}}",
    eligibilityUnverified: "Commander eligibility not yet verified.",
    ineligible: "This card cannot be a commander on its own.",
    // {{format}} is a format name such as Commander or Pauper Commander.
    notLegal: "This card is not legal in {{format}}.",
  },
  // Screen readers say these in place of the symbol icons in card rules text, e.g. "{T}: Add {G}." is read as "tap: Add green mana."
  cardSymbols: {
    // Flesh and Blood: the attack stat.
    power: "power",
    // Flesh and Blood: the block stat.
    defense: "defense",
    life: "life",
    // Flesh and Blood: resource points paid for costs.
    resource: "resource",
    // Flesh and Blood: a resource that Mystic cards produce.
    chi: "chi",
    // Flesh and Blood: a hero's hand size.
    // ja: Flesh and Blood players say 知性.
    intellect: "intellect",
    // Turn the card sideways to use it.
    tap: "tap",
    untap: "untap",
    // Flesh and Blood: a variable amount of resource points.
    variableResource: "X resource",
    white: "white mana",
    blue: "blue mana",
    black: "black mana",
    red: "red mana",
    green: "green mana",
    colorless: "colorless mana",
    // {{amount}} is a number or the letter X.
    // ko: Generic mana is 일반 마나: '일반 마나 {{amount}}'. Never 무색, which is colorless {C}.
    // ja: Generic mana is 不特定マナ (CR 107.4b), not 無色マナ, which is the {C} symbol: 不特定マナ{{amount}}.
    generic: "{{amount}} generic mana",
    energy: "energy",
    snow: "snow mana",
    // A hybrid cost paid with either kind of mana.
    either: "{{first}} or {{second}}",
    // A Phyrexian cost paid with mana or with life.
    orLife: "{{mana}} or {{life}} life",
    // Riftbound: an energy cost. {{amount}} is a number.
    energyAmount: "{{amount}} energy",
    // Riftbound: a unit's combat stat.
    might: "Might",
    // Riftbound: turn the card sideways to use it, like tapping.
    // ja: Riftbound has no Japanese edition; players say エグゾースト. Never 疲労.
    exhaust: "exhaust",
    // Riftbound: a power cost of one domain. {{domain}} is a domain name such as Fury or Calm, already translated.
    domainPower: "{{domain}} power",
    // Riftbound: a power cost payable with any domain.
    anyPower: "power of any domain",
    // Lorcana: the resource paid for costs, as in "pay 3 ink".
    ink: "ink",
    // Lorcana: points a character earns when it quests.
    lore: "lore",
    // Lorcana: a character's damage stat.
    // ja: Lorcana's official term: 攻撃力.
    strength: "strength",
    // Lorcana: a character's toughness stat.
    // ja: Lorcana's official term: 意志力. Never タフネス or 意思.
    willpower: "willpower",
    // Lorcana: turn the card sideways to use it, like tapping.
    // ja: Lorcana's official term: エグザート.
    exert: "exert",
    // Lorcana: the inkwell mark on cards that can be put into the inkwell.
    inkwell: "inkwell symbol",
  },
  cardRow: {
    remove: "Remove {{card}}",
    decrease: "Decrease {{card}}",
    increase: "Increase {{card}}",
    changeCommander: "Change commander",
    chooseCommander: "Choose commander",
    change: "Change",
    choose: "Choose",
  },
  cardSearch: {
    title: "Add cards",
    // Title of the card lookup screen, opened without a deck.
    lookupTitle: "Cards",
    showCard: "Show {{card}}",
    searchLabel: "Search cards",
    placeholder: "Search by card name",
    // Accessibility label for the share icon above card search results. Sends a link that opens the same search.
    share: "Share search",
    // Text sent with the link in the system share sheet. {{game}} is a card game's name, such as Magic.
    shareMessage: "{{game}} card search on Scryve: {{url}}",
    shareFailed: "Could not share this search",
    // Shown after sharing on a browser with no share sheet: the search link is on the clipboard.
    linkCopied: "Link copied",
    addTo: "Add to",
    inDeck: "In this deck",
    checking: "Checking commander eligibility…",
    noEligible: "No eligible commanders in this deck.",
    cachedCards: "Cached cards",
    searchCached: "Search cached commanders by name.",
    searchScryfall: "Search Scryfall for a commander.",
    searching: "Searching…",
    offline: "You’re offline. Searching cards already in your decks.",
    offlineCardFile: "You’re offline. Searching the card list on this device.",
    offlineSyntax: "You’re offline. Some of these search terms need a connection.",
    preview: "Preview {{card}} as commander",
    fromCache: "From your cached decks · {{game}}",
    add: "+ Add",
    addCard: "Add {{card}} to deck",
    // Link beside "+ Add" on a search result that adds one copy to the sideboard instead of the main deck.
    side: "Side",
    addToSection: "Add {{card}} to {{section}}",
    // Under "In this deck": how many copies of a card the deck holds, and in which part, e.g. "2 in Main deck".
    inSection: "{{count}} in {{section}}",
    addAnother: "Add another {{card}}",
    added: "Added {{card}}.",
    noCached: "No cached cards match. Cards appear here after you add them online.",
    noResults: "No cards found.",
    dismissFilters: "Dismiss commander filters",
    // Heading in card search filters over the color buttons.
    colors: "Colors",
    colorMatch: "Color match",
    // Segment under "Color match": cards use only the picked colors, or fewer.
    // fr: Completes the set Au moins / Exactement: "Au plus".
    // es: Sits beside "Al menos" and "Exactamente"; must not end in a preposition. Use "Solo estos".
    withinColors: "Within",
    // Segment under "Color match": cards use all the picked colors and may add more.
    allowAdditional: "At least",
    // Segment under "Color match": cards use exactly the picked colors.
    exactColors: "Exactly",
    // Placeholder over a card filter's options; {{filter}} is the filter's name in lowercase, e.g. "keywords".
    searchFilter: "Search {{filter}}",
    // Heading in card search filters over the color buttons, which match a card's color identity.
    colorIdentity: "Color identity",
    // Pills after a picked number for a card stat like mana value or power, e.g. "3" then "Or less".
    orLess: "Or less",
    exactly: "Exactly",
    orMore: "Or more",
    clearAll: "Clear all",
    checkFailed: "Could not check all cards in this deck.",
    searchFailed: "Could not search cards. Check your connection and try again.",
    // Button beside the card search field that opens the camera to read a card's name.
    scanLabel: "Scan a card with the camera",
    // Button that shows search results as large card pictures in a grid.
    showImages: "Show card images",
    // Button that shows search results as a list of names again.
    showList: "Show as list",
    // Footer note under set-filtered results answered from the on-device printing catalog, shown when that catalog was synced more than two days ago. {{count}} is its age in days.
    catalogStale:
      "Card data on this device is {{count}} days old, so newer printings may be missing.",
  },
  cardScan: {
    title: "Scan cards",
    // Shown only to the people building Scryve, who record their scans to test the card scanner. "Labels" are the card names, printings and finishes the scanner wrote down.
    evals: {
      // The dot is a recording light. Keep it.
      recording: "● {{system}}",
      title: "Are the labels right?",
      detail: "This recording goes to the scan library.",
      confirm: "Labels are right",
      unchecked: "Send unchecked",
      delete: "Delete recording",
    },
    loading: "Loading card names…",
    // Shown in the card scanner when the device is offline and has never downloaded card names for this game.
    catalogOffline: "Go online to get card names",
    // Button in the card scanner when downloading card names failed and the user can tap to try again.
    catalogRetry: "Download failed. Retry",
    // One line above the camera view while the phone downloads files that help the scanner tell which printing a card is. Scanning already works without them, so nothing here says to wait.
    matching: {
      // {{share}} is how much has downloaded, such as 42%.
      downloading: "Better matching: {{share, percent}}",
      // Shown on mobile data, next to the button "Use mobile data".
      needsWifi: "Better matching needs Wi-Fi",
      // Button that downloads the files now, without waiting for Wi-Fi. {{megabytes}} is their size.
      useMobileData: "Use mobile data ({{megabytes}} MB)",
      ready: "Better matching ready",
      // Shown next to a "Retry" button.
      failed: "Download stopped",
    },
    // Short in-frame hint shown only after holding a card that could not be read for over a second.
    unsure: "Hold card flat",
    // Short in-frame prompt while the card that was just added is still in view.
    same: "Tap for another",
    // Short in-frame confirmation that the card in view was added, when the deck allows only one copy of it.
    added: "Added",
    failed: "Could not read the card. Try again.",
    // Shown at the bottom of the scanner before any card has been added.
    empty: "Scanned cards are added to the deck and show here.",
    // How many cards this scanner session has added to the deck.
    addedCount_one: "{{count}} added",
    addedCount_other: "{{count}} added",
    // How many cards this scanner session has read, whether or not they were saved.
    scannedCount_one: "{{count}} scanned",
    scannedCount_other: "{{count}} scanned",
    // Scanned cards whose lookup failed and will be tried again shortly.
    // fr: A count of cards waiting to be tried again: "À réessayer : {{count}}".
    retryingCount: "{{count}} retrying",
    // Scanned cards that still failed after retrying and are not in the deck.
    failedCount_one: "{{count}} not added",
    failedCount_other: "{{count}} not added",
    // Button next to the last scanned card when the scanner picked the wrong one.
    // ko: '잘못된 카드'.
    wrongCard: "Wrong card",
    // Accessibility label for the flag button on a scanned card in the review list.
    flag: "Flag incorrect scan",
    // Accessibility label for a flagged scanned card's flag button. Pressing it removes the flag.
    unflag: "Unflag scan",
    // Accessibility label for tapping the last scanned card to see every card scanned so far.
    review: "Review scanned cards",
    // Short bottom bar button label in the card scanner that opens the list of scanned cards and destination picker.
    log: "Log",
    // Toggle in the scanner settings sheet that shows or hides card prices on the live scan HUD and scan log.
    showPrices: "Show prices",
    // Action in the scan review menu to pick a different printing, finish, or condition for a scanned copy.
    editPrinting: "Edit printing",
    // Swipe or menu action on a scanned card in the review list to remove that copy.
    remove: "Remove",
    // Accessibility label for removing a specific scanned card from the review list.
    removeCard: "Remove {{card}}",
    // Status banner shown in the scan review list after removing one scanned copy, next to an Undo button.
    removed: "Removed {{card}}",
    // Closes the list of scanned cards and goes back to the camera.
    keepScanning: "Keep scanning",
    // A scanned card's add status in the review list. Added cards show no status.
    state: {
      adding: "Adding",
      retrying: "Retrying",
      failed: "Not added",
    },
    addFailed: "Couldn't add the scanned cards. Check your connection.",
    // Short in-frame reason the scanner skipped the card in view: this deck already holds it, such as a second copy in Commander.
    alreadyInDeck: "Already in deck",
    notFound: "Couldn't find {{card}}.",
    permission: "Scryve uses the camera to read card names. Photos stay on this device.",
    permissionDenied: "Camera access is denied. Enable it in system settings to scan cards.",
    allow: "Allow camera",
    openSettings: "Open settings",
    torch: "Light",
    // Title of the scanner sheet that sets finish, condition, set, and mode for cards scanned from now on.
    newScans: "New scans",
    // Title of the sheet that picks the printed language of the card just scanned.
    language: "Language",
    // Title and accessibility label for the Pokémon scanner sheet that picks which card language catalog to scan.
    catalogLanguage: "Card language",
    catalogLanguageEn: "English",
    catalogLanguageJa: "Japanese",
    // Subtitle under disabled language options in the Pokémon card scanner language picker.
    comingSoon: "Coming soon",
    // Subtitle under an undownloaded language option in the Pokémon card scanner language picker.
    downloadLanguage: "Download",
    // Subtitle under a language option in the Pokémon card scanner language picker while its OCR or catalog is downloading.
    downloadingLanguage: "Downloading...",
    // Subtitle under a language option in the Pokémon card scanner language picker after a download fails.
    retryDownloadLanguage: "Retry",
    // Subtitle under a downloaded, unselected language option in the Pokémon card scanner language picker.
    availableOffline: "Available offline",
    // Shown once in the Pokémon scanner when an unmatched card looks Japanese. Tapping switches the scanner to Japanese.
    switchToJapaneseHint: "Switch to Japanese",
    // Shown once in the Pokémon scanner when an unmatched card looks Chinese. Nonblocking informational hint.
    chineseComingSoonHint: "Chinese card scanning is coming soon.",
    // Accessibility label for the +1 button that adds another copy of the card just scanned.
    addCopy: "Add another copy",
    setLock: "Set",
    setLockAny: "Any set",
    setLockTitle: "Lock scanner to a set",
    setLockPlaceholder: "Set code (e.g. FDN, CMM)",
    setLockClear: "Clear set lock",
    // Short in-frame reason the scanner skipped the card in view: the scanner is locked to one set, by code, and the card is not in it.
    notInLockedSet: "Not in {{set}}",
    // Title of the scanner sheet where the player picks card types, sets and rarities. The phone then buzzes when a scanned card fits.
    lookingFor: "Looking for",
    // At the bottom of the "Looking for" page: a long vibration means the card fits the picks, so the player pulls it from the stack. Must fit on one line of a phone, about 36 characters.
    lookingForHow: "Long buzz: pull the card.",
    // Button in the scanner settings that opens the "Looking for" sheet, before anything is picked.
    lookFor: "Look for…",
    // The same button once things are picked. The count is how many card types, sets and rarities are picked.
    lookingForCount: "Looking for: {{count}}",
    // Short in-frame confirmation that the card in view fits what the player is looking for.
    match: "Match",
    // Status on a scanned card that doesn't fit what the player is looking for, so it isn't added.
    noMatch: "Not a match",
    // Action that adds a scanned card to the collection even though it isn't a match.
    keep: "Keep",
    // How many of the scanned cards fit what the player is looking for: "3 of 41".
    matchCount: "{{matches}} of {{count}}",
    changePrinting: "Printing",
    // Accessibility label before where the copy just scanned went in the deck, such as "Main deck" or "Box only".
    where: "Where",
    // The copy just scanned is past what the deck list calls for, so it stays with the deck but off the list.
    boxOnly: "Box only",
    // Bar button that adds the copy just scanned to a deck section, such as "+ Sideboard".
    addToSection: "+ {{section}}",
    // The copy just scanned filled a slot the deck list calls for: "Main deck 3 of 4".
    slot: "{{section}} {{nth}} of {{of}}",
    // The copy just scanned is past what the deck list calls for.
    extra: "Extra",
    // Label before the choices for where copies past the deck list go: the box only, or a deck section.
    extras: "Extras",
    // Action on an extra scanned card to swap it into the deck in place of an existing card.
    replaceAction: "Replace…",
    // Title of the sheet where the player picks which card in the deck or list {{card}} replaces.
    replaceTitle: "Replace with {{card}}",
    // Placeholder for the search field that filters replacement candidate cards.
    replaceFilter: "Filter cards",
    // Shown in the replacement picker when there are no eligible cards to replace.
    replaceEmpty: "No cards available to replace.",
    // Shown in the replacement picker when the filter matches no cards.
    replaceNoMatches: "No matching cards.",
    // Status on an extra scanned card after it replaced {{card}} in the deck.
    replacedCard: "Replaced {{card}}",
    finish: {
      nonfoil: "Nonfoil",
      foil: "Foil",
      etched: "Etched",
      // Pokémon TCG reverse-holo card finish where the card body is foil instead of the artwork.
      reverse_holo: "Reverse Holo",
      // Yu-Gi-Oh! 1st Edition printing.
      first_ed: "1st Ed",
    },
    condition: {
      NM: "NM",
      LP: "LP",
      MP: "MP",
      HP: "HP",
      DMG: "DMG",
    },
    // Full card condition names shown in the condition dropdown menu.
    conditionName: {
      NM: "Near Mint",
      LP: "Lightly Played",
      MP: "Moderately Played",
      HP: "Heavily Played",
      DMG: "Damaged",
    },
    sessionTotal: "Session {{total}}",
    buylistShort: "Buylist {{value}}",
    // VoiceOver/TalkBack accessibility labels describing scanner confidence on a scanned card thumbnail.
    confidence: {
      // Field name spoken when the card identity is uncertain or needs review.
      card: "card",
      // Field name spoken when the exact printing is uncertain or needs review.
      printing: "printing",
      // Field name spoken when the card finish (foil or nonfoil) is uncertain or needs review.
      finish: "finish",
      // Spoken after a card name when one or more fields are uncertain, e.g. "Lightning Bolt, printing uncertain".
      uncertain: "{{fields}} uncertain",
      // Spoken after a card name when one or more fields need review, e.g. "Lightning Bolt, printing needs review".
      needsReview: "{{fields}} needs review",
    },
    // Short in-frame camera cue when the card is too far away to read the set code and collector number.
    moveCloserForSet: "Move closer",
    // In-frame button to re-read the card in view and replace the last scanned printing in place.
    rescan: "Rescan",
    // Button in the scanner's printing picker header to search for a different card when the camera misread it.
    changeCard: "Change card",
    // Sheet title and scanner rail button label for manually searching to add a card to the scan session.
    addCardTitle: "Add card",
    // Short heading above the scanner's top OCR guesses before the user types a card name.
    closestReads: "Closest reads",
    // Short heading above cards recently scanned in this session for quick repeats.
    recentCards: "Recent",
    // Button at the bottom of replace-card search to remove the misread card from the scan session.
    removeCardAction: "Remove card",
    // One-tap chip in manual card search showing the active set lock; tapping clears it.
    setLockChip: "Set: {{set}}",
    // Technical card detection details shown over the camera with "Stats for nerds" on. Keep labels very short.
    stats: {
      // {{state}} is one of the words below.
      outline: "Outline: {{state}}",
      // The card was found and outlined.
      found: "found",
      none: "none",
      // How hot the phone is. {{state}} is one of the four words below, coolest first.
      heat: "Heat: {{state}}",
      nominal: "normal",
      fair: "warm",
      serious: "hot",
      critical: "very hot",
      noRectangles: "No rectangles",
      // One detected rectangle: width over height, its share of the frame as a percent, then a verdict word below.
      rectangle: "{{aspect}} · {{share, percent}} · {{verdict}}",
      // A rectangle the scanner accepted as the card.
      accepted: "card",
      // Rejected because its shape is not a card's.
      shape: "shape",
      // Rejected because it is not centered in the frame.
      position: "off-center",
      // Rejected because it is too small to be the card.
      size: "too small",
    },
  },

  collection: {
    pickPrinting: "Choose printing",
    // Label above the card finish selector (Nonfoil, Foil, Surge Foil, etc.). Not the verb "to finish".
    finishLabel: "Finish",
    // Button label to inspect the selected printing's artwork larger.
    zoomArt: "Zoom art",
    // Shown where a card's price would be, when TCGplayer has no price for it.
    noPrice: "No price",
    // Button beside "No price" that downloads the newest price list now.
    refreshPrices: "Refresh prices",
    // Replaces the Refresh prices button after the newest price list downloaded and TCGplayer still has no price for this card.
    noPriceInLatest: "No TCGplayer price yet",
    // Shown where a card's price would be, when TCGplayer has none but another store does. {{store}} is Card Kingdom or Mana Pool.
    otherStorePrice: "{{price}} at {{store}}",
    // Warning on a card TCGplayer has no price for. {{store}} is Card Kingdom or Mana Pool.
    otherStoreNotice: "TCGplayer has no price. {{store}} lists it at {{price}}.",
    // Asked once in My Cards, above the three otherStoresChoice buttons. {{total}} is what those cards are worth at Card Kingdom or Mana Pool.
    otherStoresPrompt_one:
      "TCGplayer has no price for {{count}} of your cards. Another store lists it at {{total}}. Count it in your total? You can change this in Settings.",
    otherStoresPrompt_other:
      "TCGplayer has no price for {{count}} of your cards. Other stores list them at {{total}}. Count them in your total? You can change this in Settings.",
    // Beside the collection's total value, when it counts prices from stores other than TCGplayer.
    otherStoresIncluded: "{{total}} from other stores",
    // Buttons that choose what a price from a store other than TCGplayer does. Keep them short; three share a row.
    otherStoresChoice: {
      // Count it in the collection's total value.
      count: "Count",
      // Show it beside the store's name without counting it.
      show: "Show only",
      hide: "Hide",
    },
    // Button under that warning: from now on, every card without a TCGplayer price just says "No price".
    hideOtherStores: "Hide prices from other stores",
    // Button that brings those other stores' prices back.
    showOtherStores: "Show prices from other stores",
    // Replaces the Refresh prices button when the download failed. Tapping it tries again.
    refreshPricesFailed: "Couldn't refresh. Try again",
    // Link beside "No price" that opens this card on TCGplayer, a card store, to see what it sells for there. Keep TCGplayer as is.
    findPriceOnTcgplayer: "Find on TCGplayer",
    // Placeholder for the field that filters a long printing list by set name, set code, or collector number.
    filterPrintings: "Filter by set or number",
    conditionLabel: "Condition",
    noPrintings: "No printings cached yet.",
    // Shown in the printing picker when the user's filter matches no printings. Use the same word for "printings" as noPrintings and pickPrinting.
    // es: Use "ediciones" to match noPrintings.
    // ko: Use "인쇄본" to match noPrintings.
    noMatchingPrintings: "No matching printings.",
    buylistTotal: "Buylist {{total}}",
    sortRecent: "Recent",
    // Sort option: most valuable cards first.
    sortValue: "Highest value",
    // Sort option: least valuable cards first.
    sortValueLow: "Lowest value",
    sortName: "Name",
    // Accessibility label for the ⋯ button on the Cards screen: import, export, trade, move, rename, clear, delete.
    actions: "Collection actions",
    // Heading over search results the player doesn't own yet in the open binder or box.
    catalog: "Catalog",
    syncingPrices: "Syncing prices…",
    // A Pro player's cards and places are uploading to or downloading from their account.
    syncingCollection: "Syncing collection…",
    // The collection couldn't sync with the player's account; it retries on its own.
    collectionSyncFailed: "Collection sync failed, retrying",
    // Short status beside the All cards row's buylist total when the collection does not sync: without an account, or without Scryve Pro. A few words, no full stop.
    savedOnDevice: "Only on this device",
    // The same status in the web app, where collections never sync.
    savedInBrowser: "Only in this browser",
    // Android warning, above the Export and Dismiss buttons. Google's own phone backup skips an app whose data is too large, so a bigger collection is not backed up at all. Different cards, not copies: four of one card count once.
    androidBackupFull:
      "Your collection may be too big for Google's phone backup, which fits about {{limit}} different cards.",
    // Button that opens the import and export dialog.
    androidBackupExport: "Export",
    // Button that hides the warning for good.
    androidBackupDismiss: "Dismiss",
    // Dim line in the import and export dialog. {{limit}} is how many different cards a Pro subscription syncs.
    proSyncs: "Pro syncs up to {{limit}} different cards to your account.",
    // The same line when the collection is too big for Pro. {{limit}} is how many different cards a Vendor subscription syncs.
    vendorSyncs: "Vendor syncs up to {{limit}} different cards to your account.",
    // The account holds too many cards to sync more.
    collectionSyncFull: "Collection too large to sync",
    // Asked per account while undecided signed-out cards exist, including new ones added later; free accounts adopt them locally.
    claim: {
      title: "Add cards to this account?",
      // Added cards join this account on this device; whether they reach Scryve's servers depends on the plan and platform, so the copy promises only the local move. Kept cards never join any account; cards added later are still asked about.
      // ko: Use plural phrasing covering all offered cards (e.g. "이 카드들은"), not the singular.
      body: "These cards are already on this device. Added cards join this account on this device. Kept cards stay on this device only.",
      add_one: "Add {{count}} card",
      add_other: "Add {{count}} cards",
      keep: "Keep on device",
      later: "Decide later",
    },
    // Asked once per account after signing in, when the player saved To buy cards while signed out. The same dialog style as claim, above. The list is stored on this device for each account and does not reach other devices.
    toBuyClaim: {
      title: "Add your To buy list to this account?",
      body_one: "You saved {{count}} card while signed out. To buy lists stay on this device.",
      body_other: "You saved {{count}} cards while signed out. To buy lists stay on this device.",
      // Opens the full list of those cards inside the dialog.
      seeAll: "See all",
      // Leaves the signed-out cards where they are. They show again after signing out.
      startNew: "Start a new list",
    },
    // Row that opens every card the player owns, across every binder and box.
    // The player's whole collection, as the pseudo-place leading the Places tab.
    myCards: "My cards",
    // Row inside My cards that opens every card the player owns across every binder and box.
    allCards: "All cards",
    // A money total that leaves out some cards; the asterisk points to the "Confirm printings" action below it. Keep the asterisk.
    partialTotal: "{{total}}*",
    // Action under a total marked with an asterisk. The app guessed which printing (set and collector number) these cards are, so their prices are left out until the player picks the right one. Opens those cards. Use the same word for "printing" as pickPrinting.
    confirmPrintings_one: "* Confirm the printing of {{count}} card",
    confirmPrintings_other: "* Confirm the printing of {{count}} cards",
    // Short tag on one of those cards in the list. Tapping the row picks its printing.
    confirmPrinting: "Confirm printing",
    // Goes back from only the cards that need a printing confirmed to every card.
    showAllCards: "Show all cards",
    // Short header label when My cards shows decks and places across every game system.
    allGames: "All",
    // Section heading in the filter dialog over the value-sort choices.
    sortByLabel: "Sort by",
    // Tab where cards the player wants to pick up collect, next to Places.
    toBuy: "To buy",
    // Empty state on the To buy tab: nothing has been added yet. The card dialog's button that adds here is named "To buy".
    emptyToBuy: "Nothing here yet. Open a card in Search and tap To buy.",
    // Dim line under the Catalog search bar while nothing is typed, over cards the player already owns.
    catalogHint: "Search the catalog to add cards",
    // Menu action that copies a deck or the To buy list as text, ready to paste into a store.
    // ko: Use 목록 복사.
    copyList: "Copy list",
    // Action beside the To buy heading: creates and shares a checklist link so a game store employee can pull these cards. The button is only a share icon; screen readers read this label.
    // ar: For pull list, use قائمة التجهيز.
    // es: For pull list, use lista para tienda.
    // fr: For pull list, use liste pour boutique.
    // hi: For pull list, use पुल लिस्ट.
    // ja: For pull list, use ピッキングリスト.
    // ko: For pull list, use 준비 목록.
    sharePullList: "Share pull list",
    // Shown when a signed-out player tries to create a shareable store pull list from To buy.
    signInToSharePullList: "Sign in to share a pull list.",
    // Marks a To buy card as bought.
    markBought: "Mark {{card}} as bought",
    // Desired condition option on a To buy card when any condition is acceptable.
    anyCondition: "Any",
    // Accessibility label on the condition button for a To buy card.
    chooseToBuyCondition: "Choose condition for {{card}}",
    // Removes a card from the To buy list.
    removeFromToBuy: "Remove {{card}} from To buy",
    // Section heading over To buy cards the player marked as bought.
    bought: "Bought",
    // Trailing action beside the Bought heading that moves those cards into the player's collection.
    moveBoughtToCollection: "Move to collection",
    // Dim line on the To buy tab after moving the checked-off cards into the collection.
    movedToCollection_one: "Moved {{count}} copy to your collection",
    movedToCollection_other: "Moved {{count}} copies to your collection",
    // Heading over the places cards physically sit: each binder and box, and Unsorted.
    places: "Places",
    // Section heading on My cards over the player's card binders and boxes (below Decks).
    binders: "Binders",
    // Dim empty state under the Binders heading when the player has not created any binders or boxes yet.
    noBinders: "Add a binder or box to organize cards.",
    // The place for owned cards that aren't in any binder or box.
    unsorted: "Unsorted",
    // Short button beside the Places heading that makes a new binder or box.
    addPlace: "New",
    newPlace: "New binder or box",
    placeNamePlaceholder: "Name",
    createBinder: "Create",
    renamePlace: "Rename",
    // Deletes a binder or box. Its cards stay owned and move to Unsorted.
    deletePlace: "Delete",
    deletePlaceDetail: "Cards move to Unsorted",
    // Moves every card in the open binder or box; opens a list of places to pick from.
    moveAll: "Move cards to…",
    // Empties the open binder or box by removing its cards from the collection. The binder itself stays.
    clearPlace: "Clear",
    clearPlaceDetail: "Removes these cards from your collection",
    // Button that removes the picked cards from the player's collection.
    removeCards: "Remove",
    // Question before removing cards from the collection. {{count}} is how many copies.
    removeCardsTitle_one: "Remove {{count}} card?",
    removeCardsTitle_other: "Remove {{count}} cards?",
    // Under that question, for one card or many.
    removeCardsBody: "This takes them out of your collection. You can’t undo it.",
    // Starts picking cards to move or remove together, or decks and binders to delete together.
    select: "Select",
    // Button under the picked decks and binders. {{count}} is how many are picked.
    deleteSelected_one: "Delete {{count}}",
    deleteSelected_other: "Delete {{count}}",
    // Question before deleting one deck, binder or box. {{name}} is its name.
    deleteItemTitle: "Delete {{name}}?",
    // Question before deleting several decks and binders at once.
    deleteItemsTitle_one: "Delete {{count}} item?",
    deleteItemsTitle_other: "Delete {{count}} items?",
    // Under either question. A deck, binder or box is deleted, but the cards the player owns in it are not.
    deleteItemsBody: "Your cards move to Unsorted. Past games keep their record.",
    // Button under the picked cards. {{count}} is how many copies are picked.
    moveSelected_one: "Move {{count}} to…",
    moveSelected_other: "Move {{count}} to…",
    // Button beside the copies of a card in one binder or box; picks another place for them.
    move: "Move",
    // Heading over the binders and boxes that hold copies of a card.
    where: "Where",
    // Scanner title. {{place}} is a binder or box name, or Unsorted. Tapping it picks another place.
    scanInto: "Scan into {{place}}",
    // Choice in the scanner's "scan into" menu, above the binders: look up prices without saving the cards.
    priceCheck: "Price check",
    priceCheckDetail: "Cards aren't saved",
    // Scanner title while price checking. Tapping it picks a binder to save scans into instead.
    priceCheckTitle: "Price check, not saving",
    // Short label beside the last scanned card while price checking, where the binder's name shows otherwise.
    notSaving: "Not saving",
    // Button in the list of scanned cards that saves the price-checked ones. {{place}} is a binder or box name, or Unsorted.
    saveChecked_one: "Save {{count}} card to {{place}}",
    saveChecked_other: "Save {{count}} cards to {{place}}",
    // Replaces that button once the cards are saved.
    savedChecked_one: "Saved {{count}} card to {{place}}",
    savedChecked_other: "Saved {{count}} cards to {{place}}",
    importExport: "Import / Export",
    importTitle: "Import or export CSV",
    importPlaceholder: "Paste Moxfield, Archidekt, or CSV list…",
    importAction: "Import",
    exportCopy: "Copy CSV",
    exportCopied: "CSV copied",
    importedSummary: "Imported {{imported}} rows ({{skipped}} skipped).",
    // Accessibility label for the + that adds a search result to the open binder or box.
    addCard: "Add {{card}}",
    searchCards: "Search catalog",
    searchCatalogPlaceholder: "Card name to add…",
    emptyCollection: "No cards here yet. Scan, import a CSV, or search to add one.",
    emptyCollectionNoScan: "No cards here yet. Import a CSV or search to add one.",
    emptySession: "No cards scanned in this session yet.",
    tradeTitle: "Trade calculator",
    tradeGive: "You give",
    tradeReceive: "You receive",
    tradeEven: "Even trade",
    tradeAhead: "You gain {{delta}}",
    tradeBehind: "You give {{delta}} more",
    tradeCommit: "Commit trade",
    tradeCommitted: "Trade saved to your collection.",
    tradeInsufficientStock: "Not enough copies of {{card}} in that condition.",
    tradeClear: "Clear",
    tradeScanGive: "Scan give",
    tradeScanReceive: "Scan receive",
    ownershipSummary: "Owned {{owned}} of {{total}}",
    // Short badge on a card row when the player owns the card, or owns every copy the deck needs.
    ownedBadge: "Owned",
    // Short badge on a card search result when the player owns multiple copies, e.g. "3 owned".
    ownedCount_one: "{{count}} owned",
    ownedCount_other: "{{count}} owned",
    // Short badge on a deck list row when the player owns some but not all needed copies, e.g. "Owned 2/4". {{ratio}} is formatted like "2/4".
    ownedPartial: "Owned {{ratio}}",
    buyMissing: "Buy missing",
    // Same action as Buy missing when the player owns every card: opens checkout to buy fresh copies of the whole deck.
    buyDeck: "Buy deck",
    // Action on the To buy tab that opens store checkout for the cards on the list.
    buyCards: "Buy cards",
    // Dialog title when the player taps Scan in a game system that does not support camera scanning yet.
    scanUnavailableTitle: "Card scanning isn’t available",
    // Dialog body when camera scanning is not supported for the selected game system. {{game}} is the game system name (e.g. Pokémon).
    scanUnavailableBody:
      "Card scanning isn’t available for {{game}} yet. You can still search by name to add cards.",
    // Short notice when a game system does not have live card pricing yet. {{game}} is the game system name.
    pricingUnavailable: "Pricing isn’t available for {{game}} yet.",
    // Short notice on the To buy tab when store checkout is not available for that game system yet. {{game}} is the game system name.
    toBuyCheckoutUnavailable:
      "Store checkout isn’t available for {{game}} yet. Copy your list to order.",
    // Notice in the Trade calculator when card pricing is not available for the selected game system yet. {{game}} is the game system name.
    tradeUnavailable:
      "Card pricing isn’t available for {{game}} yet, so trade totals can’t be calculated.",
    // Action on a deck that adds its cards (or its missing copies) to the player's card collection.
    addToCollection: "Add to collection",
    // Action on a deck or one of its cards: the player already has the missing copies, so they join the collection.
    markOwned: "Mark owned",
    // Short tag on a deck card row when the player owns no copy of it.
    missingTag: "Missing",
    // Deck ownership line, e.g. "Owned 62/100". Numbers are cards.
    ownedShort: "Owned {{owned}}/{{total}}",
    // Deck ownership line, e.g. "38 missing" cards.
    missingCount_one: "{{count}} missing",
    missingCount_other: "{{count}} missing",
    // Heading over decks the player keeps assembled. Each one is a place that holds its own cards, like a deck box.
    builtDecks: "Built decks",
  },

  // Sheet that adds a deck's cards to the player's collection, e.g. after buying a precon or importing a physical deck.
  addToCollection: {
    // Sheet title. {{deck}} is the deck name.
    title: "Add {{deck}} to collection",
    // Sheet title when adding a subset of selected cards from a deck to the collection.
    titleSelected_one: "Add {{count}} selected card",
    titleSelected_other: "Add {{count}} selected cards",
    // Subtitle when the player owns none of the deck's cards yet.
    summaryAll_one: "Add {{count}} card from this deck.",
    summaryAll_other: "Add all {{count}} cards from this deck.",
    // Subtitle when the player already owns every card in the deck and opens this from the deck menu.
    summaryOwnedAll_one: "You already own this card. Adding creates another copy.",
    summaryOwnedAll_other: "You already own every card in this deck. Adding creates new copies.",
    // Heading over the two choices when the player owns some of the deck's cards.
    whichCards: "Cards to add",
    // Heading over the list of cards, each with a checkbox, that will be added.
    cards: "Cards",
    // Ticks or unticks every card in the list.
    selectAll: "Select all",
    selectNone: "Select none",
    // Choice that adds only copies the player does not own yet.
    missingOnly: "Missing only",
    // Choice that adds every card in the deck, even copies already owned elsewhere (such as a new precon).
    allCards: "All cards",
    // Detail beside the deck's own box when the deck is already marked Built.
    builtDeck: "Built deck",
    // Detail beside the deck's own box when the deck is not yet marked Built; picking it marks the deck Built.
    marksBuilt: "Marks as built",
    // Button that adds the chosen cards to the collection.
    confirm_one: "Add {{count}} card",
    confirm_other: "Add {{count}} cards",
    // Info banner shown on the deck screen after adding cards to the collection.
    added_one: "Added {{count}} card to your collection.",
    added_other: "Added {{count}} cards to your collection.",
  },

  // A deck's Built switch. On, the deck is assembled and is a place in the collection holding its cards. Off, the deck is only a list and its cards sit elsewhere.
  built: {
    label: "Built",
    // Inline after the Built label when on: the deck's owned cards are together in its deck box.
    on: "In its box",
    // Under the switch when off: the deck is only a list, and its cards sit in other places or aren't owned.
    off: "List only",
    // Sheet title when turning Built off. {{deck}} is the deck name.
    apartTitle: "Take {{deck}} apart",
    // Above the binders and boxes the cards can go to. The deck list itself is kept.
    apartBody_one: "The list stays. Where did its {{count}} card go?",
    apartBody_other: "The list stays. Where did its {{count}} cards go?",
    // Sheet title when turning Built on: gathering the deck's cards from the collection. {{deck}} is the deck name.
    pullTitle: "Build {{deck}}",
    // {{pulled}} is how many cards will move into the deck; {{total}} is the deck's card count.
    pullSummary: "Pull {{pulled}} of {{total}}. Owned copies come to the deck.",
    // Heading over cards that sit in another built deck. {{deck}} is that deck's name.
    inDeck: "In {{deck}}",
    // Under cards that sit in another built deck.
    inUse: "Built. Pulling takes them out of it.",
    // Leaves the cards in the other built deck.
    skip: "Skip",
    // Undoes Skip: takes the cards from the other built deck after all.
    pull: "Pull",
    // Heading over the deck's cards the player doesn't own.
    missing: "Missing",
    // Button that finishes building: marks the deck built and moves the owned cards into it.
    build_one: "Built · move {{count}} card to the deck",
    build_other: "Built · move {{count}} cards to the deck",
  },

  // Asked once per deck, before the first camera scan into a deck that isn't marked Built.
  scanIntent: {
    title: "What is this deck?",
    list: "Just a list",
    // Under Just a list: scanned cards go in the deck list and never in the player's collection.
    listDetail: "Adds cards to the deck only",
    own: "Cards I own",
    // Under Cards I own: the scanner checks each card's exact printing, and the deck's Built switch turns on.
    ownDetail: "Checks printings, adds to your collection, marks the deck Built",
  },

  // The Buy missing sheet: compares stores for the cards a deck needs, then opens the chosen store's cart.
  checkout: {
    // Tab that shows one store's cart for checkout.
    cartTab: "Cart",
    // Freshness badge when store prices were fetched within the last hour.
    pricesJustNow: "Prices just updated",
    // Freshness badge showing how many hours old the cached prices are, e.g. "Prices from 5h ago".
    pricesHoursAgo_one: "Prices from {{count}}h ago",
    pricesHoursAgo_other: "Prices from {{count}}h ago",
    // Freshness badge when cached prices are at least a day old and stock counts may be outdated.
    pricesDaysAgoStale_one: "Prices from {{count}}d ago · Stale",
    pricesDaysAgoStale_other: "Prices from {{count}}d ago · Stale",
    // Freshness badge while checking for a newer prices pack.
    refreshingPrices: "Refreshing prices…",
    // Accessibility hint on the freshness badge button.
    refreshPricesHint: "Checks for newer store prices and stock",
    // Shorter warning label under TCGplayer in the 3-column Compare summary.
    stockUncheckedShort: "Unchecked",
    // Subtitle on TCGplayer explaining totals are based on Scryfall Market Price.
    marketEstimate: "Market price est.",
    // Store subtitle when all known missing cards are included in that store's cart.
    allCardsCount_one: "All {{count}} card",
    allCardsCount_other: "All {{count}} cards",
    // Store subtitle when all known missing cards are in stock at that store.
    allInStock_one: "All {{count}} card in stock",
    allInStock_other: "All {{count}} cards in stock",
    // Short green status under a store column in Compare when every known card is in stock.
    allInStockShort: "All in stock",
    // Card count shown under a store's total when some missing cards are excluded, e.g. "8 of 9 cards".
    cardsOfTotal: "{{count}} of {{total}} cards",
    // Store warning when some cards have fewer copies in stock than the deck needs.
    lowStockCount_one: "{{count}} low stock",
    lowStockCount_other: "{{count}} low stock",
    // Store warning when some cards are only in stock in Lightly Played (LP) or worse condition while NM is chosen.
    belowNmCount_one: "{{count}} LP or lower only",
    belowNmCount_other: "{{count}} LP or lower only",
    // Store warning when some cards are only in stock in Moderately Played (MP) or worse condition while LP+ is chosen.
    belowConditionCount_one: "{{count}} MP or lower only",
    belowConditionCount_other: "{{count}} MP or lower only",
    // Store warning when some cards in the cart have no cached price.
    unpricedCount_one: "{{count}} unpriced",
    unpricedCount_other: "{{count}} unpriced",
    // Beside a card the chosen store has zero copies of in stock. {{store}} is Card Kingdom, Mana Pool or TCGplayer.
    outOfStock: "Out of stock at {{store}}",
    // Beside a card the chosen store does not list or has none of in stock. {{store}} is TCGplayer, Mana Pool or Card Kingdom.
    notSold: "Not available at {{store}}",
    // Beside a card whose name matches no card in the catalog, often a typo from an import.
    unknownCard: "No card by this name",
    // Short warning inside a 3-column Compare cell when stock is below the needed copies.
    onlyLeft: "Only {{count}} left",
    // Short warning inside a Mana Pool Compare cell when total inventory across all conditions is below needed copies.
    upToLeft: "Up to {{count}} left",
    // Warning under a card when only Lightly Played (LP) or lower condition is available while NM is chosen.
    belowNm: "LP or lower only",
    // Warning under a card when only Moderately Played (MP) or lower condition is available while LP+ is chosen.
    belowCondition: "MP or lower only",
    // Label inside a Compare cell when a store carries a card but has no cached price.
    unpriced: "Unpriced",
    // Heading above the apples-to-apples Compare summary covering only cards priced at every store.
    sameCardsHeader_one: "Same {{count}} card at all stores",
    sameCardsHeader_other: "Same {{count}} cards at all stores",
    // Shown in Compare when no single card is priced at all stores.
    noSharedCards: "No cards are priced at every store.",
    // Choice in the Buy sheet's options: every store's cart uses its cheapest in-stock printing of each card.
    cheapestPrintings: "Cheapest printings",
    // Choice in the Buy sheet's options: carts use the deck's printings (Card Kingdom always picks cheapest in stock).
    deckPrintings: "Deck printings",
    // Short printing choice shown after the condition on the Buy sheet's options button, e.g. "LP+ · cheapest".
    printingMode: {
      cheapest: "cheapest",
      deck: "deck printings",
      // The player picked printings for some cards.
      picked: "your picks",
    },
    // Accessibility label on the Buy sheet's options button that sets minimum condition and printings.
    optionsLabel: "Condition and printings",
    // Filter chip in Compare showing all missing cards.
    filterAll: "All ({{count}})",
    // Filter chip in Compare showing only cards with stock gaps, low stock, or condition warnings.
    filterGaps: "Gaps & warnings ({{count}})",
    // Label on the cheapest price cell in Compare.
    lowest: "Lowest",
    // Label on TCGplayer when it is the lowest price in Compare, noting it is an estimate.
    lowestEst: "Lowest · est.",
    // Label on TCGplayer when it is more expensive in Compare, e.g. "+$2.41 · est.".
    deltaEst: "{{delta}} · est.",
    // Short status labels inside a 3-column Compare cell.
    outOfStockShort: "Out of stock",
    unavailableShort: "Unavailable",
    notSoldShort: "Not sold",
    unknownShort: "Unknown",
    // Short gap counts under a store column in Compare.
    gapsOutOfStock: "{{count}} OOS",
    gapsUnavailable: "{{count}} unavail.",
    gapsNotSold: "{{count}} not sold",
    // Short warning under a store column in Compare when cached stock is at least a day old.
    staleShort: "Stale stock",
    // Minimum card condition options in Buy missing: Near Mint, Lightly Played or better, Any condition.
    condition: {
      nm: "NM",
      lpPlus: "LP+",
      any: "Any",
    },
    // After the prices' age, when TCGplayer or Mana Pool is chosen: its cart matches the total only after the player optimizes it there, e.g. "Prices from 5h ago · Optimize the cart at Mana Pool to match". {{store}} is TCGplayer or Mana Pool.
    optimize: "Optimize the cart at {{store}} to match",
    // Shown when Card Kingdom is chosen: its cart takes card names, so the store picks each printing. {{store}} is Card Kingdom.
    storePicks: "{{store}} picks the cheapest copy in stock",
    // Accessibility hint on a card in the list: opens its printings to pick one for this order only.
    choosePrinting: "Choose the printing for this order",
    // Toggle in Buy missing for Commander decks: includes sideboard cards in the order and total.
    includeSideboard: "Include sideboard",
    // Feedback when those copies are already on the To buy list, so nothing new was saved.
    alreadyOnToBuy: "Already on To buy",
    // Title of the Buy sheet when it has Missing and All tabs.
    buy: "Buy",
    // Buy sheet tab: only the copies the player doesn't own. The count follows it.
    scopeMissing: "Missing",
    // Buy sheet tab: every card in the list, including copies the player owns. The count follows it.
    scopeAll: "All",
    // Header action that shows each card's price at every store side by side.
    compareCards: "Compare cards",
    // Store subtitle: cards that store doesn't have, left out of its cart.
    unavailableCount_one: "{{count}} unavailable",
    unavailableCount_other: "{{count}} unavailable",
    // Store subtitle: list entries that match no card in the catalog.
    unknownCount_one: "{{count}} unknown",
    unknownCount_other: "{{count}} unknown",
    // Section of cards the chosen store lacks or has no price for; the player picks what to do with each.
    needsDecision: "Needs a decision",
    // Why a card needs a decision: TCGplayer lists it but has no price.
    noPrice: "No price",
    // Status beside a card the chosen store lacks: it isn't in any cart.
    leftOut: "Left out",
    // Status beside an unpriced TCGplayer card: it stays in the TCGplayer cart.
    keptInCart: "Kept in cart",
    // Status beside a card the player moved to another store's cart. {{store}} is Card Kingdom, Mana Pool or TCGplayer.
    movedTo: "At {{store}}",
    // Primary choice on a card that needs a decision: replace it in the deck with another card.
    changeCard: "Change card",
    // Choice on a card that needs a decision: buy it in a second cart at another store, e.g. "Buy at Card Kingdom · $0.80".
    buyAt: "Buy at {{store}} · {{price}}",
    // Same as buyAt when that store lists the card without a price.
    buyAtUnpriced: "Buy at {{store}}",
    // Choice on a card the chosen store lacks: buy it nowhere.
    leaveOut: "Leave out",
    // Choice on an unpriced TCGplayer card: keep it in the TCGplayer cart.
    keep: "Keep",
    // Primary button: opens the store's cart with this many cards, e.g. "Open Mana Pool · 35".
    openStore_one: "Open {{store}} · {{count}}",
    openStore_other: "Open {{store}} · {{count}}",
    // One of several numbered buttons when the order is split across stores, opened in order, e.g. "1 · Open Mana Pool · 35".
    openStep_one: "{{step}} · Open {{store}} · {{count}}",
    openStep_other: "{{step}} · Open {{store}} · {{count}}",
    // A numbered store button after its cart was opened.
    openedStore: "✓ Opened {{store}}",
    // Button beside Open: saves every card in this order, including ones left out, to the To buy list on this device.
    saveForLater: "Save for later",
    // Short confirmation after Save for later. {{count}} is how many copies were saved.
    savedToBuy_one: "Saved {{count}} to To buy",
    savedToBuy_other: "Saved {{count}} to To buy",
  },

  deckLimit: {
    countLabel: "{{used}} of {{limit}} synced decks",
    countLabelFree: "{{used}} of {{limit}} free synced decks",
    opensPro: "Opens Scryve Pro",
    close: "Close deck limit",
    unavailable: "Deck slots unavailable. Your draft is kept.",
    moveFailed: "Could not move this deck to this device.",
    // ja: The move did not happen and the deck stays synced: 別のデバイスで変更されたため、このデッキは同期されたままです。 Never まだ同期されています, which reads as syncing in progress.
    moveConflict: "This deck changed on another device, so it is still synced. Try again.",
    title: "Synced decks are full",
    proBody: "Pro syncs up to {{limit}} decks. Move one to this device to free a slot.",
    freeBody: "Free accounts sync {{limit}} decks. Pro syncs up to {{premiumLimit}}.",
    // es: Use "Pásate a Pro", not "Mejorar a Pro".
    upgrade: "Upgrade to Pro",
    moveADeck: "Move a deck to this device",
    notNow: "Not now",
    proUnavailable: "Pro purchases are unavailable in this build.",
    decksFailed: "Your decks could not load.",
    confirmTitle: "Move {{name}} to this device?",
    moveBody: "It stops syncing to your other devices. Its stats are kept.",
    move: "Move",
    moving: "Moving…",
    loading: "Loading decks…",
    moveNamed: "Move {{name}} to this device",
  },
  deleteDeck: {
    body: "Past games keep their record of this deck, but it will no longer be available to pick or edit.",
  },
  deckView: {
    title: "Deck",
    details: "Deck details",
    // Card count under the deck name when it has a sideboard: main deck count, then sideboard count, as bare numbers, e.g. "60 + 15".
    cardCountWithSide: "{{main}} + {{side}}",
    // The deck version on screen: its number, then the name the player gave it.
    version: "Version {{number}} · {{name}}",
    addMatch: "Add result",
    // Button that starts a game with this deck.
    play: "Play",
    // Button that deals a practice opening hand from this deck.
    hand: "Hand",
    // Button that opens store checkout for the deck.
    buy: "Buy",
    // Same, with how many cards the player is missing, e.g. "Buy 38".
    buyCount: "Buy {{count}}",
    // Deck size against the format's fixed size, e.g. "100/100".
    sizeOfTarget: "{{count}}/{{target}}",
    // Short version number in the deck's meta line, e.g. "v2".
    versionShort: "v{{number}}",
    // Accessibility label on the deck's record, e.g. "3–2", which opens its stats.
    openStats: "Record {{record}}, open stats",
    // Sideboard swaps made for the match in progress, e.g. "2 swaps".
    swaps_one: "{{count}} swap",
    swaps_other: "{{count}} swaps",
    notesLabel: "Deck notes",
    notePlaceholder: "Add a note",
    cardsLoading: "Loading cards…",
    cardsUnavailable: "Card list unavailable offline.",
    noCards: "No cards yet. Add your first card below.",
    removed: "Removed {{card}}",
    // Next to an Undo button, after the player switched a deck card to another printing of the same card.
    printingChanged: "Changed printing of {{card}}",
    savedOnDevice: "Saved on device",
  },
  // Deck building warnings shown above the card list. They never stop a save. Each says what is wrong, then how to fix it. Riftbound terms (Legend, Champion unit, Signature) and domain names (Fury, Calm, Mind, Body, Chaos, Order) follow the publisher's official wording.
  issues: {
    // {{sections}} is a deck section, or several joined with " + ". {{have}} is how many cards it holds, e.g. "Main deck: 38 of 40. Add 2."
    sizeUnder: "{{sections}}: {{have}} of {{target}}. Add {{diff}}.",
    // e.g. "Rune deck: 13 of 12. Remove 1."
    sizeOver: "{{sections}}: {{have}} of {{target}}. Remove {{diff}}.",
    sizeAtLeast: "{{sections}}: {{have}}, at least {{target}}. Add {{diff}}.",
    // e.g. "Sideboard: 12, at most 10. Remove 2."
    sizeAtMost: "{{sections}}: {{have}}, at most {{target}}. Remove {{diff}}.",
    // Too many copies of one card by name, e.g. "Ahri, Alluring has 4 copies. Remove 1 to get to 3."
    // ar: Card names are Latin, so start in Arabic and avoid a counted noun: "عدد نسخ البطاقة {{card}}: {{have}}. أزل {{diff}} ليصبح العدد {{max}}."
    copies: "{{card}} has {{have}} copies. Remove {{diff}} to get to {{max}}.",
    // A section where every card must have a different name, e.g. "Battlefields must all differ. Remove 1 Altar to Unity."
    // es: {{section}} is a plural section name of any gender. Use "Las cartas de {{section}} deben ser distintas. Quita {{diff}} de {{card}}."
    unique: "{{section}} must all differ. Remove {{diff}} {{card}}.",
    // {{domains}} and {{identity}} are domain names separated by commas, e.g. "Svellsongur is Calm, outside your Legend's Fury, Chaos. Remove it."
    // ar: Riftbound. Legend is الأسطورة. Start in Arabic: "البطاقة {{card}} من {{domains}}، خارج {{identity}} أسطورتك. أزلها."
    // hi: Legend is लेजेंड, as in systems:section.legend: “{{card}} {{domains}} है, जो आपके लेजेंड के डोमेन ({{identity}}) से बाहर है। इसे हटाएँ।”
    domain: "{{card}} is {{domains}}, outside your Legend's {{identity}}. Remove it.",
    // The Chosen Champion must be a Champion unit of the Legend's champion, e.g. "Darius, Trifarian isn't a Jinx Champion unit. Choose one that is."
    // ar: Riftbound. Champion unit is وحدة بطل. Start in Arabic: "البطاقة {{card}} ليست وحدة بطل من {{champion}}. اختر وحدة مناسبة."
    // hi: “{{card}} {{champion}} चैंपियन यूनिट नहीं है। सही चैंपियन यूनिट चुनें।”
    champion: "{{card}} isn't a {{champion}} Champion unit. Choose one that is.",
    // ar: Riftbound. Champion unit is وحدة بطل. Start in Arabic: "البطاقة {{card}} ليست وحدة بطل. اختر وحدة مناسبة."
    // hi: “{{card}} चैंपियन यूनिट नहीं है। सही चैंपियन यूनिट चुनें।”
    championUnit: "{{card}} isn't a Champion unit. Choose one that is.",
    // A deck holds at most 3 Signature cards in total.
    // ar: Riftbound Signature cards are بطاقات التوقيع. Use a label so any number reads: "بطاقات التوقيع: {{have}}، والحد الأقصى {{max}}. أزل {{diff}}."
    signatureCount: "{{have}} Signature cards, at most {{max}}. Remove {{diff}}.",
    // ar: Riftbound Signature card: بطاقة التوقيع. "البطاقة {{card}} هي بطاقة التوقيع لبطل آخر. أزلها."
    signatureChampion: "{{card}} is another champion's Signature card. Remove it.",
    // {{format}} is a format name, e.g. "Mana Crypt is banned in Commander. Remove it."
    banned: "{{card}} is banned in {{format}}. Remove it.",
    notLegal: "{{card}} isn't legal in {{format}}. Remove it.",
    // Magic color identity as color letters (W, U, B, R, G), e.g. "Lightning Bolt is R, outside your commander's WU. Remove it."
    colorIdentity: "{{card}} is {{colors}}, outside your commander's {{identity}}. Remove it.",
    // Stands in for {{identity}} when the commander has no colors.
    colorless: "colorless",
    // Disney Lorcana: a deck may include at most 2 ink colors, e.g. "3 ink colors (Amber, Ruby, Steel), at most 2."
    inkColors: "{{have}} ink colors ({{inks}}), at most {{max}}.",
    // Flesh and Blood: Blitz, Silver Age, and UPF require a young hero, e.g. "Bravo, Showstopper isn't a young hero. Choose one that is."
    youngHero: "{{card}} isn't a young hero. Choose one that is.",
    // Flesh and Blood: Classic Constructed and Living Legend require an adult hero, e.g. "Bravo isn't an adult hero. Choose one that is."
    adultHero: "{{card}} isn't an adult hero. Choose one that is.",
    // Flesh and Blood: card class or talent does not match the deck's hero, e.g. "Surging Strike doesn't match Bravo, Showstopper. Remove it."
    fabHeroClass: "{{card}} doesn't match {{hero}}. Remove it.",
    // Flesh and Blood: an equipment/weapon in Deck or an action in Arena, e.g. "Crown of Providence belongs in Arena. Move it there."
    fabSection: "{{card}} belongs in {{section}}. Move it there.",
    // Summary lines shown inline when 2 or more cards violate the same rule (the full per-card list opens in the Deck issues sheet).
    copiesGroup: "{{count}} cards exceed the {{max}}-copy limit.",
    uniqueGroup: "{{count}} duplicate cards in {{section}}.",
    bannedGroup: "{{count}} cards are banned in {{format}}.",
    notLegalCount: "{{count}} cards aren't legal in {{format}}.",
    colorIdentityGroup: "{{count}} cards are outside your commander's {{identity}}.",
    // ar: Riftbound. Legend is الأسطورة.
    // hi: Legend is लेजेंड.
    domainGroup: "{{count}} cards are outside your Legend's {{identity}}.",
    championGroup: "{{count}} cards aren't eligible Champion units.",
    // ar: Riftbound Signature cards are بطاقات التوقيع.
    signatureChampionGroup: "{{count}} Signature cards belong to another champion.",
    fabHeroClassGroup: "{{count}} cards don't match {{hero}}.",
    fabSectionGroup: "{{count}} cards belong in {{section}}.",
    // Deck size on the one-line issue summary, e.g. "101 of 100".
    sizeShort: "{{have}} of {{target}}",
    // Another section's size on the one-line issue summary, e.g. "Legend 0 of 1".
    sizeOfSection: "{{sections}} {{have}} of {{target}}",
    // A card with too many copies on the one-line issue summary, e.g. "Guinan, Ancient Advisor ×2".
    cardCopies: "{{card}} ×{{count}}",
    // More cards at fault on the one-line issue summary, e.g. "+2 more".
    more_one: "{{count, signed}} more",
    more_other: "{{count, signed}} more",
    // Filters the deck list to the cards at fault.
    show: "Show",
    // Ends that filter and shows the whole deck again.
    showAll: "Show all",
    // Button below the compact inline issue summary that opens a sheet with every issue.
    viewAll: "View all {{count}} issues",
    // Title of the sheet listing every deck issue grouped by rule.
    sheetTitle: "Deck issues",
    // Section headings inside the Deck issues sheet.
    groupDeck: "Deck",
    groupCopies: "Too many copies",
    groupUnique: "Duplicates",
    groupBanned: "Banned in {{format}}",
    groupNotLegal: "Not legal in {{format}}",
    groupColorIdentity: "Outside color identity",
    groupDomain: "Outside domain",
    groupChampion: "Champion unit",
    groupSignatureChampion: "Signature cards",
    groupFabHeroClass: "Hero class",
    groupFabSection: "Wrong section",
  },
  play: {
    // Heading over the deck's versions. The player picks the one they bring to their next games.
    // ar: Heading over the deck version picker: "الإصدار الذي ستلعب به".
    // ja: Heading over the versions; the player picks the one to use next: 使うバージョン. Never 持っていく.
    bringing: "Playing next",
    // ja: Not a literal "bring": 使うバージョンを変更できませんでした。
    bringFailed: "Couldn't change the version you'll play next.",
    // Heading over the cards swapped in and out for the match in progress.
    thisMatch: "This match",
    // hi: The saved main deck before sideboarding: “बिना बदलाव वाला मेन डेक”.
    // fr: Magic main deck: "Deck principal" ("Deck principal d’origine"), never Main Deck.
    asBuilt: "Main deck as built",
  },
  // Swapping cards between main deck and sideboard between games of a match. It never edits the saved deck.
  sideboard: {
    // Opens the swap sheet. Also the name of the deck action.
    open: "Sideboard",
    title: "Sideboard for this match",
    inFromSide: "In from sideboard",
    outOfMain: "Out of main",
    // Under a sideboard card, e.g. "1 of 2 in side".
    leftInSide: "{{left}} of {{total}} in side",
    // Under a main deck card, e.g. "3 of 4 left".
    leftInMain: "{{left}} of {{total}} left",
    short: "Main would have {{count}}. Take fewer out or bring more in.",
    apply: "Apply",
    more: "Swap one more {{card}}",
    fewer: "Swap one fewer {{card}}",
    // Offered between games of a match, before the next game starts.
    // fr: Adjust the sideboard before the next game: "Ajuster la réserve d’abord".
    first: "Sideboard first",
    // Under "Sideboard first", e.g. "Boros Burn · 15 in sideboard".
    firstDetail: "{{deck}} · {{side}} in sideboard",
    // Opens the swap sheet from "Sideboard first".
    openAction: "Open",
  },
  build: {
    // Placeholder of the deck's search field: typing filters this deck's cards in place.
    find: "Find or add a card",
    // Icon next to the deck's search field that opens the full card search (filters, set picking, scanning).
    browse: "All cards",
    // Header over catalog suggestions shown when nothing in the deck matches the typed search.
    catalogResults: "From the catalog",
    // Under the deck's search field when no deck card and no catalog card matches.
    noMatches: "No matches",
    // Adds a suggested catalog card to the deck.
    add: "Add {{card}}",
    // Short for the deck's average mana value, shown beside a small mana curve.
    average: "Avg",
    analysis: "Analysis",
    notes: "Notes",
    // Unsaved edits waiting in the draft bar.
    changes_one: "{{count}} change",
    changes_other: "{{count}} changes",
    group: {
      creatures: "Creatures",
      spells: "Spells",
      artifacts: "Artifacts",
      lands: "Lands",
      other: "Other",
    },
  },
  analysis: {
    incomplete: "{{count}} of {{size}} cards. Odds use the cards listed.",
    noCommander: "No commander chosen.",
    // Sub-tab inside Deck analysis showing charts, counts, and probabilities.
    overview: "Overview",
    // Sub-tab inside Deck analysis letting the player deal practice opening hands locally.
    sampleHand: "Sample hand",
    curve: "Mana curve",
    average: "Average {{value}}",
    // Legend label on Magic's stacked mana curve.
    creaturesLegend: "Creatures ({{count}})",
    // Legend label on Magic's stacked mana curve for spells that are not creatures.
    nonCreaturesLegend: "Non-creatures ({{count}})",
    cardTypes: "Card types",
    // Count of cards in the main deck, e.g. "60 main".
    mainCount: "{{count}} main",
    type: {
      creature: "Creature",
      instant: "Instant",
      sorcery: "Sorcery",
      artifact: "Artifact",
      enchantment: "Enchantment",
      planeswalker: "Planeswalker",
      battle: "Battle",
      land: "Land",
    },
    lands: "Lands",
    // ja: {{modal}} counts modal double-faced cards that can be played as lands; players say 両面: {{lands}} + 両面{{modal}}.
    // fr: {{modal}} counts modal double-faced cards: "{{lands}} + {{modal}} cartes modales".
    landsWithModal: "{{lands}} + {{modal}} modal",
    suggested: "Suggested lands",
    range: "{{low}} to {{high}}",
    // es: Use "Ramp", what Spanish-speaking deck builders say.
    ramp: "Ramp",
    cheapDraw: "Cheap card draw",
    colors: "Colors",
    pips: "Pips",
    sources: "Lands",
    color: {
      W: "White",
      U: "Blue",
      B: "Black",
      R: "Red",
      G: "Green",
    },
    landDrops: "Land drop odds",
    // "On the play" means going first, with no draw on turn one.
    // ja: No での before the verb clause: 先攻で土地を置ける確率.
    landDropsOnPlay: "Land drop odds on the play",
    turn: "Turn {{turn}}",
    openingHand: "Opening hand, keeping {{min}} to {{max}} lands",
    // Keep the opening hand of {{cards}} cards instead of taking a mulligan.
    keepHand: "Keep {{cards}}",
    mulligan: "Mulligan",
    // fr: "Deux mulligans".
    mulliganTwice: "Mulligan twice",
    // "Free" means it costs no card, not free of charge.
    freeMulligan: "The first mulligan is free in this format.",
    missing_one: "{{count}} card has no card data yet.",
    missing_other: "{{count}} cards have no card data yet.",
    credit: "Land suggestion from Frank Karsten's land count formula.",
    // Pokémon TCG deck analysis labels.
    pokemon: {
      basics: "Basics",
      supporters: "Supporters",
      split: "Deck split",
      pokemon: "Pokémon",
      trainers: "Trainers",
      energy: "Energy",
      subtypes: "Subtype counts",
      basicPokemon: "Basic Pokémon",
      evolutions: "Stage {{first}} / Stage {{second}}",
      supportersItems: "Supporters / Items",
      toolsStadiums: "Tools / Stadiums",
      energyTypes: "Basic / Special Energy",
      odds: "Opening hand and prize risk",
      // Odds of starting with at least {{count}} Basic Pokémon.
      minBasics: "{{count, orMore}} Basics",
      // Odds of seeing a Supporter within the opening 7 plus first turn draw.
      supporterInCards: "Supporter in {{count}}",
      // Odds that every copy of a card with {{copies}} copies ends up in the 6 Prize cards.
      allPrized: "{{copies}}-of prized",
      stageBasic: "{{count}} Basic",
      stageCount: "{{count}} Stage {{stage}}",
      supporterCount: "{{count}} Supporter",
      itemCount: "{{count}} Item",
      toolCount: "{{count}} Tool",
      stadiumCount: "{{count}} Stadium",
      basicEnergyCount: "{{count}} Basic",
      specialEnergyCount: "{{count}} Special",
    },
    // Yu-Gi-Oh! deck analysis labels.
    ygo: {
      main: "Main",
      extra: "Extra",
      // Short label in summary strip for odds of drawing a 3-copy card in a 5-card opening hand.
      threeOfShort: "{{copies}}-of",
      monsterLevels: "Main Deck monster levels",
      monstersCount: "{{count}} monsters",
      tunerLegend: "Tuner ({{count}})",
      nonTunerLegend: "Non-Tuner ({{count}})",
      typesTitle: "Card types and Extra Deck",
      extraCount: "{{count}} extra",
      monsters: "Monsters",
      spells: "Spells",
      traps: "Traps",
      extraDeck: "Extra Deck",
      archetypes: "Archetypes in Main Deck",
      otherCards: "Other / tech",
      archetypeValue: "{{count}} ({{share, percent}})",
      // Odds of drawing at least one copy in a 5-card hand (going first) or 6-card hand (going second).
      oddsTitle: "Opening odds ({{first}} first / {{second}} second)",
      // Odds of drawing at least one copy in a single opening hand size (e.g. 4 cards in Speed Duel or Rush Duel).
      oddsSingleTitle: "Opening odds ({{count}} cards)",
      copiesLabel: "{{copies}}-of",
      pairChance: "{{first, percent}} / {{second, percent}}",
      levelLabel: "Lv {{level}}",
      levelOrMore: "Lv {{level, orMore}}",
      normalCount: "{{count}} Normal",
      effectCount: "{{count}} Effect",
      tunerCount: "{{count}} Tuner",
      fusionCount: "{{count}} Fusion",
      synchroCount: "{{count}} Synchro",
      xyzCount: "{{count}} Xyz",
      linkCount: "{{count}} Link",
    },
    // Disney Lorcana deck analysis labels.
    lorcana: {
      inkable: "Inkable",
      uninkable: "Uninkable",
      characters: "Characters",
      curve: "Ink cost curve",
      inkableLegend: "Inkable ({{count}})",
      uninkableLegend: "Uninkable ({{count}})",
      typesTitle: "Card types and inks",
      character: "Character",
      action: "Action",
      item: "Item",
      location: "Location",
      profile: "Inkwell and lore",
      inkableRatio: "Inkable / Uninkable",
      inkableRatioValue: "{{inkable}} / {{uninkable}} ({{share, percent}} uninkable)",
      highLore: "Characters with {{lore, orMore}} lore",
      songs: "Songs",
      oddsTitle: "Opening hand and ink odds",
      earlyPlay: "Cost {{cost}} or less",
      minInkables: "{{count, orMore}} inkables",
      turnInk: "Turn {{turn}} ink",
      lowUninkable: "At most {{count}} uninkable",
      // Shown when some Lorcana cards do not have inkwell metadata yet.
      inkwellUnknown_one: "Inkability missing for {{count}} card.",
      inkwellUnknown_other: "Inkability missing for {{count}} cards.",
    },
    // Flesh and Blood deck analysis labels.
    fab: {
      pitch: "Pitch",
      cost: "Cost",
      block: "Block",
      curve: "Resource cost by pitch",
      pitchRed: "Red ({{count}})",
      pitchYellow: "Yellow ({{count}})",
      pitchBlue: "Blue ({{count}})",
      defenseTitle: "Defense values",
      avgBlock: "Avg {{value}} block",
      blockThreePlus: "Blocks {{value, orMore}}",
      blockTwo: "Blocks {{value}}",
      blockLow: "Blocks {{value}} or none",
      balanceTitle: "Pitch and combat",
      pitchSplit: "Red / Yellow / Blue",
      avgPitchCost: "Average pitch / cost",
      oddsTitle: "Opening hand ({{cards}} cards)",
      minBlue: "{{count, orMore}} Blue",
      allRed: "All Red",
      minBlockThree: "{{count, orMore}} block {{value}}",
    },
    // One Piece Card Game deck analysis labels.
    onepiece: {
      twoKCounter: "{{value, signed}}",
      noCounter: "No counter",
      curve: "Cost curve",
      withCounterLegend: "With counter ({{count}})",
      noCounterLegend: "No counter ({{count}})",
      counterTitle: "Counter breakdown",
      counterPlus: "{{value, signed}} counter",
      profileTitle: "Card types and traits",
      typeSplit: "Characters / Events / Stages",
      blockers: "Blockers",
      triggers: "Triggers",
      oddsTitle: "Opening hand ({{cards}} cards)",
      minTwoK: "{{count, orMore}} {{value, signed}} counter",
      lowNoCounter: "At most {{count}} no counter",
      earlyPlay: "Cost {{cost}} or less",
      copiesInHand: "{{copies}}-of in {{cards}}",
    },
    // Interactive local sample hand tester inside Deck analysis.
    hand: {
      newHand: "New hand",
      mulligan: "Mulligan",
      redraw: "Redraw ({{count}})",
      drawOne: "Draw {{count, signed}}",
      showPrizes: "Show {{count}} prizes",
      hidePrizes: "Hide prizes",
      showLife: "Show {{count}} life",
      hideLife: "Hide life",
      prizedCards: "Prize cards ({{count}})",
      lifeCards: "Life cards ({{count}})",
      empty: "Add cards to the main deck to test opening hands.",
      deckLeft: "{{count}} left",
      openingCount: "Opening {{count}}",
      mulliganNumber: "Mulligan {{count}}",
      forcedMulligans_one: "{{count}} forced mulligan",
      forcedMulligans_other: "{{count}} forced mulligans",
      noMulligans: "No mulligans",
      tapToMulligan: "Tap cards to mulligan",
      selectedCount: "{{count}} selected",
      goingSecondDraw: "Going second draw",
      landsCount_one: "{{count}} land",
      landsCount_other: "{{count}} lands",
      spellsCount_one: "{{count}} spell",
      spellsCount_other: "{{count}} spells",
      basicsCount_one: "{{count}} Basic",
      basicsCount_other: "{{count}} Basics",
      supportersCount_one: "{{count}} Supporter",
      supportersCount_other: "{{count}} Supporters",
      inkableCount: "{{count}} inkable",
      uninkableCount: "{{count}} uninkable",
      pitchTotal: "Pitch {{value}}",
      blockTotal: "Block {{value}}",
      counterTotal: "Counter {{value, signed}}",
      noCounterCount: "{{count}} no counter",
      monstersCount_one: "{{count}} Monster",
      monstersCount_other: "{{count}} Monsters",
      spellsShort_one: "{{count}} Spell",
      spellsShort_other: "{{count}} Spells",
      trapsCount_one: "{{count}} Trap",
      trapsCount_other: "{{count}} Traps",
      // Accessibility label for toggling a Lorcana card for selective mulligan.
      toggleMulliganCard: "Select {{card}} to mulligan",
      // Shown when a Pokémon deck has no Basic Pokémon, so a legal hand and Prize cards cannot be dealt.
      noBasicInDeck: "No Basic Pokémon in this deck. Add one to deal a legal hand and Prize cards.",
      // Shown when repeated Pokémon mulligans still did not find a Basic Pokémon.
      missedBasic: "No Basic Pokémon found after {{count}} mulligans. Tap New hand to try again.",
      // Shown on a sample hand after the game's one allowed mulligan has been used.
      mulliganUsed: "Mulligan used",
    },
  },
  shelf: {
    title: "Decks",
    addDeck: "Add deck",
    collectionAll: "All",
    collectionFavorites: "Favorites",
    collectionRecent: "Recent",
    emptyList: "Empty list",
    versionCount_one: "{{count}} version",
    versionCount_other: "{{count}} versions",
    needsReview: "{{name}}. Needs review",
    reviewChanges: "Review deck changes: {{name}}",
    addFavorite: "Add {{name}} to favorites",
    removeFavorite: "Remove {{name}} from favorites",
    loading: "Loading decks",
    unavailable: "Decks unavailable",
    loadFailed: "Could not load your decks.",
    noFavorites: "No favorite decks yet",
    noRecent: "No recent decks yet",
    noDecks: "No decks yet",
    noFavoritesDetail: "Use the star beside a deck to add it here.",
    noRecentDetail: "Open a deck to add it here.",
    noDecksDetail: "Add a deck to get started.",
    favoriteFailed: "Could not update this favorite.",
    reviewSavedEdit: "Review saved edit",
    reconnect: "Reconnect to load your decks.",
    nothingMatches: "Nothing matches",
    tryAnotherSearch: "Try another search or clear the filters.",
    clearSearch: "Clear search and filters",
    allFormats: "All formats",
    search: "Search decks",
    inAccountLabel: "{{name}}, in your account",
    guestEmpty: "Save a deck on this device. No account needed.",
    dismissFilters: "Dismiss filters",
    // ja: Game system means the game (Magic, Pokémon): ゲーム. Never システム.
    system: "System",
    // ja: Game system means the game: すべてのゲーム. Never システム.
    allSystems: "All systems",
    format: "Format",
    // fr: "System" is the game (Magic, Pokémon…): say jeu, never système (Aucun jeu; salon sans jeu choisi).
    chooseSystem: "Choose a system to filter by format.",
    clearFilters: "Clear filters",
    showDecks: "Show decks",
    syncUnavailable: "Deck sync is unavailable in this build.",
  },
  guestDetail: {
    unavailable: "Local deck unavailable",
    unavailableDetail: "This deck was deleted or has not been saved yet.",
    nameRequired: "Enter a deck name.",
    changedBeforeSave: "This deck changed elsewhere. Reload it before saving.",
    changedBeforeDelete: "This deck changed elsewhere. Reload it before deleting.",
    reload: "Reload saved deck",
    deleteTitle: "Delete guest deck?",
    cancelDelete: "Keep this guest deck",
    deleteBody: "This removes the deck from this device.",
  },
  addDeck: {
    // Saved as the note on a deck imported from a website. {{source}} is the site, {{author}} the deck's author, {{url}} the deck's address on its own line.
    importedNote: "Imported from {{source}}\n{{url}}",
    // es: {{author}} built the deck; they did not import it. Use "Importado desde {{source}}, mazo de {{author}} {{url}}".
    importedNoteBy: "Imported from {{source}} by {{author}}\n{{url}}",
    modeBrowse: "Browse",
    modeImport: "Import",
    modeBuild: "Build",
    linkHelperMtg: "HTTPS links to public Magic decks. For other sites, paste a text export.",
    linkHelperYgo: "Links to public YGOPRODeck decks. For other sites, paste a YDK or YDKe export.",
    linkHelperPokemon:
      "Limitless tournament decklists. For decks you built, paste a Pokémon TCG Live list.",
    sourceMtgoExample: "MTGO example",
    sourceTournament: "Tournament deck",
    sourceExample: "Example deck",
    saveLocalFailed: "Could not save deck locally",
    loadDecksFailed: "Could not load decks",
    previewFailed: "Could not load this deck",
    // ko: 'matching' means matching card names: '카드 이름을 맞춘 뒤 {{card}}이(가) {{max}}장을 넘습니다. 원본을 수정한 후 다시 시도하세요.'
    overflowAfterMatch:
      "{{card}} has more than {{max}} copies after matching. Correct the source and try again.",
    linkFailed: "Could not load this deck. Try again or paste its text export.",
    resolveFailed: "Could not resolve deck list. Try again.",
    notes: "Notes",
    noMatches: "No matching decks",
    noDecksHere: "No decks here yet",
    noMatchesDetail: "Try another search, paste a list, or start an empty deck.",
    noListsYet: "We don’t have {{format}} lists yet. Paste a list or start an empty deck.",
    pasteList: "Paste a list",
    viewOn: "View on {{source}}",
    // {{source}} is the deck website; {{author}} made the deck.
    // hi: “{{source}} पर देखें ({{author}} का डेक)”.
    // es: {{author}} built the deck. Use "Ver en {{source}} (mazo de {{author}})".
    viewOnBy: "View on {{source}} by {{author}}",
    openFailed: "Could not open {{source}}.",
    nameRequired: "Add a deck name.",
    datedExample: "Dated example. Cards may no longer be legal in this format.",
    openSourceFailed: "Could not open the deck source.",
    viewSource: "View source deck",
    // ar: Top Deck is the same feature as errors:deckProviderUnavailable. Write "جارٍ تحميل أفضل المجموعات".
    // ko: Top Decks is 인기 덱: '인기 덱 불러오는 중'.
    // Top Decks are decks that placed well in recent tournaments. A feature, not a service name.
    loadingTopDeck: "Loading Top Deck",
    openDeck: "Open {{card}}",
    saveDeckOnDevice: "Save deck on this device",
    saveDeck: "Save deck",
    originalPrecon: "Original precon list. Cards may no longer be legal in this format.",
    loadingImages: "Loading card images",
    loadingOfficial: "Loading official card list",
    previewUnavailable: "Preview unavailable",
    browseOffline: "You're offline. Decks will load when you reconnect.",
    // es: Singular form: "Actualización disponible en {{count}} segundo. Los resultados guardados siguen disponibles."
    rateLimited_one: "Refresh available in {{count}} seconds. Saved results remain available.",
    rateLimited_other: "Refresh available in {{count}} seconds. Saved results remain available.",
    refreshFailed: "Could not refresh decks. Saved results remain available.",
    checkAgain: "Check again",
    // hi: “कहाँ से शुरू करें”, not the geometry term शुरुआती बिंदु.
    startingPoint: "Starting point",
    importSource: "Import source",
    pasteText: "Paste text",
    sourceLink: "{{source}} link",
    deckList: "Deck list",
    // Card names, quoted examples and section headings are parser input; keep them in English exactly.
    listHelperYgo:
      "Paste YDK card IDs or lines like 3 Ash Blossom. Main, Extra, and Side headings are supported.",
    // Pokémon TCG Live is a product name; keep it in English.
    listHelperPokemon:
      "Paste a Pokémon TCG Live list with quantities, names, set codes, and card numbers.",
    // Card names, quoted examples and section headings are parser input; keep them in English exactly.
    listHelperMtg:
      'Use lines like "1 Sol Ring". Commander, Mainboard, and Sideboard headings are supported.',
    // Card names and quoted examples are parser input; keep them in English exactly.
    listHelperLorcana: 'Use lines like "4 Aladdin - Heroic Outlaw".',
    // Card names and quoted examples are parser input; keep them in English exactly.
    listHelperFab: 'Paste a Fabrary card list or lines like "3x Snatch (red)".',
    // Card names, quoted examples and section headings are parser input; keep them in English exactly.
    listHelperRiftbound:
      'Use lines like "3 Pouty Poro" under headings like Legend, Main Deck, Battlefields, and Runes.',
    // Card codes and quoted examples are parser input; keep them in English exactly.
    listHelperOnePiece: 'Paste codes like "1xST01-001" and "4xOP01-016" or lines like "4 Usopp".',
    listHelperGundam: 'Paste codes like "4xGD01-013" or lines like "4 Char".',
    returnToDeck: "Return to deck",
    loadingDeck: "Loading deck…",
    reloadSource: "Reload source",
    importSourceDeck: "Import {{source}} deck",
    importList: "Import deck list",
    createDeck: "Create deck",
  },
  importBuild: {
    title: "New deck",
    // {{card}} is our best guess for a card name the player misspelled in a pasted list.
    didYouMean: "Did you mean {{card}}?",
    // Swaps the misspelled line for the suggested card.
    useIt: "Use it",
    useItLabel: "Use {{card}} for {{line}}",
    notFound: "Not found",
    unreadable: "Couldn't read this line",
    search: "Search",
    searchLabel: "Search for a card to replace {{line}}",
    removeLabel: "Remove {{line}}",
    linesToFix: "Lines to fix",
    removeAll: "Remove all",
    useFailed: "Could not add {{card}}. Try again.",
  },
  saveTo: {
    // hi: Heading over a choice of Account or This device, not a button: “कहाँ सेव करें”.
    label: "Save to",
    account: "Account",
    // Free and Pro limits differ, so the count always comes from the player's real limit.
    left: "{{left}} of {{limit}} left",
    // ja: The synced deck slots are used up: 上限 · {{used}}/{{limit}}同期済み. Never 満杯.
    full: "Full · {{used}} of {{limit}} synced",
    checking: "Checking room…",
    offline: "Offline",
    freeSlot: "Free a slot",
    device: "This device",
    // ko: An option description, not an order: '이 기기에만 저장됩니다. 나중에 동기화할 수 있습니다.'
    deviceDetail: "Only here. Sync it later.",
  },
  saveStatus: {
    notSynced: "Local edit not synced",
    paused: "Sync paused. Resolve a saved local edit to continue.",
    pending: "Saved locally · Pending sync",
    synced: "Synced",
  },
  shared: {
    // Follows a deck name in the game setup deck picker: someone else's deck you opened from a link.
    tag: "Shared",
    // Text sent with the link in the system share sheet.
    message: "{{name}} on Scryve: {{url}}",
    shareFailed: "Could not share this deck",
    stopFailed: "Could not stop sharing this deck",
    // Shown after sharing on a browser with no share sheet: the deck link is on the clipboard.
    linkCopied: "Link copied",
    play: "Play this deck",
    // Saves a copy of someone else's shared deck to the player's own decks.
    copyDeck: "Copy deck",
    // hi: “यह डेक अब शेयर नहीं हो रहा।”
    unavailable: "This deck is no longer shared.",
    // Only shown on a share link the owner opened to suggestions, above the sign-in button.
    signinToSuggest: "Sign in to suggest edits to this deck",
    // Short button: start suggesting edits to someone else's shared deck.
    suggest: "Suggest",
    editSuggestion: "Edit suggestion",
    sendSuggestion: "Send suggestion",
    sendFailed: "Could not send this suggestion",
    // Shown in the bottom bar after a suggestion reaches the deck's owner.
    suggestionSent: "Suggestion sent to the deck's owner",
    // Shown when the deck stops accepting suggestions while a viewer is mid-edit.
    suggestClosed: "This deck no longer takes suggestions",
    // The share dialog, before the system share sheet opens.
    shareTitle: "Share deck",
    // Both links open the deck for anyone; the mode only decides whether they can also suggest.
    linkView: "Anyone with the link can view this deck.",
    linkSuggest: "Anyone with the link can suggest edits.",
    modeSuggest: "Suggestions welcome",
    modeView: "View only",
    // Radio option in Share deck: creates a checklist link anyone can open without signing in and mark cards as they pull.
    modePullList: "Pull list",
    linkPullList: "Anyone with the link can mark cards as they pull.",
    // Shown on /deck/<token> when a shared deck or store pull list link has been revoked or does not exist.
    linkUnavailable: "This link is no longer available.",
  },
  // A trade offer: a list of cards a player wants plus the cards they'd trade away, shared as a link. Trading means swapping cards, never selling.
  tradeOffer: {
    // Menu item that starts a trade offer.
    menu: "Offer a trade",
    newTitle: "New trade",
    // Heading over the cards the player wants to get.
    lookingFor: "Looking for",
    searchCards: "Search cards",
    // Shown while the card list is still downloading, so some names can't be matched yet.
    loadingCards: "Loading cards…",
    // Under a wanted card when any set's version of it will do.
    anyPrinting: "Any printing",
    // Under a wanted card when foil or nonfoil will do.
    anyFinish: "Any finish",
    // Under a typed line the app couldn't match to a card. Tapping it opens card search.
    searchForCard: "Search for this card",
    // Shown when the player tries to share while some typed lines don't match a card.
    unknownCards: "Some cards weren't found. Tap each one to search for it, or delete it.",
    tooManyWants: "A trade can list up to {{count}} cards you want.",
    // Heading over the binders whose cards the player would trade away.
    forTrade: "For trade",
    cards_one: "{{count}} card",
    cards_other: "{{count}} cards",
    emptyCollection: "Add cards to your collection to offer them here.",
    // Shown when the picked binders hold more cards than one link can carry.
    mostValuable: "The link shows your {{count}} most valuable cards.",
    share: "Share offer",
    sendLink: "Send link",
    // Heading over a QR code.
    scanToOpen: "Scan to open this trade",
    // {{date}} is a day, such as January 9.
    expires: "This link works until {{date}}. Share again to update it.",
    shareMessage: "My trade offer on Scryve: {{url}}",
    shareFailed: "Could not share this trade.",
    // Title of someone else's trade offer. {{name}} is a username.
    ownersTrade: "{{name}}’s trade",
    sharedTitle: "Trade offer",
    ownTitle: "Your trade",
    // Tab with the viewer's own cards that the other player wants.
    yourCards: "Your cards",
    // The same tab for a viewer with no collection, who taps the cards they have.
    haveThese: "Do you have these?",
    // Tab with the cards the other player would trade away. {{name}} is a username.
    ownersBinder: "{{name}}’s binder",
    theirBinder: "Their binder",
    // On a wanted card the viewer's collection doesn't have.
    notOwned: "Not owned",
    // How many copies of a card are picked for the trade.
    pickedCopies: "{{picked}} of {{quantity}}",
    noWants: "No cards wanted.",
    noCards: "No cards here.",
    // Label over the value of the cards the other player gives. {{name}} is a username.
    ownerGives: "{{name}} gives",
    theyGive: "They give",
    // Shown when the other player's side of the trade is worth more.
    ownerGivesMore: "{{name}} gives {{delta}} more",
    theyGiveMore: "They give {{delta}} more",
    // Button that sends the viewer's picked cards to the other player as a message.
    sendTo: "Send to {{name}}",
    sendPicks: "Send picks",
    // Message to the other player. {{give}} and {{receive}} are lists of card names.
    picksMessage: "I'd trade {{give}} for your {{receive}}. {{url}}",
    receiveMessage: "I'm interested in your {{receive}}. {{url}}",
    giveMessage: "I have {{give}} for you. {{url}}",
    picksCopied: "Message copied",
    stopSharing: "Stop sharing",
    stopTitle: "Stop sharing this trade?",
    stopBody: "The link will stop working for everyone who has it.",
    stopFailed: "Could not stop sharing this trade.",
  },
  // Shareable store pull list opened on /deck/<token>: a store employee checks off or scans cards as they pull them, and the owner can add found cards to their collection.
  pullList: {
    // Fallback title and card-preview section label for a pull list.
    title: "Pull list",
    // Screen reader label while the pull list loads.
    loading: "Loading pull list",
    // Shown when the pull list was revoked or does not exist.
    unavailable: "This pull list is no longer available.",
    loadFailed: "Could not load this pull list.",
    // Live progress summary, e.g. "3 of 12 pulled".
    progress: "{{pulled}} of {{total}} pulled",
    // Remaining copies count shown beside progress, e.g. "9 left".
    remainingCount: "{{count}} left",
    // Shown when every copy on the pull list has been pulled.
    allPulled: "All pulled",
    // Placeholder for the instant search/filter input at the top of the pull list.
    searchPlaceholder: "Search cards on this list",
    // Accessibility label for the camera icon button that opens card scanning for the pull list.
    scanAction: "Scan cards to pull",
    // Empty scanner readout before any card is scanned in pull-list mode.
    scanPrompt: "Scan cards to mark them pulled.",
    // Banner shown when a scanned card matches an unpulled item on the pull list, e.g. "Pulled 1/1".
    scanMatched: "Pulled {{ratio}}",
    // Non-blocking feedback when a scanned card is on the pull list but all copies are already pulled.
    scanAlreadyPulled: "Already pulled",
    // Non-blocking feedback when a scanned card is not on the pull list.
    scanNotOnList: "Not on list",
    // Non-blocking feedback when a scanned card matches an open card name on the pull list, but in a different printing than requested.
    scanDifferentPrinting: "Different printing",
    // Feedback after the clerk adds a scanned off-list card to the pull list.
    scanAddedOffList: "Added",
    // Feedback after a scanned card is recorded as a replacement for another card on the pull list.
    scanReplaced: "{{card}} replaces {{target}}",
    // Scanner button on a pending off-list card that adds it to the pull list as an extra offered card.
    addToListAction: "Add to list",
    // One-tap scanner shortcut when a scanned card is a different printing of an open card on the pull list.
    replaceCardAction: "Replace {{card}}",
    // Section heading over cards that still have copies left to pull.
    remaining: "Remaining",
    // Section heading over cards whose needed copies have all been pulled.
    pulled: "Pulled",
    // Section heading over extra cards the clerk added that were not on the original pull list.
    addedSection: "Added",
    // Short badge on an extra card added off-list to distinguish it from requested cards.
    addedBadge: "Added",
    // Progress summary count of extra off-list cards added by the clerk, e.g. "2 added".
    addedCount: "{{count}} added",
    // Label on a replacement copy showing which requested card on the pull list it substitutes for.
    replacesCard: "Replaces {{card}}",
    // Accessibility label for removing an off-list card that was added to the pull list.
    removeOffered: "Remove {{card}} from list",
    // Shown when a search filter matches no items on the pull list.
    noMatches: "No matching cards",
    // Accessibility label for marking a card pulled.
    markPulled: "Mark {{card}} as pulled",
    // Accessibility label for unchecking a pulled card.
    unmarkPulled: "Mark {{card}} as not pulled",
    // Accessibility label for increasing pulled copies of a card.
    increasePulled: "Pull another {{card}}",
    // Accessibility label for decreasing pulled copies of a card.
    decreasePulled: "Unpull one {{card}}",
    // Error notice when updating an item fails.
    updateFailed: "Could not update this card. Try again.",
    // Owner menu action to share or copy the pull list link again.
    shareLink: "Share link",
    // Text sent with the pull list link in the system share sheet, which cuts off the end. Start with the words for "pull list" where the grammar allows. {{title}} is a deck's name or "To buy".
    // es: Use lista para tienda.
    // fr: Use liste pour boutique.
    // ja: Use ピッキングリスト.
    // ko: Use 준비 목록.
    shareMessage: "Pull list ({{title}}) on Scryve: {{url}}",
    shareFailed: "Could not share this pull list.",
    // Owner action to delete/deactivate the pull list link.
    revoke: "Revoke link",
    revokeTitle: "Revoke this pull list?",
    revokeBody: "Anyone with this link will no longer be able to view or update it.",
    revokeConfirm: "Revoke",
    revokeFailed: "Could not revoke this pull list.",
    // Owner bottom bar button to add all pulled cards to their collection.
    addFound_one: "Add {{count}} found to collection",
    addFound_other: "Add {{count}} found to collection",
    // Owner bottom bar button state when every pulled copy on the pull list has already been added to their collection.
    allAdded: "All found cards added",
    // Confirmation sheet message when every pulled copy is already in the owner's collection.
    alreadyAdded: "All pulled cards are already in your collection.",
    // Confirmation sheet message when cards were already added to the collection, and only the To buy list update needs retrying.
    pendingToBuyBody:
      "Your cards are in your collection. Retry to update your To buy list without adding duplicates.",
    // Confirmation sheet message when a synced import was interrupted before finishing on this device.
    pendingClaimBody:
      "An earlier import did not finish saving on this device. Retry to finish adding those cards without duplicates.",
    // Button to retry updating the To buy list after cards were already imported into the collection.
    retryToBuySync: "Update To buy list",
    // Button to retry finishing an interrupted synced pull-list import.
    retryImport: "Finish adding cards",
    // Error shown when syncing or claiming a pull-list import fails before adding cards to the collection.
    importFailed: "Could not add these cards right now. Try again.",
    // Error shown when collection import succeeded but updating the local To buy list failed.
    toBuySyncFailed:
      "Cards were added to your collection, but your To buy list could not be updated. Try again.",
    // Confirmation notice after adding found cards to the owner's collection.
    addedToCollection_one: "Added {{count}} card to your collection.",
    addedToCollection_other: "Added {{count}} cards to your collection.",
    // Checkbox in the confirmation sheet to apply pulled swaps and extra cards to the source deck list.
    updateDeckList: "Also update deck list",
    // Count of card swaps in the deck list update preview, e.g. "2 swaps".
    deckUpdateSwaps_one: "{{count}} swap",
    deckUpdateSwaps_other: "{{count}} swaps",
    // Count of extra cards to add to the main deck in the deck list update preview, e.g. "1 addition to main deck".
    deckUpdateAdds_one: "{{count}} addition to main deck",
    deckUpdateAdds_other: "{{count}} additions to main deck",
    // One swap line in the deck list update preview, e.g. "Replace Lightning Bolt with Chain Lightning".
    deckUpdateSwapLine: "Replace {{from}} with {{to}}",
    // One swap line for multiple copies in the deck list update preview, e.g. "Replace 2× Lightning Bolt with Chain Lightning".
    deckUpdateSwapLineCount: "Replace {{copies}} {{from}} with {{to}}",
    // One addition line in the deck list update preview, e.g. "Add Brainstorm to main deck".
    deckUpdateAddLine: "Add {{card}} to main deck",
    // One addition line for multiple copies in the deck list update preview, e.g. "Add 2× Brainstorm to main deck".
    deckUpdateAddLineCount: "Add {{copies}} {{card}} to main deck",
    // Notice after applying deck list updates during pull-list import.
    deckUpdated_one: "Updated {{count}} card in the deck list.",
    deckUpdated_other: "Updated {{count}} cards in the deck list.",
    // Notice when some deck list changes applied and others could not be applied (e.g. missing card, unresolved card, or deck limit).
    deckUpdatedPartial: "Updated {{applied}} in the deck list; skipped {{skipped}}.",
    // Notice when every deck list change was skipped (e.g. missing card, unresolved card, or deck limit).
    deckUpdateAllSkipped_one: "Skipped {{count}} deck list change.",
    deckUpdateAllSkipped_other: "Skipped {{count}} deck list changes.",
    // Notice when the source deck no longer exists, so only the collection import ran.
    deckUpdateNotFound: "Source deck wasn't found, so its deck list wasn't updated.",
    // Error when cards were added to the collection, but updating the deck list failed.
    deckUpdateFailed:
      "Could not update the deck list. Your cards were still added to your collection.",
    // Title of the confirmation sheet where the owner reviews pulled cards before adding them to their collection.
    confirmTitle: "Add found cards",
    // Subtitle explaining the owner can uncheck cards they passed on at the register.
    confirmSubtitle: "Uncheck any cards you skipped before adding to your collection.",
    // Button that opens a newly created pull list right away so the owner can track progress.
    openList: "Open pull list",
    // Error when creating a pull list fails.
    createFailed: "Could not create pull list.",
    // Notice when a deck has no cards to include in a pull list.
    emptyDeck: "Add cards to this deck before creating a pull list.",
    // Notice when a To buy list has no remaining cards to include in a pull list.
    emptyToBuy: "Add cards to your To buy list before creating a pull list.",
    // Error when a deck or To buy list exceeds the pull list card row limit.
    tooManyItems: "A pull list can hold at most {{max}} cards (this list has {{count}}).",
    // Error when a single card row exceeds the pull list copy limit.
    quantityTooHigh: "{{card}} exceeds the {{max}}-copy limit for a pull list.",
    // Error when the serialized pull list exceeds the size budget.
    tooLarge: "This pull list is too large to share. Remove some cards and try again.",
    // Notice after creating a pull list and sharing or copying its link.
    createdNotice: "Pull list link ready.",
  },
  suggestions: {
    title: "Suggestions",
    // Actions-sheet label with pending suggestions waiting.
    withCount: "Suggestions ({{count}})",
    // Shown when the deck has no pending suggestions yet.
    empty: "No pending suggestions.",
    // Attribution under each suggestion. {{name}} is the viewer's public username.
    from: "By {{name}}",
    someone: "Someone",
    // A pending suggestion the owner can put into the deck.
    apply: "Apply",
    dismiss: "Dismiss",
    applyFailed: "Could not apply this suggestion",
    dismissFailed: "Could not dismiss this suggestion",
  },
  multiSelect: {
    // Deck actions menu item and header title when entering card selection mode.
    selectCards: "Select cards",
    // Header title showing how many cards are currently selected in the deck.
    selectedCount: "{{count}} selected",
    // Accessibility label for tapping a deck section header (e.g. Creatures, Sideboard) to select or deselect all cards in that section.
    toggleSection: "Select all in {{section}}",
    // Bulk action button: adds the selected deck cards to the player's To buy shopping list.
    putInToBuy: "Put in To buy",
    // Bulk action button: opens a sheet to move the selected cards to another section, deck, or collection place.
    moveTo: "Move to",
    // Bulk action button: removes the selected cards from the deck.
    remove: "Remove",
    // Group header in the Move to sheet for other sections in the same deck (e.g. Sideboard, Main).
    moveInDeck: "In this deck",
    // Group header in the Move to sheet for moving the selected cards to another deck.
    moveAnotherDeck: "Another deck",
    // Group header in the Move to sheet for moving cards out of a built deck into a binder or Unsorted.
    moveOtherPlaces: "Other places",
    // Confirmation banner after moving selected cards to another section, deck, or place. {{target}} is the destination name.
    moved_one: "Moved {{count}} card to {{target}}",
    moved_other: "Moved {{count}} cards to {{target}}",
    // Error message if moving selected cards to another deck fails.
    moveFailed: "Couldn’t move those cards.",
    // Shown when the destination deck changed on another device before a move could finish.
    targetChanged: "That deck changed on another device. Try again.",
    // Shown when the source deck changed or switched version during a move, after undoing the destination change.
    sourceChanged: "This deck changed while moving. No cards were moved.",
    // Shown when none of the selected cards have physical copies in this deck's collection place.
    noCopiesInDeck: "None of the selected cards are in this deck’s copies.",
    // Shown when moving physical copies to another collection place fails.
    placeMoveFailed: "Couldn’t move those copies in your collection.",
    // Shown when cards reached {{target}}, removing them from this deck failed, and automatic rollback also failed.
    partialTransferRecovery:
      "Moved to {{target}}, but couldn’t finish removing them from this deck.",
    // Button label to retry removing moved cards from the source deck without adding them to the destination again.
    retryRemove: "Finish removing",
    // Shown when the player tries to move cards to another deck or place while this deck has unsaved card edits.
    saveCardsBeforeMove: "Save or discard your card changes first.",
    // Shown on reopen if a card move to {{target}} was interrupted before finishing.
    interruptedTransferRecovery: "A move to {{target}} was interrupted.",
    // Button label to resume an interrupted card move.
    resumeTransfer: "Finish move",
    // Shown when both decklists updated for {{target}}, but moving the physical collection copies failed.
    physicalMoveRecovery:
      "Moved cards to {{target}}, but their physical copies are still in this deck.",
    // Button label to retry moving physical collection copies between built decks.
    retryPhysicalMove: "Move copies",
  },
}

export default decks
