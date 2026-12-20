import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { catalogDb } from "@/storage/catalogDb"

import type { CollectorScanProfile } from "./cardScan"
import {
  buildFaceSignatureDescriptors,
  FACE_SIGNATURE_COLS,
  FACE_SIGNATURE_ROWS,
} from "./faceSignature"
import { encodeFinishes, encodeRarity } from "../../../convex/lib/cardPricing"
import { hydrateCatalog } from "../../../scripts/replay/match"
import { replaySession, type SessionFrame } from "../../../scripts/replay/session"
import energySamples from "../../../test/fixtures/energySamples.json"

jest.mock("../../../modules/card-text-reader", () => ({}))

const WIDTH = 960
const HEIGHT = 1280
const CORNERS = [
  { x: 0, y: 0 },
  { x: WIDTH, y: 0 },
  { x: WIDTH, y: HEIGHT },
  { x: 0, y: HEIGHT },
]
const ZEROS = "0000000000000000"
const ONES = "ffffffffffffffff"
const BASE_CELLS = Array.from(
  { length: FACE_SIGNATURE_COLS * FACE_SIGNATURE_ROWS },
  (_, i) => 64 + (i % FACE_SIGNATURE_COLS) * 4 + Math.floor(i / FACE_SIGNATURE_COLS) * 2,
)
const HOLO_CELLS = BASE_CELLS.map((value, i) => {
  const row = Math.floor(i / FACE_SIGNATURE_COLS)
  const col = i % FACE_SIGNATURE_COLS
  return row >= 13 && row <= 18 && col >= 16 && col <= 21 ? Math.max(0, value - 80) : value
})
const [BASE_FACE, HOLO_FACE] = buildFaceSignatureDescriptors([BASE_CELLS, HOLO_CELLS])
const HOLO_LIVE_SIGNATURE = HOLO_CELLS.map((value) => value.toString(16).padStart(2, "0")).join("")

const line = (text: string, y: number) => ({
  text,
  x: 380,
  y,
  width: 200,
  height: 24,
  angle: 0,
  confidence: 1,
})

type Frame = Partial<SessionFrame>
const card = (name: string, code?: string, extra: Frame = {}): Frame => ({
  lines: [line(name, 900)],
  bottomLines: code ? [line(code, 1150)] : [],
  ...extra,
})
const loose = { cardCorners: undefined }
const glare: Frame = { lines: [], bottomLines: [] }
const blank: Frame = { ...glare, ...loose }

function replay(frames: [at: number, frame: Frame][], profile: CollectorScanProfile = "onepiece") {
  return replaySession(
    frames.map(([at, frame]) => ({
      session: "s",
      at,
      image: "synthetic",
      width: WIDTH,
      height: HEIGHT,
      orientation: "raw",
      detections: [],
      cardCorners: CORNERS,
      lines: [],
      bottomLines: [],
      ...frame,
    })),
    profile,
  )
}

const kinds = (outcome: ReturnType<typeof replay>) => outcome.frames.map((frame) => frame.kind)

