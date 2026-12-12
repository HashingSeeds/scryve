const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")

const { auditLayoutSnapshot } = require("./audit-layout.cjs")
const { decodePng } = require("./lib/png.cjs")

const MATRIX_SCENARIOS = [
  {
    id: "mtg-2p-portrait",
    seed: "system=mtg&format=standard&players=2&life=20,20&names=Alex,Jordan",
    orientation: "portrait",
    expectedSeats: 2,
  },
  {
    id: "mtg-4p-commander-damage",
    seed: "system=mtg&format=commander&players=4&life=40,34,27,18&cmd=1>2:14,3>1:21,4>2:12&names=AlexanderTheGreat,GraceHopper,KatherineJohnson,DorothyVaughan",
    orientation: "portrait",
    expectedSeats: 4,
  },
  {
    id: "mtg-5p-crowded",
    seed: "system=mtg&format=commander&players=5&life=40,38,29,15,9&cmd=2>1:11,5>3:17",
    orientation: "portrait",
    expectedSeats: 5,
  },
  {
    id: "mtg-6p-crowded",
    seed: "system=mtg&format=commander&players=6&life=40,35,30,25,20,15&cmd=1>4:12,6>2:19",
    orientation: "portrait",
    expectedSeats: 6,
  },
  {
    id: "mtg-4p-landscape",
    seed: "system=mtg&format=commander&players=4&life=40,31,22,19&cmd=2>3:15",
    orientation: "landscape-left",
    expectedSeats: 4,
  },
  {
    id: "pokemon-2p",
    seed: "system=pokemon&players=2",
    orientation: "portrait",
    expectedSeats: 2,
    seatIdPrefix: "pokemon-card-seat",
  },
]

function seedUrlFor(scenario, scheme = "scryve-dev") {
  return `${scheme}://dev/seed/game?${scenario.seed}`
}

function buildMatrixPlan({
  scheme = "scryve-dev",
  appearances = ["dark", "light"],
  scenarios = MATRIX_SCENARIOS,
} = {}) {
  const cases = []
  for (const appearance of appearances) {
    for (const scenario of scenarios) {
      cases.push({
        id: `${scenario.id}-${appearance}`,
        scenarioId: scenario.id,
        appearance,
        orientation: scenario.orientation,
        expectedSeats: scenario.expectedSeats,
        seatIdPrefix: scenario.seatIdPrefix ?? "life-card-seat",
        seedUrl: seedUrlFor(scenario, scheme),
      })
    }
  }
  return cases
}

function parseArgs(argv) {
  const opts = {
    run: false,
    json: false,
    help: false,
    app: process.env.APP ?? "com.sowinghope.count.dev",
    scheme: "scryve-dev",
    profile: "iphone-dynamic-island",
    appearances: ["dark", "light"],
    filter: null,
    ad: process.env.AD ?? "agent-device",
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--run") opts.run = true
    else if (arg === "--json") opts.json = true
    else if (arg === "--help" || arg === "-h") opts.help = true
    else if (arg === "--app") opts.app = argv[++i]
    else if (arg === "--scheme") opts.scheme = argv[++i]
    else if (arg === "--profile") opts.profile = argv[++i]
    else if (arg === "--appearance") opts.appearances = argv[++i].split(",")
    else if (arg === "--filter") opts.filter = argv[++i]
    else if (arg === "--ad") opts.ad = argv[++i]
    else throw new Error(`Unknown option: ${arg}`)
  }
  return opts
}

function runMatrix(opts, plan, execDevice) {
  const [command, ...prefix] = opts.ad.split(" ").filter(Boolean)
  const device =
    execDevice ??
    ((...args) =>
      execFileSync(command, [...prefix, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      }))
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-qa-matrix-"))
  const results = []
  try {
    for (const entry of plan) {
      const pngPath = path.join(tempDir, `${entry.id}.png`)
      try {
        device("settings", "appearance", entry.appearance)
        device("orientation", entry.orientation)
        device("open", opts.app, entry.seedUrl)
        device("wait", `id="${entry.seatIdPrefix}-${entry.expectedSeats}"`, "10000")
        const snapshot = JSON.parse(device("snapshot", "--raw", "--json"))
        device("screenshot", "--out", pngPath)
        const png = decodePng(fs.readFileSync(pngPath))
        const audit = auditLayoutSnapshot({
          snapshot,
          png,
          deviceProfile: opts.profile,
          expectedSeats: entry.expectedSeats,
          seatIdPrefix: entry.seatIdPrefix,
          expectedOrientation: entry.orientation,
        })
        results.push({ ...entry, ...audit })
      } catch (error) {
        results.push({
          ...entry,
          ok: false,
          findings: [
            {
              kind: "device-error",
              id: entry.id,
              detail: String(error instanceof Error ? error.message : error),
            },
          ],
        })
      }
    }
  } finally {
    try {
      device("orientation", "portrait")
    } catch {
      void 0
    }
    fs.rmSync(tempDir, { recursive: true, force: true })
  }
  return results
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(
      "Usage: pnpm qa:matrix [--run] [--ad 'agent-device ...'] [--profile iphone-dynamic-island|iphone-notch|pixel-punch-hole|none] [--appearance dark,light] [--filter <substr>] [--json]",
    )
    return
  }
  const plan = buildMatrixPlan({
    scheme: opts.scheme,
    appearances: opts.appearances,
  }).filter((entry) => !opts.filter || entry.id.includes(opts.filter))

  if (!opts.run) {
    if (opts.json) {
      console.log(JSON.stringify(plan, null, 2))
    } else {
      console.log(
        `Scryve QA matrix (${plan.length} cases; pass --run with an open agent-device session):`,
      )
      for (const entry of plan) {
        console.log(
          `  - ${entry.id} (${entry.orientation}, ${entry.appearance}, ${entry.expectedSeats} seats): ${entry.seedUrl}`,
        )
      }
    }
    return
  }

  if (plan.length === 0) {
    throw new Error("QA matrix plan is empty; check --filter and --appearance.")
  }

  const results = runMatrix(opts, plan)
  const failed = results.filter((r) => !r.ok)
  if (opts.json) {
    console.log(JSON.stringify({ ok: failed.length === 0, results }, null, 2))
  } else {
    for (const r of results) {
      console.log(`${r.ok ? "PASS" : "FAIL"} ${r.id} (${r.findings.length} findings)`)
      for (const f of r.findings) {
        console.log(`  [${f.kind}] ${f.id ?? f.label ?? f.role}: ${f.detail}`)
      }
    }
  }
  if (failed.length > 0) process.exitCode = 1
}

if (require.main === module) {
  main()
}

module.exports = {
  MATRIX_SCENARIOS,
  buildMatrixPlan,
  runMatrix,
  seedUrlFor,
}
