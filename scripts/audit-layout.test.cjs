const assert = require("node:assert/strict")
const fs = require("node:fs")
const test = require("node:test")

const { auditLayoutSnapshot } = require("./audit-layout.cjs")
const { decodePng, encodePng, measureInkOffset } = require("./lib/png.cjs")
const { buildMatrixPlan, runMatrix } = require("./qa-matrix.cjs")

function makeSolidPng(width, height, bg, drawRects = []) {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = bg[0]
    data[i * 4 + 1] = bg[1]
    data[i * 4 + 2] = bg[2]
    data[i * 4 + 3] = 255
  }
  for (const r of drawRects) {
    for (let y = r.y; y < r.y + r.h; y++) {
      for (let x = r.x; x < r.x + r.w; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue
        if (r.radius) {
          const rx = Math.max(r.x + r.radius - x, 0, x - (r.x + r.w - r.radius - 1))
          const ry = Math.max(r.y + r.radius - y, 0, y - (r.y + r.h - r.radius - 1))
          if (rx * rx + ry * ry > r.radius * r.radius) continue
        }
        const i = (y * width + x) * 4
        data[i] = r.color[0]
        data[i + 1] = r.color[1]
        data[i + 2] = r.color[2]
        data[i + 3] = 255
      }
    }
  }
  return decodePng(encodePng({ width, height, data }))
}

test("PNG codec round-trips RGBA pixels and measures ink offset on flat and rounded pill controls", () => {
  const centered = makeSolidPng(
    100,
    100,
    [20, 20, 20],
    [{ x: 30, y: 40, w: 40, h: 20, color: [255, 255, 255] }],
  )
  const ok = measureInkOffset(centered, { x: 10, y: 20, w: 80, h: 60 })
  assert.ok(ok && Math.abs(ok.offsetY) <= 0.5 && Math.abs(ok.offsetX) <= 0.5)

  const shiftedPill = makeSolidPng(
    160,
    80,
    [18, 18, 22],
    [
      { x: 20, y: 16, w: 120, h: 48, radius: 24, color: [58, 62, 74] },
      { x: 90, y: 34, w: 12, h: 12, color: [250, 250, 250] },
    ],
  )
  const pillOff = measureInkOffset(shiftedPill, { x: 20, y: 16, w: 120, h: 48 })
  assert.ok(pillOff && pillOff.offsetX >= 14, `expected pill offset >= 14, got ${pillOff?.offsetX}`)

  const darkGlyphPill = makeSolidPng(
    160,
    80,
    [18, 18, 22],
    [
      { x: 20, y: 16, w: 120, h: 48, radius: 24, color: [220, 224, 232] },
      { x: 90, y: 34, w: 12, h: 12, color: [18, 18, 22] },
    ],
  )
  const darkGlyphOff = measureInkOffset(darkGlyphPill, { x: 20, y: 16, w: 120, h: 48 })
  assert.ok(
    darkGlyphOff && darkGlyphOff.offsetX >= 14,
    `expected exterior-colored glyph offset >= 14, got ${darkGlyphOff?.offsetX}`,
  )
})

