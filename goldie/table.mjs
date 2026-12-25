/**
 * why: connected store scenes need other people at the table, and a Maestro flow can make HTTP
 * calls but not run node. goldie/maestro.ts serves these actions on 127.0.0.1 while flows run;
 * they act as the store account and as bots on this worktree's local Convex backend, never
 * production. A flow calls one with `runScript: { file: table.js, env: { ACTION: join } }`.
 */
import { execFileSync, spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import fs from "node:fs"
import http from "node:http"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { setTimeout } from "node:timers/promises"
import { URL, fileURLToPath } from "node:url"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const require = createRequire(import.meta.url)
const { ConvexClient } = require("convex/browser")
const { anyApi: api } = require("convex/server")

const { STORE_ACCOUNT, recordTodayGames } = require("./seed.cjs")
const { backendCredentials, botIdentity } = require("../scripts/bots.cjs")

export const TABLE_PORT = 4790

async function as(identity, run) {
  const credentials = await backendCredentials()
  const client = new ConvexClient(credentials.url, { logger: false })
  client.setAdminAuth(credentials.adminKey, identity)
  try {
    return await run(client)
  } finally {
    await client.close()
  }
}

const store = (run) =>
  as({ subject: STORE_ACCOUNT.clerkUserId, issuer: "https://scryve-goldie.invalid" }, run)

async function hostedGames(client) {
  const { page } = await client.query(api.games.activeConnectedGames, {
    paginationOpts: { numItems: 10, cursor: null },
  })
  return page.filter((game) => game.isHost)
}

/** why: a game in play ends as a win for the store account, so History shows it finished rather than abandoned. */
async function reset() {
  await store(async (client) => {
    for (const game of await hostedGames(client)) {
      if (game.status === "lobby") {
        await client.mutation(api.games.abandonGame, { publicId: game.publicId })
        continue
      }
      const { players } = await client.query(api.games.lobbyProjection, { publicId: game.publicId })
      const me = players.find((player) => player.controlledByMe)
      await client.mutation(api.games.finishGameWithOperation, {
        publicId: game.publicId,
        operationId: `goldie_${randomUUID().replaceAll("-", "")}`,
        result: { kind: "win", winnerPlayerIds: [me.playerId] },
      })
    }
  })
}

async function join() {
  const code = await store(async (client) => {
    const [game] = (await hostedGames(client)).sort((a, b) => b.updatedAt - a.updatedAt)
    if (!game) throw new Error("The store account hosts no game")
    const projection = await client.query(api.games.lobbyProjection, { publicId: game.publicId })
    // why: the host also controls unclaimed seats of a connected local game, so those count as open.
    const unclaimed = projection.players.filter((player) => player.controlledByMe).length - 1
    const missing = projection.playerCount - projection.players.length + unclaimed
    return { manualCode: projection.invitation?.manualCode, missing }
  })
  if (!code.manualCode) throw new Error("The lobby has no usable invite code")
  // why: bots joining at once race for the same open seat, so each one waits for the last to sit.
  // why: a short gap lets each arrival show in the lobby, which the preview films.
  for (let slot = 1; slot <= code.missing; slot++) {
    await seatBot(code.manualCode, slot)
    await setTimeout(700)
  }
}

async function seatBot(manualCode, slot) {
  const log = path.join(os.tmpdir(), `goldie-bot-${slot}.log`)
  const out = fs.openSync(log, "w")
  const args = ["scripts/bots.cjs", "join", manualCode, "--first", String(slot)]
  spawn(process.execPath, [...args, "--life-every", "off", "--duration", "6m"], {
    cwd: ROOT,
    detached: true,
    stdio: ["ignore", out, out],
  }).unref()
  fs.closeSync(out)
  for (let waited = 0; waited < 20000; waited += 250) {
    if (fs.readFileSync(log, "utf8").includes("joined")) return
    await setTimeout(250)
  }
  throw new Error(`Bot ${slot} did not join: ${fs.readFileSync(log, "utf8").trim()}`)
}

async function playFromBotPhones(steps, gapMs) {
  for (const [slot, delta] of steps) {
    const bot = botIdentity(slot)
    await as(bot.identity, async (client) => {
      const { page } = await client.query(api.games.activeConnectedGames, {
        paginationOpts: { numItems: 10, cursor: null },
      })
      const game = page.find((candidate) => candidate.status === "active")
      if (!game) throw new Error(`${bot.name} is not in an active game`)
      const lobby = await client.query(api.games.lobbyProjection, {
        publicId: game.publicId,
        deviceId: bot.deviceId,
      })
      const me = lobby.players.find((player) => player.controlledByMe)
      await client.mutation(api.games.changeLife, {
        publicId: game.publicId,
        playerId: me.playerId,
        operationId: `bot_${randomUUID().replaceAll("-", "")}`,
        delta,
        deviceId: bot.deviceId,
        clientCreatedAt: Date.now(),
      })
    })
    await setTimeout(gapMs)
  }
}

const BINDERS = [
  { name: "Trades", count: 214, cents: [900, 2600] },
  { name: "Favorites", count: 96, cents: [2400, 6000] },
  { name: "For sale", count: 340, cents: [300, 900] },
  { name: "Foils", count: 58, cents: [1200, 3000] },
  { name: "Bulk box", count: 1480, cents: [25, 60] },
]

async function cardScope() {
  const { url } = await backendCredentials()
  return `${encodeURIComponent(new URL(url).origin)}.${STORE_ACCOUNT.clerkUserId}`
}

const appData = () =>
  execFileSync(
    "xcrun",
    ["simctl", "get_app_container", process.env.GOLDIE_UDID, "com.sowinghope.count", "data"],
    { encoding: "utf8" },
  ).trim()

const androidSerial = () => process.env.GOLDIE_ANDROID_SERIAL

/** why: waits until the app has finished syncing the local card price catalog so binders, deck costs, and scanner prices never show $0.00. */
async function waitForCatalog(minPrices = 5000) {
  const serial = androidSerial()
  for (let waited = 0; waited < 90000; waited += 2000) {
    try {
      if (serial) {
        const size = Number(
          execFileSync(
            "adb",
            [
              "-s",
              serial,
              "shell",
              "run-as com.sowinghope.count stat -c %s cache/scryve-catalog.db 2>/dev/null || echo 0",
            ],
            { encoding: "utf8" },
          ).trim(),
        )
        // why: the populated Scryve price catalog is ~280 MB on Android; checking size avoids pulling 280 MB in a loop.
        if (size >= 100 * 1024 * 1024) return
      } else {
        const catPath = path.join(appData(), "Library/Caches/scryve-catalog.db")
        if (fs.existsSync(catPath)) {
          const count = Number(
            execFileSync(
              "sqlite3",
              [catPath, "SELECT COUNT(*) FROM prices WHERE source = 'tcgplayer';"],
              {
                encoding: "utf8",
              },
            ).trim(),
          )
          if (count >= minPrices) return
        }
      }
    } catch {}
    await setTimeout(2000)
  }
}

/** why: the capture build's camera shows this photo (goldie/scan-photo.patch and scan-photo-android.patch). */
async function scanPhoto() {
  await waitForCatalog()
  const serial = androidSerial()
  if (serial) {
    const dir = "/sdcard/Android/data/com.sowinghope.count/files"
    execFileSync("adb", [
      "-s",
      serial,
      "shell",
      "pm",
      "grant",
      "com.sowinghope.count",
      "android.permission.CAMERA",
    ])
    execFileSync("adb", ["-s", serial, "shell", "mkdir", "-p", dir])
    execFileSync("adb", [
      "-s",
      serial,
      "push",
      path.join(ROOT, "goldie/scan-photo.jpg"),
      `${dir}/scan-photo.jpg`,
    ])
    return
  }
  fs.copyFileSync(
    path.join(ROOT, "goldie/scan-photo.jpg"),
    path.join(appData(), "Documents/scan-photo.jpg"),
  )
}

function pullAndroidFile(serial, remote, local) {
  const fd = fs.openSync(local, "w")
  try {
    execFileSync(
      "adb",
      ["-s", serial, "exec-out", "run-as", "com.sowinghope.count", "cat", remote],
      {
        stdio: ["ignore", fd, "pipe"],
      },
    )
  } catch {
    fs.closeSync(fd)
    fs.rmSync(local, { force: true })
    return false
  }
  fs.closeSync(fd)
  const stat = fs.statSync(local)
  if (stat.size === 0) {
    fs.rmSync(local, { force: true })
    return false
  }
  if (stat.size < 256 && fs.readFileSync(local, "utf8").includes("No such file")) {
    fs.rmSync(local, { force: true })
    return false
  }
  return true
}

const ANDROID_CATALOG_CACHE = path.join(os.tmpdir(), "goldie-android-catalog.db")

function ensureAndroidCatalog(serial) {
  if (
    fs.existsSync(ANDROID_CATALOG_CACHE) &&
    fs.statSync(ANDROID_CATALOG_CACHE).size >= 100 * 1024 * 1024
  ) {
    return ANDROID_CATALOG_CACHE
  }
  if (!pullAndroidFile(serial, "cache/scryve-catalog.db", ANDROID_CATALOG_CACHE)) {
    throw new Error("Could not pull Android scryve-catalog.db")
  }
  for (const suffix of ["-wal", "-shm"]) {
    pullAndroidFile(serial, `cache/scryve-catalog.db${suffix}`, `${ANDROID_CATALOG_CACHE}${suffix}`)
  }
  return ANDROID_CATALOG_CACHE
}

/** why: replaces the capture app's own cards; the app reads them on its next launch. */
async function writeCards(statements) {
  const serial = androidSerial()
  if (serial) {
    execFileSync("adb", ["-s", serial, "shell", "am", "force-stop", "com.sowinghope.count"])
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "goldie-android-db-"))
    try {
      const localCards = path.join(tmp, "scryve-cards.db")
      const localCatalog = ensureAndroidCatalog(serial)
      const cardsRemote = pullAndroidFile(serial, "files/SQLite/scryve-cards.db", localCards)
        ? "files/SQLite/scryve-cards.db"
        : (pullAndroidFile(serial, "databases/scryve-cards.db", localCards),
          "databases/scryve-cards.db")
      for (const suffix of ["-wal", "-shm"]) {
        pullAndroidFile(serial, `${cardsRemote}${suffix}`, `${localCards}${suffix}`)
      }
      execFileSync("sqlite3", [localCards], {
        input: [
          ".timeout 5000",
          `ATTACH '${localCatalog}' AS catalog;`,
          "DELETE FROM collection_entries;",
          "DELETE FROM binders;",
          ...statements,
          "PRAGMA wal_checkpoint(TRUNCATE);",
        ].join("\n"),
      })
      const updated = fs.readFileSync(localCards)
      const dir = path.posix.dirname(cardsRemote)
      execFileSync(
        "adb",
        [
          "-s",
          serial,
          "shell",
          `run-as com.sowinghope.count sh -c 'mkdir -p ${dir} && rm -f ${cardsRemote}-wal ${cardsRemote}-shm && cat > ${cardsRemote}'`,
        ],
        { input: updated, maxBuffer: 64 * 1024 * 1024 },
      )
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
    return
  }
  const data = appData()
  execFileSync("sqlite3", [path.join(data, "Documents/SQLite/scryve-cards.db")], {
    input: [
      ".timeout 5000",
      `ATTACH '${path.join(data, "Library/Caches/scryve-catalog.db")}' AS catalog;`,
      "DELETE FROM collection_entries;",
      "DELETE FROM binders;",
      ...statements,
    ].join("\n"),
  })
}

