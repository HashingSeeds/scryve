const fs = require("node:fs")

const { decodePng, measureInkOffset } = require("./lib/png.cjs")

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textfield",
  "searchfield",
  "switch",
  "checkbox",
  "tab",
  "menuitem",
  "slider",
])

const GAME_MENU_ACTION_IDS = new Set([
  "layout-button",
  "dice-button",
  "players-button",
  "status-button",
  "home-button",
  "setup-button",
  "decks-button",
  "history-button",
  "rules-button",
  "connect-button",
  "invite-button",
  "end-game-button",
])

const RAW_I18N_KEY_RE =
  /\b(?:account|board|common|decks|events|game|rules|settings|store):[a-z][A-Za-z0-9_.]+\b/
const COMPACT_TARGET_EXEMPT_RE = /frame-probe|pip|dot|close|chip/i
const INK_CHECK_ROLES = new Set(["button", "textfield", "searchfield"])
const ROOT_CONTAINER_ROLES = new Set(["application", "window", "toolbar", "scrollarea"])
const TEXT_ROLES = new Set(["text", "statictext"])
const CUTOUT_CONTAINER_EXEMPT_RE =
  /^(?:game-menu-backdrop|game-board|player-grid|player-grid-frame|player-grid-row-\d+|player-cell-seat-\d+|(?:life|pokemon)-(?:card|layer)-seat-\d+|life-seat-\d+--?\d+)$/
const BOARD_BACKDROP_TAP_RE = /^life-seat-\d+--?\d+$/
const INK_EXEMPT_RE = /^life-(?:seat-\d+--?\d+|total-target-seat-\d+)$/

function cutoutMasksForProfile(profile, viewport) {
  if (!profile || profile === "none") return []
  const { w, h } = viewport
  const landscape = w > h
  if (profile === "iphone-dynamic-island") {
    return landscape
      ? [{ name: "dynamic-island", x: 11, y: (h - 126) / 2, w: 37, h: 126 }]
      : [{ name: "dynamic-island", x: (w - 126) / 2, y: 11, w: 126, h: 37 }]
  }
  if (profile === "iphone-notch") {
    return landscape
      ? [{ name: "notch", x: 0, y: (h - 160) / 2, w: 34, h: 160 }]
      : [{ name: "notch", x: (w - 160) / 2, y: 0, w: 160, h: 34 }]
  }
  if (profile === "pixel-punch-hole") {
    return landscape
      ? [{ name: "camera-hole", x: 10, y: (h - 28) / 2, w: 28, h: 28 }]
      : [{ name: "camera-hole", x: (w - 28) / 2, y: 10, w: 28, h: 28 }]
  }
  throw new Error(`Unknown device cutout profile: ${profile}`)
}

function rectIntersection(a, b) {
  const x = Math.max(a.x, b.x)
  const y = Math.max(a.y, b.y)
  const w = Math.min(a.x + a.w, b.x + b.w) - x
  const h = Math.min(a.y + a.h, b.y + b.h) - y
  return w > 0 && h > 0 ? { x, y, w, h, area: w * h } : null
}

function rectContains(outer, inner, tolerance = 1.5) {
  return (
    outer.x <= inner.x + tolerance &&
    outer.y <= inner.y + tolerance &&
    outer.x + outer.w >= inner.x + inner.w - tolerance &&
    outer.y + outer.h >= inner.h + inner.y - tolerance
  )
}

function rectMatches(a, b, tolerance = 2) {
  return (
    Math.abs(a.x - b.x) <= tolerance &&
    Math.abs(a.y - b.y) <= tolerance &&
    Math.abs(a.w - b.w) <= tolerance &&
    Math.abs(a.h - b.h) <= tolerance
  )
}

function normalizeRole(raw) {
  const value = String(raw.kind ?? raw.role ?? raw.type ?? "other")
    .toLowerCase()
    .replace(/^xcuielementtype/, "")
    .replace(/^android\.widget\./, "")
    .replace(/[^a-z0-9]/g, "")
  if (value === "edittext") return "textfield"
  if (value === "imagebutton") return "button"
  return value || "other"
}

