/**
 * why: store screenshots of decks and history need an account with real decks and a record.
 * This fills one on this worktree's local Convex backend (pnpm convex:local), acting as that
 * account through the backend's admin key the same way scripts/bots.cjs does, so it can never
 * reach production.
 *
 *   node goldie/seed.cjs
 */
const { ConvexClient } = require("convex/browser")
const { anyApi: api } = require("convex/server")
const { spawnSync } = require("node:child_process")
const { createHash } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const { setTimeout } = require("node:timers")

const { backendCredentials, botIdentity, lobbyIdentifiers } = require("../scripts/bots.cjs")
const { cliEnv } = require("../scripts/local-backend.cjs")

const DAY = 24 * 60 * 60 * 1000

/** why: a Clerk development-instance test account (OTP 424242); its password lives only in ~/.argent/secrets.env as GOLDIE_STORE_PASSWORD. */
const STORE_ACCOUNT = { clerkUserId: "user_3L17ULydvfKviJTRB25It4HXsDZ", username: "riley" }
const OPPONENTS = ["mara", "devon", "kenji", "sofia", "alex", "jordan"]

const POKEMON_LIST = `4 Charmander PAF 7
1 Charmeleon PAF 8
3 Charizard ex OBF 125
2 Pidgey OBF 162
2 Pidgeot ex OBF 164
2 Rotom V CRZ 45
1 Lumineon V BRS 40
1 Manaphy BRS 41
4 Rare Candy SVI 191
4 Ultra Ball SVI 196
4 Nest Ball SVI 181
4 Buddy-Buddy Poffin TEF 144
2 Super Rod PAL 188
2 Counter Catcher PAR 160
3 Professor's Research SVI 189
2 Lost Vacuum CRZ 135
2 Defiance Band SVI 169
3 Arven SVI 166
2 Iono PAL 185
2 Boss's Orders PAL 172
10 Fire Energy SVE 2`

const YUGIOH_LIST = `#main
3 Snake-Eye Ash
3 Snake-Eyes Poplar
2 Snake-Eye Oak
3 Ash Blossom & Joyous Spring
3 Maxx "C"
2 Effect Veiler
3 Original Sinful Spoils - Snake-Eye
2 Called by the Grave
1 Crossout Designator
3 Triple Tactics Talent
3 Diabellstar the Black Witch
3 Infinite Impermanence
2 Droll & Lock Bird
3 Pot of Prosperity
3 Fiendsmith Engraver
1 Snake-Eye Birch
#extra
1 Promethean Princess, Bestower of Flames
1 S:P Little Knight
1 I:P Masquerena`

// why: store art names no game, card or deck from a publisher, so these names are made up.
// why: win rates on the deck list read as believable records, not round numbers.
// why: Sky Fire is last because a returning player's first board follows the newest deck.
const DECKS = [
  {
    name: "Forest Rush",
    game: "mtg",
    format: "commander",
    precon: "ElvenEmpire_KHC",
    wins: 5,
    losses: 6,
  },
  {
    name: "Old Ghosts",
    game: "mtg",
    format: "commander",
    precon: "LoreholdSpirit_SOC",
    wins: 3,
    losses: 5,
  },
  {
    name: "Slow Burn",
    game: "pokemon",
    format: "standard",
    list: POKEMON_LIST,
    wins: 7,
    losses: 3,
  },
  { name: "Night Shift", game: "ygo", format: "advanced", list: YUGIOH_LIST, wins: 4, losses: 5 },
  {
    name: "Sky Fire",
    game: "mtg",
    format: "commander",
    precon: "DraconicDomination_C17",
    wins: 9,
    losses: 5,
  },
]

function stableId(...parts) {
  return `goldie_${createHash("sha256").update(parts.join(":")).digest("hex").slice(0, 24)}`
}

// why: deck imports share a per-account rate limit, and seeding imports back to back.
async function withRetry(run) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const limited = error.data?.code === "rate_limited"
      // why: card providers time out now and then, and one slow lookup should not end the seed.
      if (!limited && attempt >= 4) throw error
      const waitMs = limited ? error.data.retryAfterMs + 250 : attempt * 3000
      await new Promise((resolve) => setTimeout(resolve, waitMs))
    }
  }
}

async function deckCards(client, deck) {
  if (deck.precon) {
    const resolved = await withRetry(() =>
      client.action(api.deckImports.resolvePreconstructed, { fileName: deck.precon }),
    )
    return { cards: resolved.cards, unresolved: resolved.unresolved }
  }
  return await withRetry(() =>
    client.action(api.deckImports.resolvePasted, { list: deck.list, game: deck.game }),
  )
}