beforeAll(async () => {
  catalogDb.clearAll()
  const rows: [id: string, code: string, name: string, cardId: string, artHash?: string][] = [
    ["tcg:law-a", "OP01-002", "Trafalgar Law", "OP01-002", ZEROS],
    ["tcg:law-b", "OP01-002", "Trafalgar Law", "OP01-002", ONES],
    ["tcg:luffy", "OP01-024", "Monkey.D.Luffy", "OP01-024", ZEROS],
    ["tcg:x118", "OP17-118", "Rocks.D.Xebec", "OP17-118"],
    ["tcg:x039", "OP17-039", "Rocks.D.Xebec", "OP17-039"],
  ]
  const dir = mkdtempSync(join(tmpdir(), "session-catalog-"))
  mkdirSync(join(dir, "onepiece"))
  writeFileSync(
    join(dir, "onepiece", "printings.json"),
    JSON.stringify({
      version: "v1",
      sets: { op01: "OP01", op17: "OP17" },
      rows: rows.map(([id, code, name, cardId, artHash], index) => [
        id,
        cardId,
        name,
        code.slice(0, 4).toLowerCase(),
        code,
        encodeRarity("c"),
        encodeFinishes(["nonfoil"]),
        index + 1,
        "",
        "",
        "",
        artHash ?? "",
      ]),
    }),
  )
  writeFileSync(
    join(dir, "onepiece", "prices.json"),
    JSON.stringify({ version: "v1", asOf: 1000, prices: {} }),
  )
  await hydrateCatalog("onepiece", dir)
  mkdirSync(join(dir, "pokemon"))
  const pokemon = [
    ["me06-121", "Raikou ex", "dlr", "121/103"],
    ["sv1-58", "Pikachu", "svi", "058/198"],
    ["sv2-12", "Pikachu", "pal", "012/193"],
    ["sv6-12", "Phantump", "twm", "012/167"],
    ["tcg:570363", "Phantump", "twm", "012/167"],
    ["sv02-172", "Boss's Orders", "pal", "172/193"],
    ["tcg:538754", "Boss's Orders [Ghetsis]", "prz", "172/193"],
    ["tcg:515539", "Boss's Orders [Cyrus]", "prz", "132/172"],
    ["tcg:boss-202", "Boss's Orders", "ssh", "172/202"],
    ["base1-98", "Fire Energy", "bs", "98/102"],
    ["sve-002", "Fire Energy", "sve", "002/24", "", "", "Keiji Kinebuchi"],
    ["sve-010", "Fire Energy", "sve", "010/24"],
    ["sve-018", "Fire Energy", "sve", "018/24", "", BASE_FACE],
    ["sve-018-holo", "Fire Energy", "sve", "018/24", "Cosmos Holo", HOLO_FACE],
    ["mee-002", "Fire Energy", "mee", "002/16"],
  ].map(([id, name, set, code, variant = "", faceSignature = "", artist = ""], index) => [
    id,
    id,
    name,
    set,
    code,
    "U",
    1,
    index + 1,
    "",
    artist,
    variant,
    "",
    faceSignature,
  ])
  writeFileSync(
    join(dir, "pokemon", "printings.json"),
    JSON.stringify({
      version: "v1",
      sets: { dlr: "Delta Reign" },
      setYears: { bs: 1999, sve: 2023, mee: 2025 },
      rows: pokemon,
    }),
  )
  writeFileSync(
    join(dir, "pokemon", "prices.json"),
    JSON.stringify({ version: "v1", asOf: 1000, prices: {} }),
  )
  await hydrateCatalog("pokemon", dir)
  mkdirSync(join(dir, "mtg"))
  const mtg = [
    ["tmc-casey", "Casey Jones, Back Alley Brute", "tmc", "22", ["nonfoil", "foil"]],
    ["tmc-66", "Exotic Orchard", "tmc", "66", ["nonfoil"]],
    ["40k-227", "Arcane Signet", "40k", "227", ["nonfoil"]],
    ["tmc-57", "Arcane Signet", "tmc", "57", ["nonfoil"]],
    ["drc-51", "Arcane Signet", "drc", "51", ["nonfoil"]],
    ["sol-slp", "Sol Ring", "slp", "59", ["foil"]],
    ["sol-tmc", "Sol Ring", "tmc", "59", ["nonfoil", "foil"]],
  ] as const
  writeFileSync(
    join(dir, "mtg", "printings.json"),
    JSON.stringify({
      version: "v1",
      sets: { tmc: "TMC" },
      rows: mtg.map(([id, name, set, code, finishes], index) => [
        id,
        `ora-${id}`,
        name,
        set,
        code,
        encodeRarity("c"),
        encodeFinishes([...finishes]),
        index + 1,
        "",
        "",
        "",
        "",
      ]),
    }),
  )
  writeFileSync(
    join(dir, "mtg", "prices.json"),
    JSON.stringify({ version: "v1", asOf: 1000, prices: {} }),
  )
  await hydrateCatalog("mtg", dir)
})