function normalizeRect(raw) {
  if (!raw || typeof raw.x !== "number" || typeof raw.y !== "number") return null
  const w = raw.w ?? raw.width
  const h = raw.h ?? raw.height
  if (typeof w !== "number" || typeof h !== "number") return null
  return { x: raw.x, y: raw.y, w, h }
}

function extractViewport(snapshot) {
  const raw = snapshot?.viewport ?? snapshot?.data?.viewport ?? null
  if (!raw || typeof raw !== "object") return null
  const w = raw.w ?? raw.width
  const h = raw.h ?? raw.height
  if (typeof w === "number" && w > 0 && typeof h === "number" && h > 0) {
    return { w, h }
  }
  return null
}

function extractDensity(snapshot) {
  const raw =
    snapshot?.data?.androidSnapshot?.pixelDensity ??
    snapshot?.androidSnapshot?.pixelDensity ??
    snapshot?.density ??
    snapshot?.data?.density ??
    snapshot?.scaleFactor ??
    snapshot?.data?.scaleFactor ??
    snapshot?.viewport?.density ??
    snapshot?.data?.viewport?.density ??
    1
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 1
}

function extractKeyboardRect(snapshot) {
  const kb = snapshot?.keyboard ?? snapshot?.data?.keyboard ?? null
  if (!kb || kb.visible === false) return null
  const rect = normalizeRect(kb.frame ?? kb.rect ?? kb)
  return rect && rect.w > 0 && rect.h > 0 ? rect : null
}

function normalizeNode(raw, index) {
  const rect = normalizeRect(raw.rect ?? raw.frame ?? raw.bounds ?? null)
  if (!rect) return null
  const id = raw.testID ?? raw.identifier ?? raw.id ?? null
  const ref = raw.ref ?? null
  const label = String(raw.label ?? raw.text ?? raw.title ?? raw.accessibilityLabel ?? "").trim()
  return {
    index: typeof raw.index === "number" ? raw.index : index,
    parentIndex: typeof raw.parentIndex === "number" ? raw.parentIndex : null,
    id: id ? String(id) : null,
    ref: ref ? String(ref) : null,
    role: normalizeRole(raw),
    label,
    focused: Boolean(raw.focused),
    expanded: Boolean(raw.expanded || raw.selected || raw.accessibilityState?.expanded),
    disabled: Boolean(raw.disabled || raw.enabled === false),
    hidden: Boolean(raw.hidden || raw.visibleToUser === false || raw.visible === false),
    checkInk: Boolean(raw.checkInk),
    rect,
  }
}

function flattenSnapshot(snapshot) {
  const rawNodes = Array.isArray(snapshot)
    ? snapshot
    : Array.isArray(snapshot?.nodes)
      ? snapshot.nodes
      : Array.isArray(snapshot?.elements)
        ? snapshot.elements
        : Array.isArray(snapshot?.data?.nodes)
          ? snapshot.data.nodes
          : []
  const out = []
  let seq = 0
  const walk = (item, parentIdx) => {
    const idx = typeof item?.index === "number" ? item.index : seq++
    const normalized = normalizeNode(
      parentIdx !== null && item?.parentIndex === undefined
        ? { ...item, index: idx, parentIndex: parentIdx }
        : item,
      idx,
    )
    if (normalized && !normalized.hidden) out.push(normalized)
    if (Array.isArray(item?.children)) {
      for (const child of item.children) walk(child, idx)
    }
  }
  for (const item of rawNodes) walk(item, null)
  return out
}

function isAncestor(nodesByIndex, a, b) {
  let cursor = b.parentIndex
  const seen = new Set()
  while (cursor !== null && !seen.has(cursor)) {
    if (cursor === a.index) return true
    seen.add(cursor)
    cursor = nodesByIndex.get(cursor)?.parentIndex ?? null
  }
  return false
}

