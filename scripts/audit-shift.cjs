const fs = require("node:fs")

const { extractViewport, flattenSnapshot } = require("./audit-layout.cjs")

const ROOT_ROLES = new Set(["application", "window", "toolbar", "scrollarea"])
const DEFAULT_THRESHOLD_PX = 2

function computeLayoutShiftScore(prev, next, viewport) {
  const dx = next.x - prev.x
  const dy = next.y - prev.y
  const moved = Math.hypot(dx, dy)
  if (moved < 1 || viewport.w <= 0 || viewport.h <= 0) {
    return { dx, dy, cls: 0 }
  }
  const maxDim = Math.max(viewport.w, viewport.h)
  const distanceFraction = Math.min(1, Math.max(Math.abs(dx), Math.abs(dy)) / maxDim)
  const unionWidth = Math.max(prev.x + prev.w, next.x + next.w) - Math.min(prev.x, next.x)
  const unionHeight = Math.max(prev.y + prev.h, next.y + next.h) - Math.min(prev.y, next.y)
  const impactFraction = Math.min(
    1,
    Math.max(0, (unionWidth * unionHeight) / (viewport.w * viewport.h)),
  )
  return { dx, dy, cls: impactFraction * distanceFraction }
}

function nodeKey(node) {
  if (node.id) return `id:${node.id}`
  if (node.label) return `${node.role}:${node.label}`
  return null
}

function indexUniqueNodes(nodes, ignoreRegex) {
  const counts = new Map()
  const eligible = []
  for (const node of nodes) {
    if (ROOT_ROLES.has(node.role)) continue
    if (node.rect.w <= 0 || node.rect.h <= 0) continue
    const key = nodeKey(node)
    if (!key) continue
    if (ignoreRegex && ignoreRegex.test(key)) continue
    counts.set(key, (counts.get(key) ?? 0) + 1)
    eligible.push({ key, node })
  }
  const unique = new Map()
  for (const { key, node } of eligible) {
    if (counts.get(key) === 1) unique.set(key, node)
  }
  return unique
}

function hasShiftedAncestorWithSameDelta(node, nodesByIndex, shiftsByIndex) {
  let cursor = node.parentIndex
  const seen = new Set()
  const own = shiftsByIndex.get(node.index)
  if (!own) return false
  while (cursor !== null && !seen.has(cursor)) {
    seen.add(cursor)
    const ancestorShift = shiftsByIndex.get(cursor)
    if (
      ancestorShift &&
      Math.abs(ancestorShift.dx - own.dx) <= 1.5 &&
      Math.abs(ancestorShift.dy - own.dy) <= 1.5
    ) {
      return true
    }
    cursor = nodesByIndex.get(cursor)?.parentIndex ?? null
  }
  return false
}