describe("session replay", () => {
  it("adds an outlined exact read once and holds it after", () => {
    const outcome = replay([
      [0, card("Trafalgar Law", "OP01-002")],
      [120, card("Trafalgar Law", "OP01-002")],
      [240, card("Trafalgar Law", "OP01-002")],
    ])
    expect(kinds(outcome)).toEqual(["accept", "held", "held"])
    expect(outcome.adds).toHaveLength(1)
  })

  it("adds an outline-less read on two of three frames", () => {
    const outcome = replay([
      [0, card("Trafalgar Law", "OP01-002", loose)],
      [120, card("qqqq zzzz", undefined, loose)],
      [240, card("Trafalgar Law", "OP01-002", loose)],
    ])
    expect(kinds(outcome)).toEqual(["steady", "unread", "accept"])
    expect(outcome.adds.map((add) => add.name)).toEqual(["Trafalgar Law"])
  })

  it("re-adds after four blank frames but not after glare on the outlined card", () => {
    const law = card("Trafalgar Law", "OP01-002")
    const outcome = replay([
      [0, law],
      [100, glare],
      [200, glare],
      [300, glare],
      [400, glare],
      [500, law],
      [600, blank],
      [700, blank],
      [800, blank],
      [900, blank],
      [1000, law],
    ])
    expect(kinds(outcome)[5]).toBe("held")
    expect(outcome.adds.map((add) => add.at)).toEqual([0, 1000])
  })

  it("holds a peeking card to the cooldown, which counts from its last sighting", () => {
    const law = card("Trafalgar Law", "OP01-002", loose)
    const outcome = replay([
      [0, card("Trafalgar Law", "OP01-002")],
      [200, card("Monkey.D.Luffy", "OP01-024")],
      [400, law],
      [500, card("Monkey.D.Luffy", "OP01-024")],
      [4800, law],
      [9400, law],
      [9520, law],
    ])
    expect(kinds(outcome)).toEqual([
      "accept",
      "accept",
      "cooldown",
      "held",
      "cooldown",
      "steady",
      "accept",
    ])
  })

  it("lets an outlined card back in view pass the vote inside its cooldown once another card was added", () => {
    const outcome = replay([
      [0, card("Trafalgar Law", "OP01-002")],
      [200, card("Monkey.D.Luffy", "OP01-024")],
      [400, card("Trafalgar Law", "OP01-002")],
      [520, card("Trafalgar Law", "OP01-002")],
    ])
    expect(kinds(outcome).slice(2)).toEqual(["steady", "accept"])
    expect(outcome.adds.map((add) => add.name)).toEqual([
      "Trafalgar Law",
      "Monkey.D.Luffy",
      "Trafalgar Law",
    ])
  })

  it("never adds a card whose art refutes its code", () => {
    const refuted = card("Monkey.D.Luffy", "OP01-024", { artHash: ONES })
    const outcome = replay([
      [0, refuted],
      [120, refuted],
      [240, refuted],
    ])
    expect(kinds(outcome)).toEqual(["steady", "steady", "steady"])
    expect(outcome.adds).toEqual([])
  })

  it("waits on a name two cards share and adds each code as its own card", () => {
    const outcome = replay([
      [0, card("Rocks.D.Xebec")],
      [120, card("Rocks.D.Xebec")],
      [240, card("Rocks.D.Xebec", "OP17-118")],
      [360, card("Rocks.D.Xebec", "OP17-039")],
    ])
    expect(kinds(outcome)).toEqual(["steady", "steady", "accept", "accept"])
    expect(outcome.adds.map((add) => add.printingId)).toEqual(["tcg:x118", "tcg:x039"])
  })

  it("uses one catalog name lookup per replayed frame including upgrade resolution", () => {
    const law = card("Trafalgar Law", "OP01-002")
    const first = replay([[0, law]]).adds[0]
    const other = first.printingId === "tcg:law-a" ? ONES : ZEROS
    const byName = jest.spyOn(catalogDb, "findPrintingsByName")
    try {
      const outcome = replay([
        [0, law],
        [1000, { ...law, artHash: other }],
      ])
      expect(outcome.adds[0].upgrades).toBe(1)
      expect(byName).toHaveBeenCalledTimes(2)
    } finally {
      byName.mockRestore()
    }
  })

  it("refines the printing from art read within the upgrade window only", () => {
    const law = card("Trafalgar Law", "OP01-002")
    const [first] = replay([[0, law]]).adds
    const other = first.printingId === "tcg:law-a" ? ONES : ZEROS
    const otherId = first.printingId === "tcg:law-a" ? "tcg:law-b" : "tcg:law-a"
    const inWindow = replay([
      [0, law],
      [1000, { ...law, artHash: other }],
    ])
    expect(inWindow.adds).toMatchObject([{ printingId: otherId, upgrades: 1 }])
    const late = replay([
      [0, law],
      [1000, law],
      [2600, { ...law, artHash: other }],
    ])
    expect(late.adds).toMatchObject([{ printingId: first.printingId, upgrades: 0 }])
  })
})