function auditLayoutSnapshot({
  snapshot,
  png = null,
  viewport,
  scale,
  density,
  deviceProfile = "none",
  keyboardRect = null,
  minTarget = 44,
  maxInkOffsetPt = 2,
  expectedPentagonCount = 5,
  expectMenuOpen = false,
  expectedSeats = null,
  seatIdPrefix = null,
  expectedOrientation = null,
}) {
  const resolvedViewport = viewport ?? extractViewport(snapshot)
  if (!resolvedViewport || resolvedViewport.w <= 0 || resolvedViewport.h <= 0) {
    throw new Error(
      "Measured viewport is required: pass --viewport WxH or provide a snapshot with data.viewport.",
    )
  }
  const nodes = flattenSnapshot(snapshot)
  const resolvedDensity =
    typeof density === "number" && Number.isFinite(density) && density > 0
      ? density
      : extractDensity(snapshot)
  const resolvedKeyboard = keyboardRect ?? extractKeyboardRect(snapshot)
  const resolvedScale =
    scale ?? (png && resolvedViewport.w > 0 ? png.width / resolvedViewport.w : 1)
  const findings = []
  const add = (kind, node, detail) =>
    findings.push({
      kind,
      id: node?.id ?? node?.ref ?? null,
      role: node?.role ?? null,
      label: node?.label ?? "",
      rect: node?.rect ?? null,
      detail,
    })

  if (nodes.length === 0) {
    add("empty-capture", null, "Snapshot contained zero visible nodes")
    return {
      ok: false,
      checkedNodes: 0,
      viewport: resolvedViewport,
      deviceProfile,
      findings,
    }
  }

  const logicalViewport = {
    w: resolvedViewport.w / resolvedDensity,
    h: resolvedViewport.h / resolvedDensity,
  }
  const cutouts = cutoutMasksForProfile(deviceProfile, logicalViewport).map((mask) => ({
    ...mask,
    x: mask.x * resolvedDensity,
    y: mask.y * resolvedDensity,
    w: mask.w * resolvedDensity,
    h: mask.h * resolvedDensity,
  }))
  const seatPattern = seatIdPrefix
    ? new RegExp(`^${seatIdPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d+$`)
    : /^(?:life|pokemon)-card-seat-\d+$/
  const pentagonOptions = []
  const seatIds = new Set()
  let menuButton = null
  let menuBackdrop = null

  if (expectedOrientation) {
    const wantsLandscape = expectedOrientation.startsWith("landscape")
    const isLandscape = resolvedViewport.w > resolvedViewport.h
    if (wantsLandscape !== isLandscape) {
      add(
        "orientation-mismatch",
        null,
        `Expected ${expectedOrientation} viewport, got ${resolvedViewport.w}x${resolvedViewport.h}pt`,
      )
    }
  }

  const nodesByIndex = new Map(nodes.map((node) => [node.index, node]))
  const childrenByIndex = new Map()
  for (const node of nodes) {
    if (node.parentIndex === null) continue
    const list = childrenByIndex.get(node.parentIndex) ?? []
    list.push(node)
    childrenByIndex.set(node.parentIndex, list)
  }

  const isDuplicateInteractiveWrapper = (node) => {
    if (!INTERACTIVE_ROLES.has(node.role)) return false
    const children = childrenByIndex.get(node.index) ?? []
    return children.some(
      (child) =>
        INTERACTIVE_ROLES.has(child.role) &&
        child.role === node.role &&
        rectMatches(node.rect, child.rect),
    )
  }

  const hasDescendantLabel = (node) => {
    const stack = [...(childrenByIndex.get(node.index) ?? [])]
    const seen = new Set()
    while (stack.length > 0) {
      const child = stack.pop()
      if (seen.has(child.index)) continue
      seen.add(child.index)
      if (child.label) return true
      for (const grand of childrenByIndex.get(child.index) ?? []) stack.push(grand)
    }
    return false
  }

  const resolveAccessibleLabel = (node) => {
    if (node.label) return node.label
    if (hasDescendantLabel(node)) return "descendant"
    let cursor = node.parentIndex
    const seen = new Set()
    while (cursor !== null && !seen.has(cursor)) {
      seen.add(cursor)
      const ancestor = nodesByIndex.get(cursor)
      if (!ancestor) break
      if (ancestor.label) {
        if (ROOT_CONTAINER_ROLES.has(ancestor.role) || ancestor.index === 0) return ""
        if (
          ancestor.id &&
          seatPattern.test(ancestor.id) &&
          !rectMatches(ancestor.rect, node.rect)
        ) {
          return ""
        }
        return ancestor.label
      }
      cursor = ancestor.parentIndex
    }
    return ""
  }

  for (const node of nodes) {
    const { rect } = node
    const interactive = INTERACTIVE_ROLES.has(node.role)
    const duplicateWrapper = isDuplicateInteractiveWrapper(node)
    const effectiveLabel = interactive ? resolveAccessibleLabel(node) : node.label
    const logicalW = rect.w / resolvedDensity
    const logicalH = rect.h / resolvedDensity
    const hasChildren = (childrenByIndex.get(node.index)?.length ?? 0) > 0

    if (node.id === "game-menu-button") {
      menuButton = node
    }
    if (node.id === "game-menu-backdrop") {
      menuBackdrop = node
    }
    if (node.id && GAME_MENU_ACTION_IDS.has(node.id)) {
      pentagonOptions.push(node)
    }
    if (node.id && seatPattern.test(node.id)) {
      seatIds.add(node.id)
    }

    if (duplicateWrapper) continue

    if ((interactive || node.label) && (rect.w < 2 || rect.h < 2)) {
      add("squeezed", node, `Box collapsed to ${Math.round(logicalW)}x${Math.round(logicalH)}pt`)
      continue
    }

    if (
      (interactive || node.label) &&
      (rect.x < -1 ||
        rect.y < -1 ||
        rect.x + rect.w > resolvedViewport.w + 1 ||
        rect.y + rect.h > resolvedViewport.h + 1)
    ) {
      add(
        "clipped",
        node,
        `Extends past ${Math.round(logicalViewport.w)}x${Math.round(logicalViewport.h)}pt viewport`,
      )
    }

    if (interactive && !effectiveLabel) {
      add("ax-unnamed", node, `Interactive ${node.role} has no accessible label`)
    }

    if (
      interactive &&
      !node.disabled &&
      !(node.id && COMPACT_TARGET_EXEMPT_RE.test(node.id)) &&
      (logicalW < minTarget - 0.5 || logicalH < minTarget - 0.5)
    ) {
      add(
        "target-too-small",
        node,
        `Touch target is ${Math.round(logicalW)}x${Math.round(logicalH)}pt (minimum ${minTarget}pt)`,
      )
    }

    if (node.label && RAW_I18N_KEY_RE.test(node.label)) {
      add("raw-i18n-key", node, `Untranslated i18n key rendered: "${node.label}"`)
    }

    if (node.label && node.label.includes("\uFFFD")) {
      add("tofu-glyph", node, `Replacement glyph rendered in "${node.label}"`)
    }

    const isFullBleedContainer =
      ROOT_CONTAINER_ROLES.has(node.role) ||
      Boolean(node.id && CUTOUT_CONTAINER_EXEMPT_RE.test(node.id)) ||
      (hasChildren &&
        !interactive &&
        (logicalW >= logicalViewport.w * 0.85 || logicalH >= logicalViewport.h * 0.4))
    if (
      (interactive || TEXT_ROLES.has(node.role) || (node.label && !hasChildren)) &&
      !isFullBleedContainer
    ) {
      for (const mask of cutouts) {
        const hit = rectIntersection(rect, mask)
        const hitW = hit ? hit.w / resolvedDensity : 0
        const hitH = hit ? hit.h / resolvedDensity : 0
        if (hit && hitW >= 2 && hitH >= 2) {
          add(
            "cutout-collision",
            node,
            `Intersects ${mask.name} by ${Math.round(hitW)}x${Math.round(hitH)}pt`,
          )
        }
      }
    }

    if (
      resolvedKeyboard &&
      (node.focused || node.role === "textfield" || node.role === "searchfield")
    ) {
      const hit = rectIntersection(rect, resolvedKeyboard)
      const hitH = hit ? hit.h / resolvedDensity : 0
      if (hit && hitH >= 2) {
        add("keyboard-covered", node, `Covered by software keyboard by ${Math.round(hitH)}pt`)
      }
    }

    const inkEligible =
      node.checkInk ||
      (effectiveLabel &&
        INK_CHECK_ROLES.has(node.role) &&
        !(node.id && INK_EXEMPT_RE.test(node.id)) &&
        logicalW <= 220 &&
        logicalH <= 140)
    if (png && inkEligible && rect.w >= 16 && rect.h >= 16) {
      const ink = measureInkOffset(png, rect, { scale: resolvedScale })
      if (ink) {
        const offsetXPt = Number((ink.offsetX / resolvedDensity).toFixed(2))
        const offsetYPt = Number((ink.offsetY / resolvedDensity).toFixed(2))
        if (Math.abs(offsetYPt) > maxInkOffsetPt || Math.abs(offsetXPt) > maxInkOffsetPt) {
          add(
            "ink-offcenter",
            node,
            `Rendered ink offset dx=${offsetXPt}pt dy=${offsetYPt}pt exceeds ${maxInkOffsetPt}pt`,
          )
        }
      }
    }
  }

  const checkable = nodes.filter(
    (node) =>
      !isDuplicateInteractiveWrapper(node) &&
      !(node.id && BOARD_BACKDROP_TAP_RE.test(node.id)) &&
      (INTERACTIVE_ROLES.has(node.role) ||
        Boolean(node.id && GAME_MENU_ACTION_IDS.has(node.id)) ||
        Boolean(node.id && seatPattern.test(node.id))) &&
      node.rect.w >= 4 &&
      node.rect.h >= 4,
  )
  for (let i = 0; i < checkable.length; i++) {
    for (let j = i + 1; j < checkable.length; j++) {
      const a = checkable[i]
      const b = checkable[j]
      if (
        (a.id === "game-menu-button" && b.id && seatPattern.test(b.id)) ||
        (b.id === "game-menu-button" && a.id && seatPattern.test(a.id))
      ) {
        continue
      }
      const bothInteractive = INTERACTIVE_ROLES.has(a.role) && INTERACTIVE_ROLES.has(b.role)
      if (
        !bothInteractive &&
        a.parentIndex !== null &&
        b.parentIndex !== null &&
        a.parentIndex !== b.parentIndex
      ) {
        continue
      }
      const bothMenuActions =
        Boolean(a.id && GAME_MENU_ACTION_IDS.has(a.id)) &&
        Boolean(b.id && GAME_MENU_ACTION_IDS.has(b.id))
      if (isAncestor(nodesByIndex, a, b) || isAncestor(nodesByIndex, b, a)) continue
      if (!bothMenuActions && (rectContains(a.rect, b.rect) || rectContains(b.rect, a.rect))) {
        continue
      }
      const hit = rectIntersection(a.rect, b.rect)
      const hitW = hit ? hit.w / resolvedDensity : 0
      const hitH = hit ? hit.h / resolvedDensity : 0
      if (hit && hitW >= 3 && hitH >= 3) {
        add(
          "overlap",
          a,
          `Overlaps ${b.id ?? b.ref ?? b.label ?? b.role} by ${Math.round(hitW)}x${Math.round(hitH)}pt`,
        )
      }
    }
  }

  const menuIsOpen =
    expectMenuOpen ||
    Boolean(menuButton?.expanded) ||
    Boolean(menuBackdrop) ||
    pentagonOptions.length > 0
  if (menuIsOpen && pentagonOptions.length !== expectedPentagonCount) {
    add(
      "pentagon-invariant",
      pentagonOptions[0] ?? menuButton ?? menuBackdrop,
      `Expected ${expectedPentagonCount} pentagon menu options, found ${pentagonOptions.length}`,
    )
  }

  if (expectedSeats !== null && seatIds.size !== expectedSeats) {
    add(
      "seat-count-mismatch",
      null,
      `Expected ${expectedSeats} board seats (life-card-seat-*), found ${seatIds.size}`,
    )
  }

  return {
    ok: findings.length === 0,
    checkedNodes: nodes.length,
    viewport: resolvedViewport,
    deviceProfile,
    findings,
  }
}