test("auditLayoutSnapshot catches overlap, cutout, keyboard from snapshot, agent-device kind, pentagon action IDs, raw i18n, and off-center ink", () => {
  const png = makeSolidPng(
    393,
    852,
    [18, 18, 22],
    [{ x: 40, y: 215, w: 120, h: 12, color: [250, 250, 250] }],
  )
  const snapshot = {
    data: {
      viewport: { width: 393, height: 852 },
      keyboard: { visible: true, frame: { x: 0, y: 200, width: 393, height: 300 } },
      nodes: [
        {
          index: 1,
          parentIndex: 0,
          id: "player-name-1",
          kind: "static-text",
          label: "Player 1",
          rect: { x: 140, y: 14, w: 120, h: 24 },
        },
        {
          index: 2,
          parentIndex: 0,
          id: "search-input",
          kind: "text-field",
          type: "android.widget.EditText",
          label: "Search",
          focused: true,
          rect: { x: 20, y: 180, w: 200, h: 50 },
        },
        {
          index: 3,
          parentIndex: 0,
          ref: "@e3",
          kind: "button",
          type: "android.widget.Button",
          label: "",
          rect: { x: 20, y: 400, w: 28, h: 28 },
        },
        {
          index: 4,
          parentIndex: 10,
          id: "sibling-a",
          kind: "button",
          label: "A",
          rect: { x: 20, y: 500, w: 100, h: 50 },
        },
        {
          index: 5,
          parentIndex: 10,
          id: "sibling-b",
          kind: "button",
          label: "board:turn.pass",
          rect: { x: 90, y: 510, w: 100, h: 50 },
        },
        {
          index: 6,
          parentIndex: 20,
          id: "layout-button",
          kind: "button",
          label: "Layout",
          rect: { x: 20, y: 600, w: 50, h: 50 },
        },
        {
          index: 7,
          parentIndex: 20,
          id: "dice-button",
          kind: "button",
          label: "Dice",
          rect: { x: 80, y: 600, w: 50, h: 50 },
        },
        {
          index: 8,
          parentIndex: 20,
          id: "players-button",
          kind: "button",
          label: "Players",
          rect: { x: 140, y: 600, w: 50, h: 50 },
        },
        {
          index: 9,
          parentIndex: 20,
          id: "rules-button",
          kind: "button",
          label: "Rules",
          rect: { x: 200, y: 600, w: 50, h: 50 },
        },
      ],
    },
  }
  const result = auditLayoutSnapshot({
    snapshot,
    png,
    deviceProfile: "iphone-dynamic-island",
  })
  const kinds = new Set(result.findings.map((f) => f.kind))
  assert.equal(result.ok, false)
  assert.deepEqual(result.viewport, { w: 393, h: 852 })
  assert.ok(kinds.has("cutout-collision"))
  assert.ok(kinds.has("keyboard-covered"))
  assert.ok(kinds.has("ink-offcenter"))
  assert.ok(kinds.has("ax-unnamed"))
  assert.ok(kinds.has("target-too-small"))
  assert.ok(kinds.has("overlap"))
  assert.ok(kinds.has("raw-i18n-key"))
  assert.ok(kinds.has("pentagon-invariant"))
})