/** why: owning most of a deck shows its page doing its job, which is naming the few cards left to find. */
async function deckCards() {
  await waitForCatalog()
  const scope = await cardScope()
  const now = Date.now()
  const cards = await store(async (client) => {
    const { cards } = await client.action(api.deckImports.resolvePreconstructed, {
      fileName: "DraconicDomination_C17",
    })
    return cards
  })
  const owned = cards.filter((_, index) => index % 5 !== 2)
  const text = (value) => `'${String(value).replaceAll("'", "''")}'`
  await writeCards(
    owned.map(
      (card, index) =>
        `INSERT INTO collection_entries (owner_scope, id, game, card_id, printing_id, name, set_code,
           collector_number, finish, condition, language, quantity, created_at, updated_at)
         VALUES (${text(scope)}, 'goldie-deck-${index}', 'mtg', ${text(card.oracleId)}, ${text(card.scryfallId)},
           ${text(card.name)}, '', '', 'nonfoil', 'NM', 'en', ${card.quantity}, ${now}, ${now});`,
    ),
  )
}

/**
 * why: synced cards need Pro, which this build has no store key to grant, so binders go straight
 * into the simulator's card database. Each holds real printings, so the app prices them itself.
 */
async function binders() {
  await waitForCatalog()
  await store(async (client) => {
    // why: the places list also shows decks, whose covers and formats carry publishers' art and names.
    const { decks } = await client.query(api.decks.listMine, {})
    for (const deck of decks) await client.mutation(api.decks.archive, { deckId: deck._id })
  })
  const now = Date.now()
  const scope = await cardScope()
  const statements = BINDERS.flatMap(({ name, count, cents: [low, high] }, index) => [
    `INSERT INTO binders (owner_scope, id, kind, name, created_at, updated_at)
     VALUES ('${scope}', 'goldie-${index}', 'binder', '${name}', ${now + index}, ${now - index});`,
    `INSERT INTO collection_entries (owner_scope, id, game, card_id, printing_id, name, set_code,
       collector_number, finish, condition, language, quantity, binder_id, created_at, updated_at)
     SELECT '${scope}', 'goldie-${index}-' || p.printing_id, p.game, p.card_id, p.printing_id, p.name,
       p.set_code, p.collector_number, 'nonfoil', 'NM', 'en', 1, 'goldie-${index}', ${now}, ${now}
     FROM catalog.printings p JOIN catalog.prices c USING (game, printing_id)
     WHERE c.source = 'tcgplayer' AND c.finish = 'nonfoil' AND c.retail_cents BETWEEN ${low} AND ${high}
     ORDER BY p.printing_id LIMIT ${count};`,
  ])
  await writeCards(statements)
}