function parseRectArg(value) {
  const parts = value.split(",").map(Number)
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new Error(`Expected rect as x,y,w,h, got "${value}"`)
  }
  return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] }
}

function parseViewportArg(value) {
  const parts = value.split("x").map(Number)
  if (parts.length !== 2 || parts.some((n) => !Number.isFinite(n) || n <= 0)) {
    throw new Error(`Expected viewport as WxH, got "${value}"`)
  }
  return { w: parts[0], h: parts[1] }
}

function parseArgs(argv) {
  const opts = {
    snapshotPath: null,
    pngPath: null,
    viewport: null,
    scale: null,
    deviceProfile: "none",
    keyboardRect: null,
    expectMenuOpen: false,
    expectedSeats: null,
    json: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === "--snapshot") opts.snapshotPath = argv[++i]
    else if (arg === "--png") opts.pngPath = argv[++i]
    else if (arg === "--viewport") opts.viewport = parseViewportArg(argv[++i])
    else if (arg === "--scale") opts.scale = Number(argv[++i])
    else if (arg === "--profile") opts.deviceProfile = argv[++i]
    else if (arg === "--keyboard") opts.keyboardRect = parseRectArg(argv[++i])
    else if (arg === "--menu-open") opts.expectMenuOpen = true
    else if (arg === "--seats") opts.expectedSeats = Number(argv[++i])
    else if (arg === "--json") opts.json = true
    else if (arg === "--help" || arg === "-h") opts.help = true
    else throw new Error(`Unknown option: ${arg}`)
  }
  return opts
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help || !opts.snapshotPath) {
    console.log(
      "Usage: pnpm qa:audit --snapshot <raw-snapshot.json> [--png <screen.png>] [--viewport 393x852] [--profile iphone-dynamic-island|iphone-notch|pixel-punch-hole|none] [--keyboard x,y,w,h] [--menu-open] [--seats N] [--json]",
    )
    if (!opts.help) process.exitCode = 2
    return
  }
  const snapshot = JSON.parse(fs.readFileSync(opts.snapshotPath, "utf8"))
  const png = opts.pngPath ? decodePng(fs.readFileSync(opts.pngPath)) : null
  const result = auditLayoutSnapshot({
    snapshot,
    png,
    viewport: opts.viewport ?? undefined,
    scale: opts.scale ?? undefined,
    deviceProfile: opts.deviceProfile,
    keyboardRect: opts.keyboardRect,
    expectMenuOpen: opts.expectMenuOpen,
    expectedSeats: opts.expectedSeats,
  })
  if (opts.json) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log(
      `Layout audit (${result.checkedNodes} nodes, profile=${result.deviceProfile}): ${result.ok ? "PASS" : `FAIL (${result.findings.length} findings)`}`,
    )
    for (const finding of result.findings) {
      console.log(
        `  [${finding.kind}] ${finding.id ?? finding.label ?? finding.role}: ${finding.detail}`,
      )
    }
  }
  if (!result.ok) process.exitCode = 1
}

if (require.main === module) {
  main()
}

module.exports = {
  GAME_MENU_ACTION_IDS,
  auditLayoutSnapshot,
  cutoutMasksForProfile,
  extractKeyboardRect,
  extractViewport,
  flattenSnapshot,
}
