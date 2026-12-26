export const TOP = 3
const RESAMPLES = 4000

export function mean(values: readonly number[]) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
}

export function percentile(values: readonly number[], p: number) {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0
}

export function rankScores(zeroBasedRanks: readonly number[]) {
  const within = (depth: number) =>
    zeroBasedRanks.map((rank) => (rank >= 0 && rank < depth ? 1 : 0))
  return {
    first: within(1),
    top3: within(TOP),
    mrr10: zeroBasedRanks.map((rank) => (rank >= 0 && rank < 10 ? 1 / (rank + 1) : 0)),
    recall50: within(50),
  }
}

// why: a fixed seed gives the same interval for the same scores, so a rerun never flips a verdict.
function seededRandom(seed: number) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

// why: two wordings of one need win or lose together, so cases sharing a cluster are resampled together; counted apart they would make luck look like proof.
export function pairedChange(
  before: readonly number[],
  after: readonly number[],
  clusters: readonly string[] = before.map((_, at) => String(at)),
) {
  const groups = new Map<string, { sum: number; size: number }>()
  before.forEach((score, at) => {
    const group = groups.get(clusters[at]) ?? { sum: 0, size: 0 }
    groups.set(clusters[at], { sum: group.sum + after[at] - score, size: group.size + 1 })
  })
  const drawn = [...groups.values()]
  const random = seededRandom(1)
  const changes = Array.from({ length: RESAMPLES }, () => {
    let sum = 0
    let size = 0
    for (let pick = 0; pick < drawn.length; pick++) {
      const group = drawn[Math.floor(random() * drawn.length)]
      sum += group.sum
      size += group.size
    }
    return size ? sum / size : 0
  })
  const change = mean(after) - mean(before)
  const low = percentile(changes, 0.025)
  const high = percentile(changes, 0.975)
  return { change, low, high, verdict: low > 0 ? "better" : high < 0 ? "worse" : "unclear" }
}