test("auditLayoutSnapshot rejects empty snapshots, missing viewport, missing seats, and open menu with zero options", () => {
  assert.throws(() => auditLayoutSnapshot({ snapshot: { nodes: [] } }), /viewport is required/i)

  const empty = auditLayoutSnapshot({
    snapshot: { data: { viewport: { width: 393, height: 852 }, nodes: [] } },
  })
  assert.equal(empty.ok, false)
  assert.ok(empty.findings.some((f) => f.kind === "empty-capture"))

  const openZero = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 393, height: 852 },
        nodes: [
          {
            index: 1,
            parentIndex: 0,
            id: "game-menu-backdrop",
            kind: "other",
            label: "Close menu",
            rect: { x: 0, y: 0, w: 393, h: 852 },
          },
          {
            index: 2,
            parentIndex: 0,
            id: "life-card-seat-1",
            kind: "other",
            label: "Seat 1",
            rect: { x: 0, y: 100, w: 393, h: 280 },
          },
          {
            index: 3,
            parentIndex: 0,
            id: "life-card-seat-2",
            kind: "other",
            label: "Seat 2",
            visibleToUser: false,
            rect: { x: 0, y: 400, w: 393, h: 280 },
          },
        ],
      },
    },
    expectedSeats: 2,
    expectedOrientation: "landscape-left",
  })
  assert.equal(openZero.ok, false)
  assert.ok(openZero.findings.some((f) => f.kind === "pentagon-invariant"))
  assert.ok(openZero.findings.some((f) => f.kind === "seat-count-mismatch"))
  assert.ok(openZero.findings.some((f) => f.kind === "orientation-mismatch"))

  const wrappedOverlap = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 393, height: 852 },
        nodes: [
          {
            index: 10,
            parentIndex: 1,
            id: "layout-button",
            kind: "button",
            label: "Layout",
            rect: { x: 40, y: 200, w: 116, h: 52 },
          },
          {
            index: 11,
            parentIndex: 2,
            id: "dice-button",
            kind: "button",
            label: "Dice",
            rect: { x: 130, y: 200, w: 116, h: 52 },
          },
        ],
      },
    },
  })
  assert.equal(wrappedOverlap.ok, false)
  assert.ok(wrappedOverlap.findings.some((f) => f.kind === "overlap"))

  const stackedMenuActions = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 393, height: 852 },
        nodes: [
          {
            index: 0,
            parentIndex: -1,
            id: "game-menu-backdrop",
            kind: "other",
            label: "Close menu",
            rect: { x: 0, y: 0, w: 393, h: 852 },
          },
          {
            index: 1,
            parentIndex: 0,
            id: "layout-button",
            kind: "button",
            label: "Layout",
            rect: { x: 40, y: 200, w: 116, h: 52 },
          },
          {
            index: 2,
            parentIndex: 0,
            id: "dice-button",
            kind: "button",
            label: "Dice",
            rect: { x: 40, y: 200, w: 116, h: 52 },
          },
          {
            index: 3,
            parentIndex: 0,
            id: "players-button",
            kind: "button",
            label: "Players",
            rect: { x: 40, y: 300, w: 116, h: 52 },
          },
          {
            index: 4,
            parentIndex: 0,
            id: "rules-button",
            kind: "button",
            label: "Rules",
            rect: { x: 40, y: 400, w: 116, h: 52 },
          },
          {
            index: 5,
            parentIndex: 0,
            id: "home-button",
            kind: "button",
            label: "Home",
            rect: { x: 40, y: 500, w: 116, h: 52 },
          },
        ],
      },
    },
    deviceProfile: "iphone-dynamic-island",
  })
  assert.equal(stackedMenuActions.ok, false)
  assert.ok(stackedMenuActions.findings.some((f) => f.kind === "overlap"))
  assert.ok(!stackedMenuActions.findings.some((f) => f.kind === "cutout-collision"))

  const pokemonAndDensity = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 1080, height: 2400 },
        androidSnapshot: { pixelDensity: 3 },
        nodes: [
          {
            index: 1,
            parentIndex: 0,
            id: "pokemon-card-seat-1",
            kind: "other",
            label: "Seat 1",
            rect: { x: 0, y: 120, w: 1080, h: 1000 },
          },
          {
            index: 2,
            parentIndex: 0,
            id: "pokemon-card-seat-2",
            kind: "other",
            label: "Seat 2",
            rect: { x: 0, y: 1200, w: 1080, h: 1000 },
          },
          {
            index: 3,
            parentIndex: 0,
            id: "small-android-btn",
            kind: "button",
            label: "Small",
            rect: { x: 510, y: 40, w: 60, h: 60 },
          },
        ],
      },
    },
    deviceProfile: "pixel-punch-hole",
    expectedSeats: 2,
    seatIdPrefix: "pokemon-card-seat",
  })
  assert.equal(pokemonAndDensity.ok, false)
  assert.ok(!pokemonAndDensity.findings.some((f) => f.kind === "seat-count-mismatch"))
  assert.ok(pokemonAndDensity.findings.some((f) => f.kind === "target-too-small"))
  assert.ok(pokemonAndDensity.findings.some((f) => f.kind === "cutout-collision"))

  const androidInkOkPng = makeSolidPng(
    1080,
    600,
    [18, 18, 22],
    [{ x: 183, y: 270, w: 60, h: 60, color: [250, 250, 250] }],
  )
  const androidInkOk = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 1080, height: 600 },
        androidSnapshot: { pixelDensity: 3 },
        nodes: [
          {
            index: 1,
            parentIndex: 0,
            id: "android-btn-1dp-shift",
            kind: "button",
            label: "Action",
            rect: { x: 120, y: 210, w: 180, h: 180 },
          },
        ],
      },
    },
    png: androidInkOkPng,
  })
  assert.equal(androidInkOk.ok, true)
})

test("auditLayoutSnapshot ignores unlabeled ref-only layout wrappers in overlap check", () => {
  const result = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 393, height: 852 },
        nodes: [
          {
            index: 1,
            parentIndex: 0,
            ref: "@e1",
            kind: "group",
            label: "",
            rect: { x: 10, y: 100, w: 200, h: 80 },
          },
          {
            index: 2,
            parentIndex: 0,
            ref: "@e2",
            kind: "group",
            label: "",
            rect: { x: 150, y: 100, w: 200, h: 80 },
          },
          {
            index: 3,
            parentIndex: 1,
            id: "primary-action",
            kind: "button",
            label: "Start",
            rect: { x: 20, y: 110, w: 120, h: 50 },
          },
        ],
      },
    },
  })
  assert.equal(result.ok, true)
})

