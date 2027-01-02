const feedback = {
  // Asks for an app store rating after a finished game. Scryve is built by one developer, Matt, who speaks in the first person.
  rating: {
    // One line under a finished game's results. Tapping it opens the ask.
    row: "Scryve is made by one person.",
    rowAction: "Rate it",
    title: "Made by one person",
    body: "I'm Matt, and I build Scryve on my own. A rating helps other players find it.",
    // Heading above quotes from players' posts and reviews.
    quotes: "What players are saying",
    rate: "Rate Scryve",
    feedback: "Send feedback",
    later: "Not now",
  },
  support: {
    // Placeholder in the one box where a player writes to the developer, and in the game menu's search while its Support tab is open.
    placeholder: "Ask, report, or suggest anything",
    // The first row under the game menu's Support tab. Leaves the game board for the Support screen.
    open: "Open Support",
    // Opens Support with what the player typed in search already in the box. {{query}} is that text.
    sendQuery: "Send “{{query}}”",
    yourFeedback: "Your feedback",
    showAll_one: "Show {{count}} message",
    showAll_other: "Show all {{count}} messages",
    // Heading above rows that solve a common problem when tapped, such as Restore purchases.
    fixes: "Quick fixes",
  },
  // Rows on Support that do the job when tapped. words: what a player might type when they need it, including different forms of a word, which aren't matched otherwise. Lowercase, separated by spaces, at least 4 letters each where the language allows. Leave out words common in other questions. Not shown.
  fixes: {
    restore: {
      title: "Restore purchases",
      words: "restore restored purchase purchased purchases paid bought",
      working: "Checking the store…",
      done: "Scryve Pro is back.",
      none: "No Scryve Pro purchase on this store account.",
    },
    manage: {
      title: "Manage or cancel subscription",
      words:
        "cancel cancelled canceled subscription subscribed refund refunded renew renewal billing",
    },
    deleteAccount: {
      title: "Delete account",
      words: "delete deleting deletion",
    },
    // Opens an email to the developer.
    signIn: {
      title: "Trouble signing in",
      words: "signin signing login password locked",
    },
  },
  // Where a message the player sent stands. One or two words, at the end of a row.
  status: {
    sent: "Sent",
    // The developer is keeping track of the bug or idea.
    tracked: "Tracked",
    // Matt is the developer's name.
    replied: "Matt replied",
    // A bug is fixed.
    fixed: "Fixed",
    // A requested feature, or another request, is finished.
    done: "Done",
  },
  // Shown in a feedback conversation after the app has had no connection to Scryve's servers for a few seconds.
  offline: "Offline. Your draft stays here until you're back.",
  compose: {
    addScreenshot: "Add screenshot",
    removeScreenshot: "Remove screenshot",
    selectedScreenshot: "Selected screenshot",
    screenshotFailed: "Couldn't add that screenshot. Try another image.",
    // Beside attached screenshots. Sentry is a company's name.
    screenshotNotice: "Sentry stores your screenshots and message for us.",
    // Under the Send button. <privacy> links to the Privacy Policy.
    notice:
      "Sends your app version and device type too. Any language works. AI may help us read it. <privacy>Privacy</privacy>",
    includeAccount: "Include my account",
    // Above the Include my account switch, when the message is about a payment or an account.
    accountAsk: "We may need your account to help with this.",
    // What a player might type about a payment or their account, beyond the words under fixes. Same rules as those, except "pro", the paid plan's name. Not shown.
    accountWords: "account accounts payment payments charged charges receipt invoice pro",
    // Under the message, explaining the Include my account switch.
    includeAccountHelper:
      "With your account included, replies sync to your devices and we see your username.",
    // Shown when a player sent too much feedback in a short time.
    rateLimited_one: "Too many sends. Try again in {{count}} minute.",
    rateLimited_other: "Too many sends. Try again in {{count}} minutes.",
  },
  mine: {
    // Marks a thread with a reply the player hasn't opened.
    unread: "New",
    deleteAll: "Delete my feedback",
    deleteHint:
      "Removes what this device sent and anything sent with your account. Bug details already sent to Sentry stay there.",
    deleteConfirmTitle: "Delete your feedback?",
    deleteConfirmBody:
      "This removes what this device sent and anything sent with your account, along with the replies. Bug details already sent to Sentry stay there.",
    delete: "Delete",
    deleteFailed: "Couldn't delete your feedback. Try again when you're online.",
  },
  thread: {
    missing: "This feedback is gone.",
    you: "You",
    // The developer's name, under a reply he wrote.
    matt: "Matt",
    // Placeholder in the box for writing back.
    reply: "Reply",
    // Under "Tracked" in a conversation.
    trackedHint: "You'll hear here when it's done.",
    send: "Send",
    // Under the player's latest message while it is on its way, then once the server has it.
    sending: "Sending…",
    sent: "Sent",
    sendFailed: "Couldn't send. Try again.",
    linked: "Sent with your account",
    linkedElsewhere: "Sent with a different account",
    notLinked: "Sent without your account.",
    // Links the thread to the signed-in account. Follows "Sent without your account."
    includeAccount: "Include it",
    // Follows "Sent without your account." when signed out. Signing in syncs replies across devices.
    signInToSync: "Sign in to sync it",
  },
  // Asked once, after the player's first feedback send.
  notifyPrompt: {
    title: "Get a notification for replies?",
    // ko: 'Either way' means with or without notifications: '알림을 받지 않아도 답변은 항상 Scryve에 표시됩니다.'
    body: "Replies always show up here in Scryve either way.",
    notNow: "Not now",
    notify: "Notify me",
  },
  unavailable: "Feedback needs Scryve's cloud, which isn't set up in this build.",
}

export default feedback