function auditLayoutShift({
  beforeSnapshot,
  afterSnapshot,
  viewport = null,
  thresholdPx = DEFAULT_THRESHOLD_PX,
  ignorePattern = null,
}) {
  const resolvedViewport =
    viewport ?? extractViewport(afterSnapshot) ?? extractViewport(beforeSnapshot)
  if (!resolvedViewport || resolvedViewport.w <= 0 || resolvedViewport.h <= 0) {
    throw new Error(
      "Measured viewport is required: pass --viewport WxH or provide snapshots with viewport metadata.",
    )
  }

  const ignoreRegex = ignorePattern ? new RegExp(ignorePattern) : null
  const beforeNodes = flattenSnapshot(beforeSnapshot)
  const afterNodes = flattenSnapshot(afterSnapshot)
  const beforeMap = indexUniqueNodes(beforeNodes, ignoreRegex)
  const afterMap = indexUniqueNodes(afterNodes, ignoreRegex)
  const afterByIndex = new Map(afterNodes.map((n) => [n.index, n]))

  const rawShifts = []
  const shiftsByAfterIndex = new Map()
  let matchedNodes = 0

  for (const [key, beforeNode] of beforeMap.entries()) {
    const afterNode = afterMap.get(key)
    if (!afterNode) continue
    matchedNodes++
    const dx = Number((afterNode.rect.x - beforeNode.rect.x).toFixed(1))
    const dy = Number((afterNode.rect.y - beforeNode.rect.y).toFixed(1))
    const dw = Number((afterNode.rect.w - beforeNode.rect.w).toFixed(1))
    const dh = Number((afterNode.rect.h - beforeNode.rect.h).toFixed(1))
    const distance = Number(Math.hypot(dx, dy).toFixed(1))
    if (Math.max(Math.abs(dx), Math.abs(dy)) < thresholdPx) continue
    const { cls } = computeLayoutShiftScore(beforeNode.rect, afterNode.rect, resolvedViewport)
    const entry = {
      key,
      id: afterNode.id,
      role: afterNode.role,
      label: afterNode.label,
      dx,
      dy,
      dw,
      dh,
      distance,
      cls: Number(cls.toFixed(4)),
      before: beforeNode.rect,
      after: afterNode.rect,
      _afterNode: afterNode,
    }
    rawShifts.push(entry)
    shiftsByAfterIndex.set(afterNode.index, entry)
  }

  const shifts = rawShifts
    .map(({ _afterNode, ...rest }) => ({
      ...rest,
      inherited: hasShiftedAncestorWithSameDelta(_afterNode, afterByIndex, shiftsByAfterIndex),
    }))
    .sort(
      (a, b) =>
        Number(a.inherited) - Number(b.inherited) || b.cls - a.cls || b.distance - a.distance,
    )

  const rootShifts = shifts.filter((s) => !s.inherited)
  const totalCls = Number(
    Math.min(
      1,
      rootShifts.reduce((sum, entry) => sum + entry.cls, 0),
    ).toFixed(4),
  )

  const inconclusive = matchedNodes === 0

  return {
    ok: !inconclusive && rootShifts.length === 0,
    inconclusive,
    thresholdPx,
    viewport: resolvedViewport,
    matchedNodes,
    totalCls,
    rootShiftCount: rootShifts.length,
    shifts,
  }
}

function parseViewport(raw) {
  const parts = String(raw).toLowerCase().split("x").map(Number)
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n) || n <= 0)) {
    throw new Error(`Expected viewport as WxH, got "${raw}"`)
  }
  return { w: parts[0], h: parts[1] }
}

function parseArgs(argv) {
  const opts = {
    beforePath: null,
    afterPath: null,
    viewport: null,
    thresholdPx: DEFAULT_THRESHOLD_PX,
    ignorePattern: null,
    json: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--before") opts.beforePath = argv[++i]
    else if (arg === "--after") opts.afterPath = argv[++i]
    else if (arg === "--viewport") opts.viewport = parseViewport(argv[++i])
    else if (arg === "--threshold") opts.thresholdPx = Number(argv[++i])
    else if (arg === "--ignore") opts.ignorePattern = argv[++i]
    else if (arg === "--json") opts.json = true
    else if (arg === "--help" || arg === "-h") opts.help = true
    else throw new Error(`Unknown option: ${arg}`)
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || !opts.beforePath || !opts.afterPath) {
    console.log(
      "Usage: pnpm qa:shift --before <before-snapshot.json> --after <after-snapshot.json> [--viewport 393x852] [--threshold 2] [--ignore <regex>] [--json]",
    )
    if (!opts.help) process.exitCode = 2
    return
  }

  const beforeSnapshot = JSON.parse(fs.readFileSync(opts.beforePath, "utf8"))
  const afterSnapshot = JSON.parse(fs.readFileSync(opts.afterPath, "utf8"))
  const result = auditLayoutShift({
    beforeSnapshot,
    afterSnapshot,
    viewport: opts.viewport,
    thresholdPx: opts.thresholdPx,
    ignorePattern: opts.ignorePattern,
  })

  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    const verdict = result.inconclusive
      ? "INCONCLUSIVE (0 matched nodes)"
      : result.ok
        ? "PASS"
        : `FAIL (${result.rootShiftCount} shifted)`
    console.log(
      `Layout shift diff (${result.matchedNodes} matched, cls=${result.totalCls}): ${verdict}`,
    )
    for (const shift of result.shifts) {
      const tag = shift.inherited ? "child" : "shift"
      console.log(`  [${tag}] ${shift.key}: dx=${shift.dx}px dy=${shift.dy}px (cls=${shift.cls})`)
    }
  }
  if (!result.ok) process.exitCode = 1
}

if (require.main === module) {
  main()
}

module.exports = {
  auditLayoutShift,
  computeLayoutShiftScore,
  parseArgs,
}