test("auditLayoutSnapshot handles real iOS/Android board trees without false positives", () => {
  const iosTree = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 320, height: 693 },
        nodes: [
          {
            index: 0,
            kind: "application",
            label: "Scryve (Dev)",
            rect: { x: 0, y: 0, width: 320, height: 693 },
          },
          {
            index: 1,
            parentIndex: 0,
            id: "pokemon-card-seat-1",
            kind: "other",
            label: "Seat 1, Player 1",
            rect: { x: 0, y: 0, width: 320, height: 344 },
          },
          {
            index: 2,
            parentIndex: 1,
            id: "pokemon-layer-seat-1",
            kind: "other",
            label: "Seat 1, Player 1, 6 Prize cards",
            rect: { x: 0, y: 0, width: 320, height: 344 },
          },
          {
            index: 3,
            parentIndex: 2,
            id: "pokemon-bench-wrapper",
            kind: "other",
            label: "Seat 1, Player 1, add a bench Pokemon",
            rect: { x: 240, y: 68, width: 54, height: 56 },
          },
          {
            index: 4,
            parentIndex: 3,
            kind: "button",
            rect: { x: 240, y: 68, width: 54, height: 56 },
          },
          {
            index: 5,
            parentIndex: 4,
            id: "pokemon-bench-add-seat-1",
            kind: "button",
            rect: { x: 240, y: 68, width: 54, height: 56 },
          },
        ],
      },
    },
    deviceProfile: "iphone-notch",
  })
  assert.equal(iosTree.ok, true, JSON.stringify(iosTree.findings))

  const androidBoard = auditLayoutSnapshot({
    snapshot: {
      data: {
        viewport: { width: 1080, height: 2400 },
        androidSnapshot: { pixelDensity: 2.625 },
        nodes: [
          {
            index: 1,
            parentIndex: 0,
            id: "player-grid",
            kind: "group",
            rect: { x: 0, y: 0, width: 1080, height: 2400 },
          },
          {
            index: 2,
            parentIndex: 1,
            id: "life-card-seat-1",
            kind: "group",
            rect: { x: 0, y: 0, width: 540, height: 1200 },
          },
          {
            index: 3,
            parentIndex: 2,
            id: "life-seat-1--1",
            kind: "button",
            label: "Seat 1, subtract 1 life",
            rect: { x: 0, y: 0, width: 540, height: 600 },
          },
          {
            index: 4,
            parentIndex: 2,
            id: "life-total-target-seat-1",
            kind: "button",
            label: "Seat 1, more life controls",
            rect: { x: 100, y: 450, width: 260, height: 260 },
          },
          {
            index: 5,
            parentIndex: 1,
            id: "game-menu-button",
            kind: "button",
            label: "Game options",
            rect: { x: 449, y: 1109, width: 184, height: 184 },
          },
        ],
      },
    },
    deviceProfile: "pixel-punch-hole",
  })
  assert.equal(androidBoard.ok, true, JSON.stringify(androidBoard.findings))
})

test("buildMatrixPlan uses agent-device landscape-left and carries expected seat counts", () => {
  const plan = buildMatrixPlan({ scheme: "scryve-dev" })
  assert.equal(plan.length, 12)
  assert.ok(plan.every((item) => item.seedUrl.startsWith("scryve-dev://dev/seed/game?")))
  assert.ok(plan.every((item) => item.orientation !== "landscape"))
  assert.equal(
    plan.find((item) => item.id === "mtg-4p-landscape-dark")?.orientation,
    "landscape-left",
  )
  assert.equal(plan.find((item) => item.id === "mtg-6p-crowded-light")?.expectedSeats, 6)
})

test("runMatrix records per-case device errors, continues sweeping, and restores portrait", () => {
  const pngBytes = encodePng(makeSolidPng(200, 400, [20, 20, 24]))
  const calls = []
  const plan = buildMatrixPlan({ scheme: "scryve-dev", appearances: ["dark"] }).slice(0, 2)
  let openCount = 0
  const results = runMatrix(
    { ad: "agent-device", app: "com.sowinghope.count.dev", profile: "none" },
    plan,
    (...args) => {
      calls.push(args)
      if (args[0] === "open") {
        openCount++
        if (openCount === 1) throw new Error("wait timed out")
      }
      if (args[0] === "snapshot") {
        return JSON.stringify({
          data: {
            viewport: { width: 200, height: 400 },
            nodes: Array.from({ length: plan[1].expectedSeats }, (_, i) => ({
              index: i + 1,
              parentIndex: 0,
              id: `${plan[1].seatIdPrefix}-${i + 1}`,
              kind: "other",
              label: `Seat ${i + 1}`,
              rect: { x: 0, y: i * 90, w: 200, h: 80 },
            })),
          },
        })
      }
      if (args[0] === "screenshot") {
        fs.writeFileSync(args[2], pngBytes)
      }
      return ""
    },
  )
  assert.equal(results.length, 2)
  assert.equal(results[0].ok, false)
  assert.equal(results[0].findings[0].kind, "device-error")
  assert.match(results[0].findings[0].detail, /wait timed out/)
  assert.equal(results[1].ok, true)
  assert.deepEqual(calls.at(-1), ["orientation", "portrait"])
})