describe("language reads", () => {
  const casey = (code: string) => card("Casey Jones, Back Alley Brute", code)

  it("ignores one weak DE read on Casey Jones instead of locking German", () => {
    const outcome = replay(
      [
        [0, casey("TMC • DE")],
        [120, casey("TMC • EN")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ name: "Casey Jones, Back Alley Brute", language: "en" }])
  })

  it("recovers when later clean frames read Casey Jones as English", () => {
    const outcome = replay(
      [
        [0, casey("TMC • DE")],
        [120, casey("TMC • DE")],
        [240, casey("TMC • EN")],
        [360, casey("TMC • EN")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ language: "en" }])
  })

  it("keeps a genuine non-English language read on agreeing frames", () => {
    const outcome = replay(
      [
        [0, casey("TMC • JA")],
        [120, casey("TMC • JA")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ language: "ja" }])
  })
})

describe("Pokémon printed outside the catalog", () => {
  const strip = (...lines: string[]): Frame => ({
    lines: [line("₩70", 300)],
    bottomLines: lines.map((text, index) => line(text, 1100 + index * 30)),
  })
  const steady = (frame: Frame) =>
    replay(
      [0, 120, 240, 360].map((at) => [at, frame]),
      "pokemon_tcg",
    )

  it("never adds the English card that shares a Chinese card's number", () => {
    const chineseDittoStrip = strip("Illus. Ounishi", "J) 30h C", "SeсПmоха erфaa.", "121/103 AR")
    const outcome = steady(chineseDittoStrip)
    expect(kinds(outcome)).toEqual(["unread", "unread", "unread", "unread"])
    expect(outcome.adds).toEqual([])
  })

  it("still names an English card from its strip alone, even with a stray homoglyph", () => {
    const cyrillicE = "\u0415"
    for (const code of ["DLR EN 121/103", `DLR ${cyrillicE}N 121/103`]) {
      const outcome = steady(strip("Illus. Ounishi", code))
      expect(outcome.adds).toMatchObject([{ name: "Raikou ex", printingId: "me06-121" }])
    }
  })
})

describe("Pokémon names several cards share", () => {
  const pokemon = (frames: [at: number, frame: Frame][]) => replay(frames, "pokemon_tcg")

  it("never adds a name-only read, however steady, until the strip names one card", () => {
    const nameOnly = card("Pikachu")
    for (const extra of [{}, loose]) {
      const outcome = pokemon([0, 150, 300, 450].map((at) => [at, { ...nameOnly, ...extra }]))
      expect(outcome.adds).toEqual([])
    }
    const unlocked = pokemon([
      [0, nameOnly],
      [150, nameOnly],
      [300, card("Pikachu", "012/193")],
      [450, card("Pikachu", "012/193")],
    ])
    expect(unlocked.adds).toMatchObject([{ name: "Pikachu", printingId: "sv2-12" }])
  })

  it("still adds a read number whose stamped variants share it", () => {
    const outcome = pokemon([0, 150, 300].map((at) => [at, card("Phantump", "012/167", loose)]))
    expect(outcome.adds).toMatchObject([{ name: "Phantump", collectorNumber: "012/167" }])
  })
})

