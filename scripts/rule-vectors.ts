import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

import { loadRules } from "./search-bench/corpus"
import type { ComprehensiveRules } from "../src/features/rules/comprehensiveRules"
import {
  NEAREST_STATEMENTS,
  ruleStatements,
  statementHash,
} from "../src/features/rules/ruleMeaning"
import { ruleTokens } from "../src/features/rules/ruleTokens"

const DIMENSIONS = 384
const RULE_TOKENS = 192
export const vectorFile = (system: string) =>
  path.join(__dirname, `../assets/rules/${system}.vectors`)

export function encodeWithModel(entry: "query" | "rule", tokens: number[][]) {
  const { status, stdout } = spawnSync(
    "uv",
    ["run", "--quiet", path.join(__dirname, "rule-vectors.py")],
    {
      input: JSON.stringify({ entry, tokens }),
      maxBuffer: 1 << 28,
      stdio: ["pipe", "pipe", "inherit"],
    },
  )
  if (status !== 0) throw new Error("the rule encoder failed; it needs uv")
  const all = new Float32Array(new Uint8Array(stdout).buffer)
  return tokens.map((_, at) => all.subarray(at * DIMENSIONS, (at + 1) * DIMENSIONS))
}

const hashesOf = (rules: ComprehensiveRules) =>
  new Map(Array.from(ruleStatements(rules), ({ text }) => [statementHash(text), text]))

export function shareOfRulesWithVectors(system: "mtg" | "fab", rules: ComprehensiveRules) {
  if (!existsSync(vectorFile(system))) return 0
  const bytes = new Uint8Array(readFileSync(vectorFile(system))).buffer
  const [count] = new Int32Array(bytes, 0, 1)
  const known = new Set(new Int32Array(bytes, 4, count))
  const wanted = [...hashesOf(rules).keys()]
  return wanted.filter((hash) => known.has(hash)).length / wanted.length
}

// why: the same comparison the native module runs, so the evaluation needs no phone.
export function nearestStatements(system: string) {
  const bytes = new Uint8Array(readFileSync(vectorFile(system))).buffer
  const [count] = new Int32Array(bytes, 0, 1)
  const hashes = new Int32Array(bytes, 4, count)
  const rows = new Int8Array(bytes, 4 + count * 4)
  return (search: Float32Array) =>
    Array.from(hashes, (hash, row) => ({
      hash,
      score: search.reduce((sum, value, i) => sum + value * rows[row * DIMENSIONS + i], 0),
    }))
      .sort((a, b) => b.score - a.score)
      .slice(0, NEAREST_STATEMENTS)
      .flatMap(({ hash, score }) => [hash, score])
}

async function main() {
  for (const system of ["mtg", "fab"] as const) {
    const statements = hashesOf((await loadRules(system)).rules)
    const vectors = encodeWithModel(
      "rule",
      [...statements.values()].map((text) => ruleTokens(text, RULE_TOKENS)),
    )
    const rows = Int8Array.from(
      vectors.flatMap((vector) =>
        Array.from(vector, (value) => Math.max(-127, Math.min(127, Math.round(value * 254)))),
      ),
    )
    writeFileSync(
      vectorFile(system),
      Buffer.concat([
        Buffer.from(Int32Array.from([statements.size, ...statements.keys()]).buffer),
        Buffer.from(rows.buffer),
      ]),
    )
    console.log(`${system}: ${statements.size} statements`)
  }
}

if (require.main === module) void main()