async function seedDecks(client) {
  const { decks: existing } = await client.query(api.decks.listMine, {})
  const byName = new Map(existing.map((deck) => [deck.name, deck]))
  for (const deck of DECKS) {
    if (byName.has(deck.name)) continue
    const { cards, unresolved } = await deckCards(client, deck)
    if (unresolved.length) console.log(`${deck.name}: unresolved ${unresolved.join(", ")}`)
    await client.mutation(api.decks.importResolved, {
      name: deck.name,
      format: deck.format,
      game: deck.game,
      cards,
    })
    console.log(`deck ${deck.name} (${cards.length} entries)`)
  }
  const { decks } = await client.query(api.decks.listMine, {})
  return new Map(decks.map((deck) => [deck.name, deck.latestVersionId]))
}

const COLORS = ["#B85636", "#41476E", "#39755C", "#94632D", "#77558A", "#A33A52"]
const SHAPES = ["heart", "triangle", "square", "diamond", "star", "hexagon"]
const PLAY = {
  mtg: { format: "commander", life: 40, seats: 4, winner: 14, loser: 0 },
  pokemon: { format: "standard", life: 6, seats: 2, winner: 0, loser: 2 },
  ygo: { format: "advanced", life: 8000, seats: 2, winner: 2600, loser: 0 },
}

// why: a deterministic shuffle, so re-running finds the same games instead of adding more.
function shuffled(items, salt) {
  return items
    .map((item, position) => ({ item, key: stableId(salt, String(position)) }))
    .sort((left, right) => (left.key < right.key ? -1 : 1))
    .map(({ item }) => item)
}

async function seedGames(client, versions) {
  const now = Date.now()
  const games = shuffled(
    DECKS.flatMap((deck) =>
      [...Array(deck.wins).fill(true), ...Array(deck.losses).fill(false)].map((won, index) => ({
        deck,
        won,
        index,
      })),
    ),
    "order",
  )
  for (const [order, { deck, won, index }] of games.entries()) {
    const play = PLAY[deck.game]
    const evening = new Date(now - (1 + Math.floor(order * 0.7)) * DAY)
    evening.setHours(18, 30, 0, 0)
    const finishedAt = evening.getTime() + ((order * 37 + index * 11) % 180) * 60 * 1000
    const winnerSeat = won ? 0 : 1 + (index % (play.seats - 1))
    const players = Array.from({ length: play.seats }, (_, seat) => ({
      localId: `p${seat + 1}`,
      seat: seat + 1,
      displayName:
        seat === 0 ? STORE_ACCOUNT.username : OPPONENTS[(index + seat) % OPPONENTS.length],
      color: COLORS[seat],
      shape: SHAPES[seat],
      currentLife: seat === winnerSeat ? play.winner : play.loser,
      ...(seat === 0 ? { me: true, deckVersionId: versions.get(deck.name) } : {}),
    }))
    await client.mutation(api.games.publishFinishedLocalGame, {
      publicId: stableId(deck.name, deck.precon ?? deck.list, String(index)),
      system: deck.game,
      format: play.format,
      ruleset: play.format,
      startingLife: play.life,
      startedAt: finishedAt - 45 * 60 * 1000,
      finishedAt,
      eventCount: 40 + index,
      players,
      result: { kind: "win", winnerLocalIds: [`p${winnerSeat + 1}`] },
    })
  }
  console.log(`${games.length} games`)
}

// why: seeded games all end on earlier days and capture runs finish connected games today, so History opened only on connected rows.
const TODAY = [
  { deck: "Slow Burn", minutesAgo: 2, won: true },
  { deck: "Sky Fire", minutesAgo: 24, won: false },
]

async function recordTodayGames(client) {
  const { decks } = await client.query(api.decks.listMine, {})
  const versions = new Map(decks.map((deck) => [deck.name, deck.latestVersionId]))
  const now = Date.now()
  for (const [index, game] of TODAY.entries()) {
    const deck = DECKS.find(({ name }) => name === game.deck)
    const play = PLAY[deck.game]
    const finishedAt = now - game.minutesAgo * 60 * 1000
    const winnerSeat = game.won ? 0 : 1
    const players = Array.from({ length: play.seats }, (_, seat) => ({
      localId: `p${seat + 1}`,
      seat: seat + 1,
      displayName:
        seat === 0 ? STORE_ACCOUNT.username : OPPONENTS[(index + seat) % OPPONENTS.length],
      color: COLORS[seat],
      shape: SHAPES[seat],
      currentLife: seat === winnerSeat ? play.winner : play.loser,
      ...(seat === 0 ? { me: true, deckVersionId: versions.get(deck.name) } : {}),
    }))
    await client.mutation(api.games.publishFinishedLocalGame, {
      publicId: stableId("today", deck.name, String(now)),
      system: deck.game,
      format: play.format,
      ruleset: play.format,
      startingLife: play.life,
      startedAt: finishedAt - 30 * 60 * 1000,
      finishedAt,
      eventCount: 30,
      players,
      result: { kind: "win", winnerLocalIds: [`p${winnerSeat + 1}`] },
    })
  }
}

