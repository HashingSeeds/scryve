import { defineSchema, defineTable } from "convex/server"
import { v } from "convex/values"

import { suggestionCard } from "./lib/deckShares"
import { syncedDeckValidator, syncedVersionValidator } from "./lib/deckSync"
import { eventClock, eventPoints, eventStructure, eventTableResult } from "./lib/events/validators"
import { feedbackFix, feedbackKind } from "./lib/feedback"
import { gameRecapValidator } from "./lib/gameRecap"
import { lifeEditingValidator } from "./lib/gameRules"
import { playerGridLayoutValidator } from "./lib/layouts"
import {
  firstChoiceReasonValidator,
  firstPlayerModeValidator,
  freeMulligansValidator,
} from "./lib/mulligans"
import { deckLabelValidator, resultOpponentValidator } from "./lib/opponentDecks"
import { pullListImportQuantityValidator, pullListItemValidator } from "./lib/pullLists"
import { storedSyncRecordValidator } from "./lib/sync"
import { customCounterValidator, pokemonBoardValidator, seatRollValidator } from "./lib/table"
import { modeSetupValidator, tableModesValidator } from "./lib/tableModes"
import { gameVariantValidator, treacheryRoleValidator } from "./lib/treachery"
import { turnGroupsValidator, turnValidator } from "./lib/turns"

const genericDeckCardFields = {
  game: v.optional(v.string()),
  identityNamespace: v.optional(v.string()),
  cardId: v.optional(v.string()),
  providerCardId: v.optional(v.string()),
  printingId: v.optional(v.string()),
  section: v.optional(v.string()),
  entryKind: v.optional(v.string()),
  originalReference: v.optional(v.string()),
  category: v.optional(v.string()),
}

const legacyMagicDeckCardFields = {
  oracleId: v.optional(v.string()),
  scryfallId: v.optional(v.string()),
  commanderColor: v.optional(
    v.union(v.literal("W"), v.literal("U"), v.literal("B"), v.literal("R"), v.literal("G")),
  ),
}

const resultOutcome = v.union(
  v.literal("win"),
  v.literal("loss"),
  v.literal("draw"),
  v.literal("unknown"),
)

const matchSeat = v.object({
  seat: v.number(),
  displayName: v.string(),
  userId: v.optional(v.id("users")),
  deckId: v.optional(v.id("decks")),
  deckVersionId: v.optional(v.id("deckVersions")),
  deckName: v.optional(v.string()),
  deckKey: v.optional(v.string()),
  deckFingerprint: v.optional(v.string()),
  deckLabel: v.optional(deckLabelValidator),
  gamesWon: v.optional(v.number()),
  gamesDrawn: v.optional(v.number()),
  outcome: v.optional(resultOutcome),
  deletedAt: v.optional(v.number()),
})

const manualRecordValidator = v.object({
  total: v.number(),
  wins: v.number(),
  losses: v.number(),
  draws: v.number(),
  unknown: v.number(),
})

const manualStatsFields = {
  manualMatches: v.optional(manualRecordValidator),
  manualGames: v.optional(manualRecordValidator),
  connectedMatches: v.optional(manualRecordValidator),
}

const matchFields = {
  publicId: v.string(),
  ownerUserId: v.optional(v.id("users")),
  bestOf: v.union(v.literal(1), v.literal(3), v.literal(5)),
  system: v.optional(v.string()),
  format: v.optional(v.string()),
  // why: an embedded array is safe because writers cap seats at MAX_PLAYERS.
  seats: v.array(matchSeat),
  eventName: v.optional(v.string()),
  roundNumber: v.optional(v.number()),
  createdAt: v.number(),
  updatedAt: v.number(),
}