describe("Basic Energy named by its symbol", () => {
  const pokemon = (frames: [at: number, frame: Frame][]) => replay(frames, "pokemon_tcg")
  const symbol: Frame = { energy: energySamples.fire }

  it("adds on two agreeing frames under the newest printing until the strip reads its own", () => {
    const outcome = pokemon([
      [0, symbol],
      [150, symbol],
      [300, card("Fire Energy", "SVE EN 010", symbol)],
    ])
    expect(kinds(outcome)).toEqual(["steady", "accept", "held"])
    expect(outcome.adds).toMatchObject([
      { name: "Fire Energy", printingId: "sve-010", printing: "confirmed", upgrades: 1 },
    ])
    expect(pokemon([0, 150].map((at) => [at, symbol])).adds).toMatchObject([
      { name: "Fire Energy", printingId: "mee-002", card: "ambiguous", printing: "ambiguous" },
    ])
  })

  it("keeps a printing only a partial strip read picked open to any later read", () => {
    const strip = (text: string) => ({ ...symbol, bottomLines: [line(text, 1150)] })
    const outcome = pokemon([
      [0, strip("SVE EN")],
      [150, strip("SVE EN")],
      [300, strip("SVE EN")],
      [450, strip("MEE EN")],
    ])
    expect(outcome.adds).toMatchObject([{ name: "Fire Energy", printingId: "mee-002" }])
  })

  it("never lets a weaker copyright year overwrite a stronger set read", () => {
    const strip = (text: string) => ({ ...symbol, bottomLines: [line(text, 1150)] })
    const outcome = pokemon([
      [0, strip("SVE EN")],
      [150, strip("SVE EN")],
      [300, strip("©2025 Pokémon")],
    ])
    expect(outcome.adds).toMatchObject([{ name: "Fire Energy", printingId: "sve-002" }])
  })

  it("keeps a printing confirmed across the initial two frames from being overwritten by a weaker read", () => {
    const strip = (text: string) => ({ ...symbol, bottomLines: [line(text, 1150)] })
    const outcome = pokemon([
      [0, strip("SVE EN")],
      [150, strip("002")],
      [300, strip("©2025 Pokémon")],
    ])
    expect(outcome.adds).toMatchObject([
      { name: "Fire Energy", printingId: "sve-002", printing: "confirmed", upgrades: 0 },
    ])
  })

  it("holds a set-and-number upgrade with sibling variants against weaker reads and allows face disambiguation", () => {
    const strip = (text: string) => ({ ...symbol, bottomLines: [line(text, 1150)] })
    const held = pokemon([
      [0, symbol],
      [150, symbol],
      [300, strip("SVE EN 018/24")],
      [450, strip("SVE EN")],
      [600, strip("©2025 Pokémon")],
    ])
    expect(held.adds).toMatchObject([{ name: "Fire Energy", printingId: "sve-018", upgrades: 1 }])

    const disambiguated = pokemon([
      [0, symbol],
      [150, symbol],
      [300, strip("SVE EN 018/24")],
      [450, { ...symbol, signature: HOLO_LIVE_SIGNATURE }],
    ])
    expect(disambiguated.adds).toMatchObject([
      { name: "Fire Energy", printingId: "sve-018-holo", printing: "confirmed", upgrades: 2 },
    ])
  })

  it("does not carry a guessed printing's artist onto a blank frame or block a later year read", () => {
    const strip = (text: string) => ({ ...symbol, bottomLines: [line(text, 1150)] })
    const blankFollowUp = pokemon([
      [0, strip("©2023 Pokémon")],
      [150, strip("©2023 Pokémon")],
      [300, symbol],
    ])
    expect(blankFollowUp.adds).toMatchObject([
      { name: "Fire Energy", printingId: "sve-002", printing: "ambiguous", upgrades: 0 },
    ])

    const yearRefine = pokemon([
      [0, strip("©2023 Pokémon")],
      [150, strip("©2023 Pokémon")],
      [300, strip("©2025 Pokémon")],
    ])
    expect(yearRefine.adds).toMatchObject([
      { name: "Fire Energy", printingId: "mee-002", upgrades: 1 },
    ])
  })

  it("never lets the symbol replace a card the text read", () => {
    const outcome = pokemon([0, 150].map((at) => [at, card("Pikachu", "012/193", symbol)]))
    expect(outcome.adds).toMatchObject([{ name: "Pikachu", printingId: "sv2-12" }])
  })

  it("never names a Chinese or Japanese Energy, which the English catalog lacks", () => {
    const chinese = { ...symbol, lines: [line("基本能量 基本超能量", 900)] }
    expect(pokemon([0, 150, 300].map((at) => [at, chinese])).adds).toEqual([])
  })

  it("adds another copy only once the first leaves the frame", () => {
    const outcome = pokemon([
      [0, symbol],
      [150, symbol],
      [300, blank],
      [450, blank],
      [600, symbol],
      [750, symbol],
      ...[900, 1050, 1200, 1350].map((at): [number, Frame] => [at, blank]),
      [1500, symbol],
      [1650, symbol],
    ])
    expect(outcome.adds.map((add) => add.at)).toEqual([150, 1650])
  })
})