const GUESTS =
  "Mara,Devon,Kenji,Sofia,Alex,Jordan,Priya,Theo,Nina,Omar,Lucy,Mateo,Hana,Felix,Ruby,Sam".split(
    ",",
  )

// why: a live round with some tables done shows pairings, the clock and standings on one screen.
async function seedEvent(client) {
  const { eventId } = await client.mutation(api.events.create, {
    name: "Friday Showdown",
    // why: an event page names its game, and store art names no publisher's.
    system: "none",
    gameName: "TCG",
    format: "",
    structure: "swiss",
    bestOf: 3,
    plannedRounds: 4,
    roundMinutes: 50,
    codeCandidates: lobbyIdentifiers().manualCodeCandidates,
    joinAsPlayer: false,
  })
  for (const name of GUESTS) await client.mutation(api.events.addGuest, { eventId, name })
  for (let round = 1; round <= 3; round++) {
    await client.mutation(api.events.startNextRound, { eventId })
    const { tables } = await client.query(api.events.board, { eventId })
    for (const [index, table] of tables.entries()) {
      if (round === 3 && index % 2) continue
      const loser = index % 3 === 0 ? 1 : 0
      await client.mutation(api.events.report, {
        tableId: table.id,
        result: {
          kind: "match",
          gamesWon: index % 4 === 3 ? [loser, 2] : [2, loser],
          gamesDrawn: 0,
        },
      })
    }
  }
  console.log("event Friday Showdown")
}

const HERE = path.dirname(require.resolve("./seed.cjs"))
const SNAPSHOT = path.join(HERE, "out", "seed.zip")

/** why: the restore is --replace-all, so every command names the verified local URL and admin key, which win over any deploy key an env file holds. */
async function convex(args) {
  const { url, adminKey } = await backendCredentials()
  const cwd = path.join(HERE, "out", "convex-cli")
  fs.mkdirSync(cwd, { recursive: true })
  fs.writeFileSync(path.join(cwd, "convex.json"), JSON.stringify({ functions: "../../../convex" }))
  fs.copyFileSync(path.join(HERE, "..", "package.json"), path.join(cwd, "package.json"))
  const bin = path.join(HERE, "..", "node_modules", ".bin", "convex")
  const result = spawnSync(bin, [...args, "--url", url, "--admin-key", adminKey], {
    cwd,
    env: cliEnv(),
    encoding: "utf8",
  })
  if (result.status !== 0)
    throw new Error(`convex ${args[0]} ${args[1] ?? ""} failed\n${result.stderr}`)
}

const runInternal = (name, args) => convex(["run", name, JSON.stringify(args)])

/** why: captures publish games to the store account, so each locale starts from the seeded backend instead of piling up the last locale's games. */
async function restoreSeed() {
  await convex(["import", "--replace-all", "--yes", SNAPSHOT])
}

// why: bots have no Clerk username, so seats would read "Player 2"; store art needs real names.
async function nameBots(credentials) {
  for (const [slot, username] of OPPONENTS.entries()) {
    const bot = botIdentity(slot)
    const client = new ConvexClient(credentials.url, { logger: false })
    client.setAdminAuth(credentials.adminKey, bot.identity)
    await client.mutation(api.users.syncCurrent, { displayName: username })
    await client.close()
    await runInternal("users:applyClerkUsername", {
      clerkUserId: bot.identity.subject,
      username,
    })
  }
  console.log(`named bots ${OPPONENTS.join(", ")}`)
}

async function main() {
  const { clerkUserId } = STORE_ACCOUNT
  const credentials = await backendCredentials()
  await nameBots(credentials)
  const client = new ConvexClient(credentials.url, { logger: false })
  client.setAdminAuth(credentials.adminKey, {
    subject: clerkUserId,
    issuer: "https://scryve-goldie.invalid",
  })
  try {
    // why: a fresh backend has never seen the store account sign in, so its user record is missing.
    await client.mutation(api.users.syncCurrent, { displayName: STORE_ACCOUNT.username })
    await runInternal("users:applyClerkUsername", {
      clerkUserId,
      username: STORE_ACCOUNT.username,
    })
    await runInternal("entitlements:setUserFeature", {
      clerkUserId,
      feature: "pro_decks_limit",
      enabled: true,
      source: "goldie",
    })
    const versions = await seedDecks(client)
    await seedGames(client, versions)
    const events = await client.query(api.events.mine, {})
    if (events.length === 0) await seedEvent(client)
  } finally {
    await client.close()
  }
  fs.mkdirSync(path.dirname(SNAPSHOT), { recursive: true })
  fs.rmSync(SNAPSHOT, { force: true })
  await convex(["export", "--path", SNAPSHOT])
  console.log(`snapshot ${SNAPSHOT}`)
}

if (require.main === module)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })

module.exports = { STORE_ACCOUNT, recordTodayGames, restoreSeed }
