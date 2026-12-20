import fs from "node:fs"
import path from "node:path"

type WorkflowSpec = {
  readonly file: string
  readonly concurrencyGroup: string
  readonly expectedPaths: readonly string[]
}

const SYNC_PRICE_WORKFLOWS: readonly WorkflowSpec[] = [
  {
    file: ".github/workflows/sync-pokemon-prices.yml",
    concurrencyGroup: "sync-pokemon-prices-production",
    expectedPaths: [
      "workers/ygo-image-mirror/sync/pokemonPrintingsAndPrices.ts",
      "workers/ygo-image-mirror/sync/referenceFaceSignature.ts",
      "src/features/decks/faceSignature.ts",
    ],
  },
  {
    file: ".github/workflows/sync-pokemon-ja-prices.yml",
    concurrencyGroup: "sync-pokemon-ja-prices-production",
    expectedPaths: ["workers/ygo-image-mirror/sync/pokemonJaPrintingsAndPrices.ts"],
  },
  {
    file: ".github/workflows/sync-onepiece-prices.yml",
    concurrencyGroup: "sync-onepiece-prices-production",
    expectedPaths: ["workers/ygo-image-mirror/sync/onePiecePrintingsAndPrices.ts"],
  },
  {
    file: ".github/workflows/sync-gundam-prices.yml",
    concurrencyGroup: "sync-gundam-prices-production",
    expectedPaths: ["workers/ygo-image-mirror/sync/gundamPrintingsAndPrices.ts"],
  },
  {
    file: ".github/workflows/sync-ygo-prices.yml",
    concurrencyGroup: "sync-ygo-prices-production",
    expectedPaths: ["workers/ygo-image-mirror/sync/ygoPrintingsAndPrices.ts"],
  },
  {
    file: ".github/workflows/sync-mtg-prices.yml",
    concurrencyGroup: "sync-mtg-prices-production",
    expectedPaths: ["workers/ygo-image-mirror/sync/mtgPrintingsAndPrices.ts"],
  },
]

const FORBIDDEN_SHARED_OR_MIRROR_PATHS = [
  "workers/ygo-image-mirror/src/",
  "workers/ygo-image-mirror/sync/tcgcsv.ts",
  "workers/ygo-image-mirror/sync/index.ts",
  "workers/ygo-image-mirror/sync/referenceArtHash.ts",
  "convex/lib/cardPricing.ts",
  "convex/lib/scryfall.ts",
  ".github/workflows/",
  "package.json",
  "pnpm-lock.yaml",
] as const

function readWorkflow(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8").replace(/\r\n/g, "\n")
}

function stripCommentLines(section: string): string {
  return section
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n")
}

function extractTopLevelSection(source: string, key: string): string {
  const lines = source.split("\n")
  const start = lines.findIndex((line) => line.startsWith(`${key}:`))
  if (start === -1) return ""
  const result = [lines[start]]
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim().startsWith("#")) continue
    if (line.length > 0 && !line.startsWith(" ")) {
      break
    }
    result.push(line)
  }
  return stripCommentLines(result.join("\n")).trimEnd()
}

function extractChildKeys(section: string, expectedIndent: number): string[] {
  const keys: string[] = []
  for (const line of section.split("\n").slice(1)) {
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue
    const indent = line.search(/\S/)
    if (indent === expectedIndent) {
      const match = /^([^:\s]+):/.exec(trimmed)
      if (match) keys.push(match[1])
    }
  }
  return keys
}

function extractIndentedList(section: string, key: string): string[] {
  const lines = section.split("\n")
  const headerIndex = lines.findIndex((line) => line.trim() === `${key}:`)
  if (headerIndex === -1) return []
  const headerIndent = lines[headerIndex].search(/\S/)
  const items: string[] = []
  for (let i = headerIndex + 1; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()
    if (trimmed.length === 0 || trimmed.startsWith("#")) continue
    const indent = line.search(/\S/)
    if (indent <= headerIndent) break
    if (trimmed.startsWith("- ")) {
      items.push(trimmed.slice(2).replace(/^["']|["']$/g, ""))
    }
  }
  return items
}

describe("Sync workflow automatic push triggers", () => {
  it("triggers each price-sync workflow only on main pushes to its own builder inputs", () => {
    const seenPaths = new Map<string, string>()

    for (const spec of SYNC_PRICE_WORKFLOWS) {
      const source = readWorkflow(spec.file)
      const onSection = extractTopLevelSection(source, "on")

      expect(extractChildKeys(onSection, 2)).toEqual(["push", "schedule", "workflow_dispatch"])
      expect(onSection).toMatch(/^\s+dry_run:$/m)

      const branches = extractIndentedList(onSection, "branches")
      expect(branches).toEqual(["main"])

      const paths = extractIndentedList(onSection, "paths")
      expect(paths).toEqual(spec.expectedPaths)

      for (const triggerPath of paths) {
        expect(fs.existsSync(path.join(process.cwd(), triggerPath))).toBe(true)
        expect(seenPaths.has(triggerPath)).toBe(false)
        seenPaths.set(triggerPath, spec.file)

        for (const forbidden of FORBIDDEN_SHARED_OR_MIRROR_PATHS) {
          expect(triggerPath.startsWith(forbidden)).toBe(false)
        }
      }
    }
  })

  it("preserves concurrency serialization, least-privilege permissions, and protected environment", () => {
    for (const spec of SYNC_PRICE_WORKFLOWS) {
      const source = readWorkflow(spec.file)
      const concurrency = extractTopLevelSection(source, "concurrency")
      const permissions = extractTopLevelSection(source, "permissions")
      const jobs = extractTopLevelSection(source, "jobs")

      expect(concurrency).toBe(
        `concurrency:\n  group: ${spec.concurrencyGroup}\n  cancel-in-progress: false`,
      )
      expect(permissions).toBe("permissions:\n  contents: read")
      expect(jobs).toMatch(/^    environment: ygo-image-mirror-production$/m)
      expect(jobs).toMatch(/^          persist-credentials: false$/m)
    }
  })

  it("keeps mirror Worker deployment manual so sync workflows never race undeployed routes", () => {
    const deploy = readWorkflow(".github/workflows/deploy-ygo-image-mirror.yml")
    const onSection = extractTopLevelSection(deploy, "on")

    expect(extractChildKeys(onSection, 2)).toEqual(["workflow_dispatch"])
  })
})