describe("Pokémon printings the catalog names apart", () => {
  const pokemon = (frames: [at: number, frame: Frame][]) => replay(frames, "pokemon_tcg")
  const ghetsis = card("Boss's Orders [Ghetsis]", "PAL EN 172/193")
  const plain = card("Boss's Orders", "PAL EN 172/193")

  it("holds a card read under its other catalog name and number instead of adding it again", () => {
    const outcome = pokemon([0, 150, 300, 450].map((at, i) => [at, i < 2 ? ghetsis : plain]))
    expect(outcome.adds).toMatchObject([{ name: "Boss's Orders [Ghetsis]" }])
    expect(kinds(outcome).slice(1)).toEqual(["held", "held", "held"])
  })

  it("adds it again once the card leaves the frame, or when the number differs", () => {
    const otherSet = pokemon([
      [0, ghetsis],
      [150, card("Boss's Orders", "SSH EN 172/202")],
      [300, card("Boss's Orders", "SSH EN 172/202")],
    ])
    expect(otherSet.adds.map((add) => add.printingId)).toEqual(["tcg:538754", "tcg:boss-202"])
    const represented = pokemon([
      [0, ghetsis],
      ...[150, 300, 450, 600].map((at): [number, Frame] => [at, blank]),
      [750, plain],
      [900, plain],
    ])
    expect(represented.adds.map((add) => add.name)).toEqual([
      "Boss's Orders [Ghetsis]",
      "Boss's Orders",
    ])
    const cyrus = pokemon([
      [0, ghetsis],
      [150, card("Boss's Orders [Cyrus]", "132/172")],
      [300, card("Boss's Orders [Cyrus]", "132/172")],
    ])
    expect(cyrus.adds.map((add) => add.name)).toEqual([
      "Boss's Orders [Ghetsis]",
      "Boss's Orders [Cyrus]",
    ])
  })
})

describe("Magic foil star refinement", () => {
  it("keeps a foil star seen at add when a clean set and number refines the printing", () => {
    const outcome = replay(
      [
        [0, card("Sol Ring", "SLP ★ EN")],
        [400, card("Sol Ring", "TMC • EN 0059")],
        [700, card("Sol Ring", "TMC • EN 0059")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ printingId: "sol-tmc", finish: "foil" }])
  })

  it("clears foil forced only by a foil-only first printing on a dual-finish correction", () => {
    const outcome = replay(
      [
        [0, card("Sol Ring", "SLP • EN")],
        [400, card("Sol Ring", "TMC • EN 0059")],
        [700, card("Sol Ring", "TMC • EN 0059")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ printingId: "sol-tmc", finish: "nonfoil" }])
  })

  it("keeps a foil star seen after add when the initial printing forced foil", () => {
    const outcome = replay(
      [
        [0, card("Sol Ring", "SLP • EN")],
        [400, card("Sol Ring", "SLP ★ EN")],
        [800, card("Sol Ring", "TMC • EN 0059")],
      ],
      "magic",
    )
    expect(outcome.adds).toMatchObject([{ printingId: "sol-tmc", finish: "foil" }])
  })
})

describe("Magic sets the session read", () => {
  it("keeps a bare misread number outside them from picking a stray printing", () => {
    const outcome = replay(
      [
        [0, card("Exotic Orchard", "C 0066")],
        [150, card("Exotic Orchard", "C 0066")],
        [300, card("Arcane Signet", "U 0051")],
        [450, card("Arcane Signet", "U 0051")],
      ],
      "magic",
    )
    expect(outcome.adds.map((add) => add.printingId)).toEqual(["tmc-66", "tmc-57"])
  })

  it("includes a set first read on a correction to an added card", () => {
    const outcome = replay(
      [
        [0, card("Exotic Orchard")],
        [150, card("Exotic Orchard")],
        [300, card("Exotic Orchard", "C 0066")],
        [450, card("Arcane Signet", "U 0051")],
        [600, card("Arcane Signet", "U 0051")],
      ],
      "magic",
    )
    expect(outcome.adds.at(-1)?.printingId).toBe("tmc-57")
  })
})
