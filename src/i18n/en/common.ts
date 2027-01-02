const common = {
  back: "Back",
  cancel: "Cancel",
  clear: "Clear",
  close: "Close",
  delete: "Delete",
  done: "Done",
  edit: "Edit",
  optional: "optional",
  remove: "Remove",
  retry: "Retry",
  save: "Save",
  tryAgain: "Try again",
  undo: "Undo",
  // Joins short facts on one line, as in "Magic · 40 life · 4 players". Keep the spaces your language uses around it.
  separator: " · ",
  // Joins names in a list, as in "Ada, Ben, Cy". Use your language's list comma and spacing.
  listSeparator: ", ",
  // Joins the last two names in a list, as in "Ada, Ben & Cy". Keep the spaces your language uses; Arabic attaches و to the next word.
  listAnd: " & ",
  emptyState: {
    heading: "Nothing here yet",
    content: "No data found. Try refreshing or reloading the app.",
  },
  // One line shown while the phone downloads files that improve the card scanner or rules search.
  gameFiles: {
    // Button that downloads the files now, without waiting for Wi-Fi. {{megabytes}} is their size.
    useMobileData: "Use mobile data ({{megabytes}} MB)",
    // Shown next to a "Retry" button.
    failed: "Download stopped",
  },
  appMenu: {
    // Top-right header button on the main tabs that opens Account, Settings, and Support.
    menu: "Menu",
    menuUpdateReady: "Menu, update ready",
    menuStoreUpdate: "Menu, app update available",
    updateApp: "Update app",
    history: "History",
    settings: "Settings",
    settingsUpdateReady: "Settings, update ready",
    support: "Support",
    account: "Account",
    signIn: "Sign in",
    nearbyOnlyOn: "Nearby only: On",
    nearbyOnlyOff: "Nearby only: Off",
  },
  appNavigation: {
    decks: "Decks",
    // Bottom bar tab that opens card lookup and the collection.
    cards: "Cards",
    // Bottom bar tab and board pentagon button that opens the player's decks, binders, and collection.
    myCards: "My cards",
    // Bottom bar tab that opens card search and lookup.
    search: "Search",
    // Bottom bar button that opens the camera to scan a card and see its price. A verb, as short as possible.
    scan: "Scan",
    // Bottom bar tab that opens game history and stats.
    history: "History",
    // Bottom bar tab that opens events.
    events: "Events",
    // The Play tab.
    play: "Play",
    // The labels below sit beside a back chevron and name the screen it returns to.
    game: "Game",
    lobby: "Lobby",
    rules: "Rules",
  },
  // Home screen app-icon long-press menu shortcuts. Keep each label short (2–3 words).
  quickActions: {
    newGame: "New Game",
    hostGame: "Host Game",
    scanToJoin: "Scan to Join",
    searchCards: "Search Cards",
  },
  openUrl: {
    failed: "Couldn't open this link",
    noMailApp: "No mail app found",
    copy: "Copy",
  },
  retryableError: {
    retryingIn: "Retrying in {{seconds}}s",
  },
  selectField: {
    none: "None",
    triggerLabel: "{{label}}, {{value}}",
    openHint: {
      format: "Opens the format choices",
      commanderColor: "Opens the commander color choices",
      // es: Quote the visible label exactly: "Abre las opciones de «Añadir a»".
      addTo: "Opens the choices for where to add the card",
      // ko: '내 자리 선택지를 엽니다'.
      // es: Quote the visible label exactly: "Abre las opciones de «Soy yo»".
      thisIsMe: "Opens the choice of which seat is yours",
      yourDeck: "Opens your deck choices",
      // ja: Game system means the game: ゲームの選択肢を開きます. Never システム.
      // fr: "System" is the game (Magic, Pokémon…): say jeu, never système (Aucun jeu; salon sans jeu choisi).
      system: "Opens the system choices",
      list: "Opens the list choices",
      version: "Opens the version choices",
      planechase: "Opens the planar deck choices",
      archenemy: "Opens the archenemy choices",
      schemes: "Opens the scheme deck choices",
      winner: "Opens the winner choices",
    },
    closeLabel: {
      format: "Close format choices",
      commanderColor: "Close commander color choices",
      // es: Quote the visible label exactly: "Cerrar opciones de «Añadir a»".
      addTo: "Close the choices for where to add the card",
      // ko: '내 자리 선택지 닫기'.
      // es: Quote the visible label exactly: "Cerrar opciones de «Soy yo»".
      thisIsMe: "Close the choice of which seat is yours",
      yourDeck: "Close your deck choices",
      // ja: Game system means the game: ゲームの選択肢を閉じる. Never システム.
      // fr: "System" is the game (Magic, Pokémon…): say jeu, never système (Aucun jeu; salon sans jeu choisi).
      system: "Close system choices",
      list: "Close list choices",
      version: "Close version choices",
      planechase: "Close planar deck choices",
      archenemy: "Close archenemy choices",
      schemes: "Close scheme deck choices",
      winner: "Close winner choices",
    },
  },
  valueField: {
    readoutLabel: "{{label}}, {{value}}",
    decrease: "Decrease {{label}} by {{step}}",
    increase: "Increase {{label}} by {{step}}",
    longPressHint: "Long press to change it by {{step}}.",
  },
  optionGrid: {
    // Screen reader label for the pencil button after a row of number choices; it opens a field to type a different number.
    other: "Other value",
    // Screen reader label for a "7+" button after a row of number choices; it reveals the larger numbers. {{label}} is the row's heading, such as "Players".
    more: "{{label}}: {{from}} or more",
  },
}

export default common