/** why: resets local board/card state on Android without clearing Clerk's SecureStore session or the downloaded card catalog. */
async function resetLocal() {
  const serial = androidSerial()
  if (!serial) return
  execFileSync("adb", ["-s", serial, "shell", "am", "force-stop", "com.sowinghope.count"])
  execFileSync("adb", [
    "-s",
    serial,
    "shell",
    "run-as com.sowinghope.count rm -rf files/mmkv files/SQLite/scryve-cards.db files/SQLite/scryve-cards.db-wal files/SQLite/scryve-cards.db-shm databases/scryve-cards.db*",
  ])
}

/** why: keeps Friday Showdown's round 3 clock around ~32 min left even hours after seed.zip was exported. */
async function eventClock() {
  await store(async (client) => {
    const events = await client.query(api.events.mine, {})
    const active = events.find((e) => e.status === "active")
    if (!active) return
    const board = await client.query(api.events.board, { eventId: active.id })
    const clock = board?.clock ?? board?.event?.clock
    if (!clock) return
    const remainingMs = clock.durationMs - ((clock.pausedAt ?? Date.now()) - clock.startedAt)
    let need = Math.round((32 * 60 * 1000 - remainingMs) / 60000)
    while (need > 0) {
      const step = Math.min(need, 10)
      await client.mutation(api.events.adjustClock, {
        eventId: active.id,
        action: { kind: "adjust", minutes: step },
      })
      need -= step
    }
  })
}

const ACTIONS = {
  binders,
  "deck-cards": deckCards,
  "scan-photo": scanPhoto,
  "event-clock": eventClock,
  "reset-local": resetLocal,
  reset,
  join,
  // why: History should open on local and connected games mixed, so local games land just before it.
  "local-games": () => store(recordTodayGames),
  "damage": async () => {
    await playFromBotPhones(
      [
        [1, -11],
        [2, -6],
        [3, -18],
      ],
      0,
    )
    // why: give the device's Convex subscription a moment to render the incoming life changes before Maestro screenshots.
    await setTimeout(2500)
  },
  "play-live": () =>
    playFromBotPhones(
      [
        [1, -3],
        [3, -2],
        [2, -5],
        [1, -4],
      ],
      600,
    ),
}

export function serveTable() {
  const server = http.createServer((request, response) => {
    const action = ACTIONS[new URL(request.url ?? "/", "http://x").pathname.slice(1)]
    if (!action) return void response.writeHead(404).end("unknown action")
    action().then(
      () => response.writeHead(200).end("ok"),
      (error) => response.writeHead(500).end(String(error?.message ?? error)),
    )
  })
  return new Promise((resolve) => server.listen(TABLE_PORT, "127.0.0.1", () => resolve(server)))
}