export default defineSchema({
  users: defineTable({
    clerkUserId: v.string(),
    displayName: v.string(),
    username: v.optional(v.string()),
    usernameNormalized: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    // Set when moderation pulls a username. While present, every surface other players can see
    // shows `placeholderUsername` instead of the name Clerk holds.
    moderationHold: v.optional(
      v.object({
        placeholderUsername: v.string(),
        heldUsername: v.string(),
        reason: v.union(v.literal("filter"), v.literal("reports"), v.literal("operator")),
        createdAt: v.number(),
      }),
    ),
    membershipMigrationVersion: v.optional(v.number()),
    membershipMigrationCursor: v.optional(v.string()),
    historyMigrationVersion: v.optional(v.number()),
    historyMigrationCursor: v.optional(v.string()),
    usernameWriteLock: v.optional(
      v.object({
        token: v.string(),
        expiresAt: v.number(),
      }),
    ),
    clerkUpdatedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_clerk_user", ["clerkUserId"])
    .index("by_username_normalized", ["usernameNormalized"]),

  games: defineTable({
    publicId: v.string(),
    hostUserId: v.optional(v.id("users")),
    hostGuestPlayerId: v.optional(v.id("gamePlayers")),
    hostGuestDeviceId: v.optional(v.string()),
    mode: v.union(v.literal("connected"), v.literal("local")),
    status: v.union(
      v.literal("lobby"),
      v.literal("active"),
      v.literal("finished"),
      v.literal("abandoned"),
    ),
    playerCount: v.number(),
    startingLife: v.number(),
    lifeStep: v.optional(v.number()),
    ruleset: v.string(),
    deckRequired: v.optional(v.boolean()),
    game: v.optional(v.string()),
    system: v.optional(v.string()),
    format: v.optional(v.string()),
    variant: v.optional(gameVariantValidator),
    layout: v.optional(playerGridLayoutValidator),
    // why: missing means only a seat's owner edits it, which is how every game before this field played.
    lifeEditing: v.optional(lifeEditingValidator),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    updatedAt: v.number(),
    currentInvitationId: v.optional(v.id("invitations")),
    rematchPublicId: v.optional(v.string()),
    rematchOfGameId: v.optional(v.id("games")),
    matchId: v.optional(v.id("matches")),
    matchGameNumber: v.optional(v.number()),
    matchBestOf: v.optional(v.union(v.literal(1), v.literal(3), v.literal(5))),
    // Reserved for a future event stream without enabling connected mutations in Phase 2.
    // Legacy event-count base. New life writes never patch this shared row.
    eventSequence: v.optional(v.number()),
    // why: pre-play setup writes (like a cleared waiting turn 1) keep eventSequence monotonic without marking the game played.
    preplayEventCount: v.optional(v.number()),
    designations: v.optional(v.record(v.string(), v.id("gamePlayers"))),
    turn: v.optional(turnValidator),
    turnGroups: v.optional(turnGroupsValidator),
    modeSetup: v.optional(modeSetupValidator),
    modes: v.optional(tableModesValidator),
    freeMulligans: v.optional(freeMulligansValidator),
    firstPlayerMode: v.optional(firstPlayerModeValidator),
    firstPlayerId: v.optional(v.id("gamePlayers")),
    firstRolls: v.optional(v.record(v.string(), v.number())),
    firstChooser: v.optional(
      v.object({ playerId: v.id("gamePlayers"), reason: firstChoiceReasonValidator }),
    ),
    firstPlayerSkipped: v.optional(v.boolean()),
  })
    .index("by_public_id", ["publicId"])
    .index("by_host_status", ["hostUserId", "status"])
    .index("by_host_guest_device_status", ["hostGuestDeviceId", "status"])
    .index("by_status_updated", ["status", "updatedAt"]),

  gamePlayers: defineTable({
    gameId: v.id("games"),
    seat: v.number(),
    userId: v.optional(v.id("users")),
    guestTokenHash: v.optional(v.string()),
    guestDeviceId: v.optional(v.string()),
    deviceId: v.optional(v.string()),
    displayName: v.string(),
    avatarUrl: v.optional(v.string()),
    usernameAtJoin: v.optional(v.string()),
    deckVersionId: v.optional(v.id("deckVersions")),
    deckKey: v.optional(v.string()),
    deckFingerprint: v.optional(v.string()),
    deckLabel: v.optional(deckLabelValidator),
    deletedAt: v.optional(v.number()),
    color: v.string(),
    shape: v.optional(v.string()),
    // why: installed clients only draw `shape`, so a Pro mark rides beside a free one they can still render.
    proShape: v.optional(v.string()),
    foil: v.optional(v.boolean()),
    currentLife: v.number(),
    startingLife: v.optional(v.number()),
    // Optional during the staged Phase 4.5A rollout. Counts only post-hot-path events.
    eventCount: v.optional(v.number()),
    lastEventAt: v.optional(v.number()),
    // why: a seat's app that predates editing any seat leaves this unset, so its game stays owner-only.
    editsAnySeat: v.optional(v.boolean()),
    // why: a seat's app that predates 7–10 seats leaves this unset, so its lobby can't grow past six.
    maxSeats: v.optional(v.number()),
    lastWrite: v.optional(
      v.object({
        actorUserId: v.optional(v.id("users")),
        actorPlayerId: v.optional(v.id("gamePlayers")),
        deviceId: v.string(),
        tappedAt: v.optional(v.number()),
      }),
    ),
    // Optional during the Phase 2→3 staged migration; migrateMyGameMemberships backfills it.
    resumable: v.optional(v.boolean()),
    joinedAt: v.number(),
    counters: v.optional(v.record(v.string(), v.number())),
    customCounters: v.optional(v.array(customCounterValidator)),
    pokemon: v.optional(pokemonBoardValidator),
    roll: v.optional(seatRollValidator),
    rollHistory: v.optional(v.array(seatRollValidator)),
    // why: other seats must not see a role until it is revealed or the game ends; only roleForViewer projects it.
    role: v.optional(treacheryRoleValidator),
    roleRevealed: v.optional(v.boolean()),
    seatPassHash: v.optional(v.string()),
    mulligans: v.optional(v.number()),
    partners: v.optional(v.boolean()),
    deckPartners: v.optional(v.boolean()),
  })
    .index("by_game", ["gameId"])
    .index("by_game_seat", ["gameId", "seat"])
    .index("by_game_user", ["gameId", "userId"])
    .index("by_game_guest_token_hash", ["gameId", "guestTokenHash"])
    .index("by_seat_pass_hash", ["seatPassHash"])
    .index("by_user", ["userId"])
    .index("by_user_resumable", ["userId", "resumable"]),

  invitations: defineTable({
    gameId: v.id("games"),
    token: v.string(),
    manualCode: v.string(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_manual_code", ["manualCode"])
    .index("by_game", ["gameId"]),

  gameWatches: defineTable({
    gameId: v.id("games"),
    code: v.string(),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_game", ["gameId"]),

  joinAttempts: defineTable({
    clerkUserId: v.string(),
    windowStartedAt: v.number(),
    attempts: v.number(),
    kind: v.optional(v.literal("seatLookup")),
    failedInvite: v.optional(v.string()),
    failedInviteAt: v.optional(v.number()),
  })
    .index("by_clerk_user", ["clerkUserId"])
    .index("by_clerk_user_kind", ["clerkUserId", "kind"]),

  gamePublishReceipts: defineTable({
    ownerUserId: v.id("users"),
    operationId: v.string(),
    requestKey: v.string(),
    publicId: v.string(),
    manualCode: v.string(),
    expiresAt: v.number(),
    players: v.array(
      v.object({
        localId: v.string(),
        playerId: v.id("gamePlayers"),
        seat: v.number(),
      }),
    ),
  }).index("by_owner_and_operation_id", ["ownerUserId", "operationId"]),

  gameEvents: defineTable({
    gameId: v.id("games"),
    playerId: v.id("gamePlayers"),
    operationId: v.string(),
    kind: v.string(),
    delta: v.optional(v.number()),
    fromPlayerId: v.optional(v.id("gamePlayers")),
    toPlayerId: v.optional(v.id("gamePlayers")),
    commander: v.optional(v.literal(1)),
    claimOperationId: v.optional(v.string()),
    actorUserId: v.optional(v.id("users")),
    actorPlayerId: v.optional(v.id("gamePlayers")),
    deviceId: v.optional(v.string()),
    clientCreatedAt: v.number(),
    serverCreatedAt: v.number(),
    undoOfOperationId: v.optional(v.string()),
    // why: a replayed operation id must carry the same action as the first send.
    actionIdentity: v.optional(v.string()),
    // Legacy global ordering only. New events use serverCreatedAt + document ID.
    sequence: v.optional(v.number()),
  })
    .index("by_game_server_time", ["gameId", "serverCreatedAt"])
    .index("by_game_operation", ["gameId", "operationId"])
    .index("by_game_and_undo_of", ["gameId", "undoOfOperationId"])
    .index("by_actor_user", ["actorUserId"]),

  // One row per commander/defender pair keeps totals bounded and avoids replaying the event log.
  gameCommanderDamage: defineTable({
    gameId: v.id("games"),
    fromPlayerId: v.id("gamePlayers"),
    toPlayerId: v.id("gamePlayers"),
    commander: v.optional(v.literal(1)),
    total: v.number(),
    updatedAt: v.number(),
  })
    .index("by_game", ["gameId"])
    .index("by_game_and_pair", ["gameId", "fromPlayerId", "toPlayerId"])
    .index("by_game_pair_and_commander", ["gameId", "fromPlayerId", "toPlayerId", "commander"]),

  // Pending rows are short-lived operational state; resolved rows remain as a bounded audit trail
  // only for the lifetime of the game and are never used to calculate totals.
  gameCommanderClaims: defineTable({
    gameId: v.id("games"),
    operationId: v.string(),
    resolutionOperationId: v.optional(v.string()),
    fromPlayerId: v.id("gamePlayers"),
    toPlayerId: v.id("gamePlayers"),
    commander: v.optional(v.literal(1)),
    delta: v.number(),
    status: v.union(v.literal("pending"), v.literal("confirmed"), v.literal("declined")),
    actorUserId: v.optional(v.id("users")),
    actorPlayerId: v.optional(v.id("gamePlayers")),
    deviceId: v.optional(v.string()),
    clientCreatedAt: v.number(),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedByUserId: v.optional(v.id("users")),
    resolvedByPlayerId: v.optional(v.id("gamePlayers")),
  })
    .index("by_game_operation", ["gameId", "operationId"])
    .index("by_game_and_status", ["gameId", "status"])
    .index("by_actor_user", ["actorUserId"])
    .index("by_resolved_by_user", ["resolvedByUserId"]),

  gameSummaries: defineTable({
    firstPlayerId: v.optional(v.id("gamePlayers")),
    clientGameId: v.optional(v.string()),
    gameId: v.id("games"),
    publicId: v.string(),
    finishedByUserId: v.optional(v.id("users")),
    terminalStatus: v.optional(v.union(v.literal("finished"), v.literal("abandoned"))),
    terminalReason: v.optional(v.string()),
    startingLife: v.number(),
    ruleset: v.string(),
    game: v.optional(v.string()),
    system: v.optional(v.string()),
    format: v.optional(v.string()),
    variant: v.optional(gameVariantValidator),
    eventCount: v.number(),
    finishedAt: v.number(),
    players: v.array(
      v.object({
        playerId: v.id("gamePlayers"),
        localId: v.optional(v.string()),
        resultId: v.optional(v.string()),
        deckKey: v.optional(v.string()),
        deckFingerprint: v.optional(v.string()),
        deckLabel: v.optional(deckLabelValidator),
        seat: v.number(),
        displayName: v.string(),
        userId: v.optional(v.id("users")),
        usernameAtFinish: v.optional(v.string()),
        deckId: v.optional(v.id("decks")),
        deckVersionId: v.optional(v.id("deckVersions")),
        deckNameAtFinish: v.optional(v.string()),
        deckVersionNumber: v.optional(v.number()),
        outcome: v.optional(resultOutcome),
        color: v.string(),
        shape: v.optional(v.string()),
        finalLife: v.number(),
        deletedAt: v.optional(v.number()),
        mulligans: v.optional(v.number()),
      }),
    ),
    freeMulligans: v.optional(freeMulligansValidator),
    resultKind: v.optional(v.union(v.literal("win"), v.literal("draw"), v.literal("unknown"))),
    winnerPlayerIds: v.optional(v.array(v.id("gamePlayers"))),
    matchId: v.optional(v.id("matches")),
    turnGroups: v.optional(turnGroupsValidator),
    nearby: v.optional(v.literal(true)),
    logged: v.optional(v.literal(true)),
    recap: v.optional(gameRecapValidator),
  })
    .index("by_game", ["gameId"])
    .index("by_public_id", ["publicId"]),

  gameCompletionReceipts: defineTable({
    hostUserId: v.id("users"),
    gameId: v.id("games"),
    operationId: v.string(),
    requestKey: v.string(),
    ack: v.object({
      publicId: v.string(),
      summaryId: v.id("gameSummaries"),
      finishedAt: v.number(),
    }),
  }).index("by_host_and_operation_id", ["hostUserId", "operationId"]),

  gameHistoryEntries: defineTable(
    v.union(
      v.object({
        userId: v.id("users"),
        source: v.optional(v.union(v.literal("connected"), v.literal("local"))),
        gameId: v.id("games"),
        summaryId: v.id("gameSummaries"),
        matchId: v.optional(v.id("matches")),
        finishedAt: v.number(),
        outcome: resultOutcome,
      }),
      v.object({
        userId: v.id("users"),
        source: v.literal("manual"),
        matchId: v.id("matches"),
        finishedAt: v.number(),
        outcome: resultOutcome,
      }),
    ),
  )
    .index("by_user_and_finished_at", ["userId", "finishedAt"])
    .index("by_user_and_game", ["userId", "gameId"]),

  decks: defineTable({
    deckKey: v.string(),
    movedToDeviceAt: v.optional(v.number()),
    ownerUserId: v.id("users"),
    syncId: v.optional(v.string()),
    syncRevision: v.optional(v.number()),
    guestLocalId: v.optional(v.string()),
    guestUpdatedAt: v.optional(v.number()),
    name: v.string(),
    format: v.string(),
    game: v.optional(v.string()),
    note: v.optional(v.string()),
    favoritedAt: v.optional(v.number()),
    bringingVersionId: v.optional(v.id("deckVersions")),
    // why: each game's own color codes (Magic: WUBRG letters, [] colorless), so other games can fill it later.
    identityColors: v.optional(v.array(v.string())),
    commanderNames: v.optional(v.array(v.string())),
    // why: archivedAt means deleted. The name predates unsynced decks and stays for installed clients.
    archivedAt: v.optional(v.number()),
    unsyncedAt: v.optional(v.number()),
    // why: the owner's deck head when this deck last changed, so a device pulls only decks past its cursor. Decks unchanged since this field shipped have none.
    headRevision: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_owner_and_updated_at", ["ownerUserId", "updatedAt"])
    .index("by_owner_and_archived_at", ["ownerUserId", "archivedAt"])
    .index("by_owner_and_archived_at_and_unsynced_at", {
      fields: ["ownerUserId", "archivedAt", "unsyncedAt"],
      staged: true,
    })
    .index("by_owner_and_guest_local_id", ["ownerUserId", "guestLocalId"])
    .index("by_owner_and_sync_id", ["ownerUserId", "syncId"])
    .index("by_owner_and_deck_key", ["ownerUserId", "deckKey"]),

  // why: a share link names a deck by an unguessable token, so a deck's id never leaves its owner.
  deckShares: defineTable({
    deckId: v.id("decks"),
    token: v.string(),
    mode: v.optional(v.union(v.literal("view"), v.literal("suggest"))),
    createdAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_deck", ["deckId"]),

  pullLists: defineTable({
    ownerUserId: v.id("users"),
    token: v.string(),
    title: v.string(),
    game: v.string(),
    sourceDeckKey: v.optional(v.string()),
    sourceDeckVersionId: v.optional(v.id("deckVersions")),
    items: v.array(pullListItemValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_owner", ["ownerUserId"]),

  pullListCopies: defineTable({
    ownerUserId: v.id("users"),
    pullListId: v.id("pullLists"),
    itemId: v.string(),
    copyId: v.string(),
    name: v.optional(v.string()),
    cardId: v.optional(v.string()),
    printingId: v.optional(v.string()),
    setCode: v.optional(v.string()),
    collectorNumber: v.optional(v.string()),
    finish: v.optional(v.string()),
    condition: v.optional(v.string()),
    language: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    smallImageUrl: v.optional(v.string()),
    replacement: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_pullListId", ["pullListId"])
    .index("by_pullListId_and_itemId", ["pullListId", "itemId"])
    .index("by_pullListId_and_itemId_and_copyId", ["pullListId", "itemId", "copyId"])
    .index("by_ownerUserId", ["ownerUserId"]),

  // why: synced per-owner import receipt table with bounded recentOps so a second device cannot double-import the same pull list.
  pullListImports: defineTable({
    ownerUserId: v.id("users"),
    token: v.string(),
    imported: v.array(pullListImportQuantityValidator),
    recentOps: v.array(
      v.object({
        operationId: v.string(),
        granted: v.array(pullListImportQuantityValidator),
      }),
    ),
    appliedDeckOps: v.optional(
      v.array(
        v.object({
          operationId: v.string(),
          status: v.union(v.literal("updated"), v.literal("not_found")),
          appliedCount: v.number(),
          skippedCount: v.number(),
          skippedIndexes: v.optional(v.array(v.number())),
        }),
      ),
    ),
    updatedAt: v.number(),
  })
    .index("by_owner_token", ["ownerUserId", "token"])
    .index("by_owner", ["ownerUserId"]),

  pullListImportReceipts: defineTable({
    ownerUserId: v.id("users"),
    token: v.string(),
    operationId: v.string(),
    granted: v.array(pullListImportQuantityValidator),
    chunked: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index("by_ownerUserId_and_token_and_operationId", ["ownerUserId", "token", "operationId"])
    .index("by_ownerUserId_and_token", ["ownerUserId", "token"])
    .index("by_ownerUserId", ["ownerUserId"]),

  pullListImportReceiptChunks: defineTable({
    ownerUserId: v.id("users"),
    token: v.string(),
    operationId: v.string(),
    chunkIndex: v.number(),
    granted: v.array(pullListImportQuantityValidator),
    createdAt: v.number(),
  })
    .index("by_ownerUserId_and_token_and_operationId_and_chunkIndex", [
      "ownerUserId",
      "token",
      "operationId",
      "chunkIndex",
    ])
    .index("by_ownerUserId_and_token", ["ownerUserId", "token"])
    .index("by_ownerUserId", ["ownerUserId"]),

  pullListImportedCopies: defineTable({
    ownerUserId: v.id("users"),
    token: v.string(),
    itemId: v.string(),
    copyId: v.string(),
    importedAt: v.number(),
  })
    .index("by_ownerUserId_and_token_and_itemId_and_copyId", [
      "ownerUserId",
      "token",
      "itemId",
      "copyId",
    ])
    .index("by_ownerUserId_and_token", ["ownerUserId", "token"])
    .index("by_ownerUserId", ["ownerUserId"]),

  deckSuggestions: defineTable({
    deckId: v.id("decks"),
    versionId: v.id("deckVersions"),
    fingerprint: v.string(),
    fromUserId: v.id("users"),
    cards: v.array(suggestionCard),
    status: v.union(v.literal("pending"), v.literal("applied"), v.literal("dismissed")),
    createdAt: v.number(),
  })
    .index("by_deckId_and_status", ["deckId", "status"])
    .index("by_deckId_and_fromUserId_and_status", ["deckId", "fromUserId", "status"])
    .index("by_fromUserId", ["fromUserId"]),

  deckSyncReceipts: defineTable({
    ownerUserId: v.id("users"),
    operationId: v.string(),
    requestKey: v.string(),
    result: syncedDeckValidator,
  }).index("by_owner_and_operation_id", ["ownerUserId", "operationId"]),

  deckVersionSyncReceipts: defineTable({
    ownerUserId: v.id("users"),
    operationId: v.string(),
    requestKey: v.string(),
    result: syncedVersionValidator,
  }).index("by_owner_and_operation_id", ["ownerUserId", "operationId"]),
  deckVersions: defineTable({
    deckId: v.id("decks"),
    versionNumber: v.number(),
    fingerprint: v.string(),
    syncRevision: v.optional(v.number()),
    name: v.optional(v.string()),
    note: v.optional(v.string()),
    cardCount: v.optional(v.number()),
    cardQuantity: v.optional(v.number()),
    coverImageUrl: v.optional(v.union(v.string(), v.null())),
    archivedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_deck_and_version_number", ["deckId", "versionNumber"])
    .index("by_deck_and_archived_at", ["deckId", "archivedAt"]),

  deckCards: defineTable({
    deckVersionId: v.id("deckVersions"),
    ...genericDeckCardFields,
    ...legacyMagicDeckCardFields,
    name: v.string(),
    imageUrl: v.optional(v.string()),
    smallImageUrl: v.optional(v.string()),
    quantity: v.number(),
    board: v.optional(v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander"))),
  })
    .index("by_deck_version", ["deckVersionId"])
    .index("by_deck_version_and_section", ["deckVersionId", "section"]),

  gameCards: defineTable({
    game: v.string(),
    identityNamespace: v.string(),
    cardId: v.string(),
    name: v.string(),
    nameNormalized: v.string(),
    category: v.optional(v.string()),
    facets: v.array(v.object({ key: v.string(), value: v.string() })),
    updatedAt: v.number(),
  })
    .index("by_game_and_identity_namespace_and_card_id", ["game", "identityNamespace", "cardId"])
    .index("by_game_and_name_normalized", ["game", "nameNormalized"])
    .searchIndex("search_name", { searchField: "name", filterFields: ["game"] }),

  cardPrintings: defineTable({
    gameCardId: v.id("gameCards"),
    game: v.string(),
    provider: v.string(),
    providerCardId: v.string(),
    printingId: v.string(),
    setCode: v.optional(v.string()),
    collectorNumber: v.optional(v.string()),
    language: v.optional(v.string()),
    rarity: v.optional(v.string()),
    typeLabel: v.optional(v.string()),
    costLabel: v.optional(v.string()),
    faces: v.array(
      v.object({
        index: v.number(),
        name: v.optional(v.string()),
        text: v.optional(v.string()),
        imageUrl: v.optional(v.string()),
        smallImageUrl: v.optional(v.string()),
      }),
    ),
    updatedAt: v.number(),
  })
    .index("by_game_card_id", ["gameCardId"])
    .index("by_game_and_printing_id", ["game", "printingId"]),

  cardDatasetSyncs: defineTable({
    game: v.string(),
    version: v.optional(v.string()),
    pending: v.optional(
      v.object({
        version: v.string(),
        nextIndex: v.number(),
        startedAt: v.number(),
        sweepCursor: v.optional(v.string()),
      }),
    ),
  }).index("by_game", ["game"]),

  providerHealth: defineTable({
    game: v.string(),
    provider: v.string(),
    operation: v.string(),
    status: v.union(v.literal("healthy"), v.literal("degraded"), v.literal("unavailable")),
    lastAttemptAt: v.number(),
    lastSuccessAt: v.optional(v.number()),
    responseMs: v.optional(v.number()),
    httpStatus: v.optional(v.number()),
    message: v.string(),
    updatedAt: v.number(),
  }).index("by_game_and_provider_and_operation", ["game", "provider", "operation"]),

  integrationOverrides: defineTable({
    game: v.string(),
    capability: v.string(),
    release: v.union(v.literal("enabled"), v.literal("permission_required"), v.literal("disabled")),
    note: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_game_and_capability", ["game", "capability"]),

  deckCatalogs: defineTable({
    game: v.string(),
    source: v.string(),
    externalId: v.string(),
    kind: v.string(),
    name: v.string(),
    format: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    publishedAt: v.optional(v.number()),
    fetchedAt: v.number(),
    identityColors: v.optional(v.array(v.string())),
    setName: v.optional(v.string()),
    commanderNames: v.optional(v.array(v.string())),
    // why: precon set code, set name, and commanders in one field, so Browse finds "40k", "warhammer" or "szarekh".
    searchText: v.optional(v.string()),
  })
    .index("by_game_and_source_and_external_id", ["game", "source", "externalId"])
    .index("by_game_and_fetched_at", ["game", "fetchedAt"])
    .index("by_game_and_kind_and_fetched_at", ["game", "kind", "fetchedAt"])
    .index("by_game_and_format_and_fetched_at", ["game", "format", "fetchedAt"])
    .index("by_game_and_format_and_kind_and_fetched_at", ["game", "format", "kind", "fetchedAt"])
    .index("by_game_and_format_and_published_at_and_fetched_at", [
      "game",
      "format",
      "publishedAt",
      "fetchedAt",
    ])
    .searchIndex("search_name", { searchField: "name", filterFields: ["game", "kind"] })
    .searchIndex("search_name_by_format", {
      searchField: "name",
      filterFields: ["game", "format", "kind"],
    })
    .searchIndex("search_text_by_format", {
      searchField: "searchText",
      filterFields: ["game", "format"],
    }),

  deckCatalogCards: defineTable({
    catalogDeckId: v.id("deckCatalogs"),
    game: v.string(),
    identityNamespace: v.optional(v.string()),
    cardId: v.optional(v.string()),
    providerCardId: v.optional(v.string()),
    printingId: v.optional(v.string()),
    name: v.string(),
    quantity: v.number(),
    section: v.string(),
    entryKind: v.string(),
    originalReference: v.optional(v.string()),
    category: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    smallImageUrl: v.optional(v.string()),
  }).index("by_catalog_deck_id", ["catalogDeckId"]),

  deckGameResults: defineTable({
    deckId: v.id("decks"),
    deckVersionId: v.id("deckVersions"),
    gameId: v.id("games"),
    playerId: v.id("gamePlayers"),
    userId: v.id("users"),
    outcome: resultOutcome,
    finishedAt: v.number(),
  }).index("by_user", ["userId"]),

  matches: defineTable(
    v.union(
      v.object({
        ...matchFields,
        source: v.literal("connected"),
        status: v.union(v.literal("active"), v.literal("finished"), v.literal("abandoned")),
        // why: drawn games don't count toward bestOf, so writers cap this length separately.
        gameIds: v.array(v.id("games")),
        finishedAt: v.optional(v.number()),
      }),
      v.object({
        ...matchFields,
        source: v.literal("manual"),
        finishedAt: v.number(),
      }),
    ),
  )
    .index("by_public_id", ["publicId"])
    .index("by_owner_user", ["ownerUserId"]),

  deckMatchResults: defineTable({
    deckId: v.id("decks"),
    deckVersionId: v.id("deckVersions"),
    matchId: v.id("matches"),
    userId: v.id("users"),
    source: v.union(v.literal("connected"), v.literal("manual")),
    outcome: resultOutcome,
    finishedAt: v.number(),
  }).index("by_user", ["userId"]),

  deckVersionStats: defineTable({
    deckId: v.id("decks"),
    deckVersionId: v.id("deckVersions"),
    games: v.number(),
    wins: v.number(),
    losses: v.number(),
    draws: v.number(),
    unknown: v.number(),
    ...manualStatsFields,
    updatedAt: v.number(),
  })
    .index("by_version", ["deckVersionId"])
    .index("by_deck", ["deckId"]),

  deckStats: defineTable({
    deckId: v.id("decks"),
    games: v.number(),
    wins: v.number(),
    losses: v.number(),
    draws: v.number(),
    unknown: v.number(),
    ...manualStatsFields,
    updatedAt: v.number(),
  }).index("by_deck", ["deckId"]),

  deckResults: defineTable({
    wentFirst: v.optional(v.boolean()),
    mulligans: v.optional(v.number()),
    keptHand: v.optional(v.number()),
    resultId: v.string(),
    userId: v.id("users"),
    deckKey: v.optional(v.string()),
    fingerprint: v.optional(v.string()),
    kind: v.union(v.literal("game"), v.literal("match")),
    source: v.union(
      v.literal("local"),
      v.literal("nearby"),
      v.literal("connected"),
      v.literal("manual"),
    ),
    outcome: resultOutcome,
    finishedAt: v.number(),
    summaryId: v.optional(v.id("gameSummaries")),
    matchId: v.optional(v.id("matches")),
    deltas: v.object({ games: v.optional(manualRecordValidator), ...manualStatsFields }),
    legacyDeckId: v.optional(v.id("decks")),
    podSize: v.optional(v.number()),
    deckVersionId: v.optional(v.id("deckVersions")),
    opponents: v.optional(v.array(resultOpponentValidator)),
  })
    .index("by_user_and_result_id", ["userId", "resultId"])
    .index("by_user_and_finished_at", ["userId", "finishedAt"])
    .index("by_user_and_deck_key_and_finished_at", ["userId", "deckKey", "finishedAt"]),

  deckKeyStats: defineTable({
    userId: v.id("users"),
    deckKey: v.string(),
    fingerprint: v.string(),
    games: v.number(),
    wins: v.number(),
    losses: v.number(),
    draws: v.number(),
    unknown: v.number(),
    ...manualStatsFields,
    updatedAt: v.number(),
  })
    .index("by_user_and_deck_key_and_fingerprint", ["userId", "deckKey", "fingerprint"])
    .index("by_user_and_fingerprint", ["userId", "fingerprint"]),

  cardNameCatalogs: defineTable({
    game: v.string(),
    fetchedAt: v.number(),
    names: v.string(),
    alternateNames: v.string(),
    refreshingUntil: v.optional(v.number()),
  }).index("by_game", ["game"]),

  cardReferences: defineTable({
    commanderEligibility: v.optional(
      v.union(v.literal("eligible"), v.literal("ineligible"), v.literal("color-choice")),
    ),
    commanderLegality: v.optional(v.string()),
    pauperCommanderLegality: v.optional(v.string()),
    colorIdentity: v.optional(v.string()),
    scryfallId: v.string(),
    oracleId: v.string(),
    name: v.string(),
    imageUrl: v.optional(v.string()),
    smallImageUrl: v.optional(v.string()),
    manaCost: v.optional(v.string()),
    typeLine: v.optional(v.string()),
    oracleText: v.optional(v.string()),
    keywords: v.optional(v.string()),
    faceDetails: v.optional(v.string()),
    setName: v.optional(v.string()),
    setCode: v.optional(v.string()),
    collectorNumber: v.optional(v.string()),
    rarity: v.optional(v.string()),
    power: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_scryfall_id", ["scryfallId"])
    .index("by_name", ["name"]),

  scryfallImageFallbacks: defineTable({
    oracleId: v.string(),
    urls: v.array(v.string()),
    fetchedAt: v.number(),
  }).index("by_oracle_id", ["oracleId"]),

  preconCatalogs: defineTable({
    fetchedAt: v.number(),
    refreshRequestedAt: v.optional(v.number()),
    rowsSyncedAt: v.optional(v.number()),
    identityCompleteAt: v.optional(v.number()),
    decks: v.array(
      v.object({
        fileName: v.string(),
        name: v.string(),
        code: v.optional(v.string()),
        setName: v.optional(v.string()),
        releaseDate: v.optional(v.string()),
        type: v.optional(v.string()),
      }),
    ),
  }),

  resolvedPreconstructedDecks: defineTable({
    fileName: v.string(),
    name: v.string(),
    cards: v.array(
      v.object({
        oracleId: v.string(),
        scryfallId: v.string(),
        name: v.string(),
        imageUrl: v.optional(v.string()),
        smallImageUrl: v.optional(v.string()),
        quantity: v.number(),
        board: v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander")),
      }),
    ),
    unresolved: v.array(v.string()),
    fetchedAt: v.number(),
    refreshingUntil: v.optional(v.number()),
    refreshClaimId: v.optional(v.string()),
  })
    .index("by_file_name", ["fileName"])
    .index("by_fetched_at", ["fetchedAt"]),

  preconstructedDeckOutlines: defineTable({
    fileName: v.string(),
    name: v.string(),
    cards: v.array(
      v.object({
        name: v.string(),
        quantity: v.number(),
        board: v.union(v.literal("main"), v.literal("sideboard"), v.literal("commander")),
        scryfallId: v.optional(v.string()),
      }),
    ),
    fetchedAt: v.number(),
  })
    .index("by_file_name", ["fileName"])
    .index("by_fetched_at", ["fetchedAt"]),

  preconstructedDeckFetches: defineTable({
    fileName: v.string(),
    claimId: v.string(),
    leaseUntil: v.number(),
  }).index("by_file_name", ["fileName"]),

  externalApiRateLimits: defineTable({
    bucket: v.string(),
    nextRequestAt: v.number(),
  }).index("by_bucket", ["bucket"]),

  scryfallUsage: defineTable({
    day: v.string(),
    endpoint: v.string(),
    requests: v.number(),
    rateLimited: v.number(),
  }).index("by_day_and_endpoint", ["day", "endpoint"]),

  userEntitlements: defineTable({
    userId: v.id("users"),
    feature: v.string(),
    enabled: v.boolean(),
    source: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user_and_feature", ["userId", "feature"])
    .index("by_user", ["userId"]),

  // why: one per user. Bumped once per sync write, so devices watch one small doc instead of their records.
  syncHeads: defineTable({
    ownerUserId: v.id("users"),
    revision: v.number(),
    liveRecords: v.number(),
    // why: decks count apart from `revision`, so a deck edit doesn't wake collection pulls and free accounts get a head too.
    deckRevision: v.optional(v.number()),
  }).index("by_owner", ["ownerUserId"]),

  syncRecords: defineTable(storedSyncRecordValidator)
    .index("by_owner_and_revision", ["ownerUserId", "revision"])
    .index("by_owner_and_type_and_id", ["ownerUserId", "type", "id"]),

  revenueCatCustomerStates: defineTable({
    appUserId: v.string(),
    enabled: v.boolean(),
    foil: v.optional(v.boolean()),
    environment: v.union(v.literal("PRODUCTION"), v.literal("SANDBOX")),
    observedAt: v.number(),
    renewsAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_app_user_id", ["appUserId"])
    .index("by_renews_at", ["renewsAt"]),

  revenueCatWebhookEvents: defineTable({
    eventId: v.string(),
    eventTimestampMs: v.number(),
    environment: v.optional(v.union(v.literal("PRODUCTION"), v.literal("SANDBOX"))),
    processedAt: v.number(),
  }).index("by_event_id", ["eventId"]),

  legalAcceptances: defineTable({
    clerkUserId: v.string(),
    document: v.union(v.literal("terms"), v.literal("privacy")),
    version: v.string(),
    platform: v.string(),
    acceptedAt: v.number(),
  })
    .index("by_clerk_user", ["clerkUserId"])
    .index("by_clerk_user_and_document", ["clerkUserId", "document"]),

  storeReleases: defineTable({
    platform: v.union(v.literal("ios"), v.literal("android")),
    version: v.string(),
    runtimeVersion: v.string(),
    commitAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_platform", ["platform"]),

  moderationReports: defineTable({
    reporterUserId: v.optional(v.id("users")),
    reportedUserId: v.optional(v.id("users")),
    gameId: v.optional(v.id("games")),
    reportedUsername: v.string(),
    reason: v.union(
      v.literal("offensive_username"),
      v.literal("harassment"),
      v.literal("impersonation"),
      v.literal("other"),
    ),
    note: v.optional(v.string()),
    status: v.union(v.literal("open"), v.literal("upheld"), v.literal("dismissed")),
    autoAction: v.optional(v.union(v.literal("held_on_filter"), v.literal("held_on_reports"))),
    matchedTerms: v.optional(v.array(v.string())),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolutionNote: v.optional(v.string()),
    retentionExpiresAt: v.optional(v.number()),
    legalHoldUntil: v.optional(v.number()),
  })
    .index("by_status_and_created_at", ["status", "createdAt"])
    .index("by_reported_user", ["reportedUserId"])
    .index("by_reporter_and_reported", ["reporterUserId", "reportedUserId"])
    .index("by_retention_expires_at", ["retentionExpiresAt"]),

  userBlocks: defineTable({
    blockerUserId: v.id("users"),
    blockedUserId: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_blocker", ["blockerUserId"])
    .index("by_blocker_and_blocked", ["blockerUserId", "blockedUserId"])
    .index("by_blocked", ["blockedUserId"]),

  accountDeletionRequests: defineTable({
    clerkUserId: v.string(),
    userId: v.optional(v.id("users")),
    receiptId: v.optional(v.id("accountDeletionReceipts")),
    status: v.union(v.literal("processing"), v.literal("identity_pending"), v.literal("failed")),
    attempts: v.number(),
    requestedAt: v.number(),
    updatedAt: v.number(),
    lastError: v.optional(v.string()),
  }).index("by_clerk_user", ["clerkUserId"]),

  accountDeletionReceipts: defineTable({
    deletedIdentityHash: v.optional(v.string()),
    token: v.string(),
    status: v.union(
      v.literal("processing"),
      v.literal("identity_pending"),
      v.literal("failed"),
      v.literal("completed"),
    ),
    requestedAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_deleted_identity_hash", ["deletedIdentityHash"]),

  feedbackRequests: defineTable({
    kind: feedbackKind,
    body: v.string(),
    senderHash: v.string(),
    userId: v.optional(v.id("users")),
    appVersion: v.optional(v.string()),
    platform: v.optional(v.string()),
    sentryEventId: v.optional(v.string()),
    runtimeVersion: v.optional(v.string()),
    issue: v.optional(v.number()),
    fixedIn: v.optional(feedbackFix),
    awaitingStore: v.optional(v.union(v.literal("ios"), v.literal("android"))),
    unread: v.boolean(),
    updatedAt: v.number(),
    rakazoPending: v.optional(v.literal(true)),
  })
    .index("by_sender_and_updated_at", ["senderHash", "updatedAt"])
    .index("by_user_and_updated_at", ["userId", "updatedAt"])
    .index("by_issue_and_fixed_in", ["issue", "fixedIn"])
    .index("by_awaiting_store", ["awaitingStore"])
    .index("by_rakazo_pending", ["rakazoPending"]),

  feedbackMessages: defineTable({
    requestId: v.id("feedbackRequests"),
    from: v.union(v.literal("player"), v.literal("team")),
    body: v.string(),
  }).index("by_request", ["requestId"]),

  feedbackApolloCursor: defineTable({ after: v.number() }),
  pushDevices: defineTable({
    senderHash: v.string(),
    userId: v.optional(v.id("users")),
    token: v.string(),
    locale: v.optional(v.string()),
    feedbackReplies: v.boolean(),
    renewalReminders: v.boolean(),
  })
    .index("by_sender_hash", ["senderHash"])
    .index("by_user_id", ["userId"])
    .index("by_token", ["token"]),
  events: defineTable({
    // why: optional so account deletion can detach an organizer without deleting other players' standings.
    ownerUserId: v.optional(v.id("users")),
    code: v.string(),
    name: v.string(),
    system: v.string(),
    gameName: v.optional(v.string()),
    format: v.string(),
    structure: eventStructure,
    bestOf: v.union(v.literal(1), v.literal(3), v.literal(5)),
    points: eventPoints,
    plannedRounds: v.number(),
    roundMinutes: v.number(),
    status: v.union(v.literal("registration"), v.literal("active"), v.literal("finished")),
    round: v.number(),
    clock: v.optional(eventClock),
    playerCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    finishedAt: v.optional(v.number()),
    nearbyId: v.optional(v.string()),
    slug: v.optional(v.string()),
    startsAt: v.optional(v.number()),
    timeZone: v.optional(v.string()),
    venue: v.optional(v.string()),
    about: v.optional(v.string()),
    coverId: v.optional(v.id("_storage")),
  })
    .index("by_code", ["code"])
    .index("by_slug", ["slug"])
    .index("by_cover_id", ["coverId"])
    .index("by_owner_user_and_status", ["ownerUserId", "status"])
    .index("by_owner_user_and_nearby_id", ["ownerUserId", "nearbyId"]),

  eventPlayers: defineTable({
    eventId: v.id("events"),
    userId: v.optional(v.id("users")),
    name: v.string(),
    droppedAt: v.optional(v.number()),
    joinedAt: v.number(),
  })
    .index("by_event", ["eventId"])
    .index("by_event_and_user", ["eventId", "userId"])
    .index("by_user", ["userId"]),

  eventTables: defineTable({
    eventId: v.id("events"),
    round: v.number(),
    table: v.number(),
    playerIds: v.array(v.id("eventPlayers")),
    status: v.union(v.literal("open"), v.literal("reported"), v.literal("confirmed")),
    result: v.optional(eventTableResult),
    reportedBy: v.optional(v.id("eventPlayers")),
    updatedAt: v.number(),
  }).index("by_event_and_round", ["eventId", "round"]),

  rulesSources: defineTable({
    game: v.string(),
    url: v.string(),
    version: v.string(),
    updatedAt: v.number(),
  }).index("by_game", ["game"]),

  // why: kept separate from rulesSources so hourly no-op checks never invalidate every client's live rules subscription.
  rulesSourceChecks: defineTable({
    game: v.string(),
    pageEtag: v.optional(v.string()),
    checkedAt: v.number(),
  }).index("by_game", ["game"]),
})
