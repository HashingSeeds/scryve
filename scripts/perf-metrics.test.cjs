const assert = require("node:assert/strict")
const test = require("node:test")

const {
  PERF_CATALOG,
  computeMaxClsWindow,
  parseArgs,
  parsePerfLog,
  summarizePerfLog,
} = require("./perf-metrics.cjs")

test("PERF_CATALOG exposes user-facing perf checks and budgets", () => {
  assert.ok(PERF_CATALOG.length >= 6)
  assert.ok(PERF_CATALOG.some((entry) => entry.command.includes("perf:summary")))
  assert.ok(PERF_CATALOG.some((entry) => entry.command.includes("test/perf")))
})

test("summarizePerfLog fails empty logs, collector-ready-only logs, and native logs missing warm start", () => {
  assert.equal(summarizePerfLog("").ok, false)

  const collectorOnly = summarizePerfLog(
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"abc1234","collectors":["native-launch","board-interaction"]}',
  )
  assert.equal(collectorOnly.ok, false)
  assert.equal(collectorOnly.summary.gitSha, "abc1234")
  assert.ok(collectorOnly.missingEvidence.includes("warm-start"))

  const noWarm = summarizePerfLog(
    [
      'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"abc1234","collectors":["native-launch","board-interaction"]}',
      'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
      'info scryve-launch {"coldLaunchTime":0.42,"timeToInteractive":0.31}',
      'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":28}',
    ].join("\n"),
  )
  assert.equal(noWarm.ok, false)
  assert.ok(noWarm.missingEvidence.includes("warm-start"))
})

test("web budgets use only browser INP and browser CLS evidence and report warm start unsupported", () => {
  const diluted = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"abc1234","collectors":["web-cold-start","web-inp"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":160,"interactionId":1}',
    ...Array.from(
      { length: 20 },
      () => 'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":20}',
    ),
  ].join("\n")
  const result = summarizePerfLog(diluted)
  assert.equal(result.ok, false)
  assert.equal(result.summary.warmStart.supported, false)
  assert.equal(result.summary.interactions.p95Ms, 160)
  assert.equal(result.summary.layoutShift.observed, false)
  assert.ok(result.missingEvidence.includes("web-layout-shift"))
  assert.ok(result.violations.some((v) => v.includes("Interaction latency")))

  const trailingFast = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"abc1234","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":120,"interactionId":1,"interactionCount":1}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":20}',
  ].join("\n")
  const trailingResult = summarizePerfLog(trailingFast)
  assert.equal(trailingResult.ok, true)
  assert.equal(trailingResult.summary.interactions.totalSamples, 20)
  assert.equal(trailingResult.summary.interactions.p95Ms, 0)

  const allFast = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"abc1234","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":15}',
  ].join("\n")
  const allFastResult = summarizePerfLog(allFast)
  assert.equal(allFastResult.ok, true)
  assert.equal(allFastResult.summary.interactions.totalSamples, 15)
  assert.equal(allFastResult.summary.interactions.p95Ms, 0)

  const multiSessionPad = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"abc1234","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":40,"interactionId":1}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":50,"interactionId":2}',
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"abc1234","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":18}',
  ].join("\n")
  const multiPadResult = summarizePerfLog(multiSessionPad)
  assert.equal(multiPadResult.ok, true)
  assert.equal(multiPadResult.summary.interactions.totalSamples, 20)
})

test("warm-only native launch does not dilute slow cold-start median", () => {
  const log = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"abc1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":1.2,"timeToInteractive":0.7}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":28}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"abc1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-launch {"warmLaunchTime":0.12,"timeToInteractive":0.18}',
  ].join("\n")
  const result = summarizePerfLog(log)
  assert.equal(result.ok, false)
  assert.equal(result.summary.coldStart.samples, 1)
  assert.equal(result.summary.coldStart.medianMs, 1900)
  assert.equal(result.summary.warmStart.medianMs, 120)
  assert.ok(result.violations.some((v) => v.includes("Cold start")))
})

test("delayed scryve-launch does not split one launch session, while separate collector-ready launches stay isolated", () => {
  const sameLaunch = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-perf {"kind":"layout-shift","id":"life-card-seat-1","dx":0,"dy":20,"cls":0.03,"at":900}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"layout-shift","id":"life-card-seat-1","dx":0,"dy":20,"cls":0.03,"at":1100}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const sameLaunchResult = summarizePerfLog(sameLaunch)
  assert.equal(sameLaunchResult.ok, false)
  assert.equal(sameLaunchResult.summary.layoutShift.maxSessionCls, 0.06)

  const twoLaunches = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"cold-start","coldLaunchMs":420,"warmLaunchMs":180,"interactiveMs":730}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":64,"interactionId":1}',
    'info scryve-perf {"kind":"layout-shift","id":"life-card-seat-1","dx":1,"dy":2,"cls":0.03,"at":1000}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-launch {"coldLaunchTime":0.40,"warmLaunchTime":0.16,"timeToInteractive":0.30}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":44,"interactionId":1}',
    'info scryve-perf {"kind":"layout-shift","id":"life-card-seat-1","dx":1,"dy":2,"cls":0.03,"at":1100}',
  ].join("\n")
  const parsed = parsePerfLog(twoLaunches)
  assert.equal(parsed.coldStarts.length, 2)
  assert.equal(parsed.warmStarts.length, 2)
  const twoResult = summarizePerfLog(twoLaunches)
  assert.equal(twoResult.ok, true)
  assert.equal(twoResult.summary.interactions.totalSamples, 2)
  assert.equal(twoResult.summary.layoutShift.maxSessionCls, 0.03)
})

test("summarizePerfLog rejects logs that mix revisions", () => {
  const mixed = [
    'info scryve-identity {"gitSha":"old1111111","gitBranch":"main","platform":"ios"}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"new2222222","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const result = summarizePerfLog(mixed)
  assert.equal(result.ok, false)
  assert.equal(result.summary.gitSha, "new2222222")
  assert.ok(result.violations.some((v) => v.includes("Mixed revisions")))

  const singleRev = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef1234","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const matched = summarizePerfLog(singleRev, undefined, { revision: "deadbeef" })
  assert.equal(matched.ok, true)
  const mismatched = summarizePerfLog(singleRev, undefined, { revision: "cafebabe9999" })
  assert.equal(mismatched.ok, false)
  assert.equal(mismatched.summary.gitSha, "deadbeef1234")
  assert.ok(mismatched.violations.some((v) => v.includes("does not match log revision")))

  const shortAndFull = [
    'info scryve-identity {"gitSha":"deadbeef1234567890","gitBranch":"main","platform":"ios"}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const collapsed = summarizePerfLog(shortAndFull, undefined, { revision: "deadbeef" })
  assert.equal(collapsed.ok, true)
  assert.deepEqual(collapsed.summary.revisions, ["deadbeef1234567890"])
  assert.equal(collapsed.summary.gitSha, "deadbeef1234567890")

  const noRevLog = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":null,"collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const unverified = summarizePerfLog(noRevLog, undefined, { revision: "deadbeef" })
  assert.equal(unverified.ok, false)
  assert.equal(unverified.summary.gitSha, null)
  assert.ok(unverified.violations.some((v) => v.includes("log contains no revision")))

  const stampedThenUnstamped = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":null,"collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const crossSession = summarizePerfLog(stampedThenUnstamped, undefined, { revision: "deadbeef" })
  assert.equal(crossSession.ok, false)
  assert.ok(crossSession.violations.some((v) => v.includes("without a matching revision")))

  const baselineThenCollector = [
    'info scryve-identity {"gitSha":"deadbeef","gitBranch":"main","platform":"ios"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":null,"collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  const mixedOrigin = summarizePerfLog(baselineThenCollector, undefined, { revision: "deadbeef" })
  assert.equal(mixedOrigin.ok, false)
  assert.ok(mixedOrigin.violations.some((v) => v.includes("without a matching revision")))

  const unstampedWebCls = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"deadbeef","collectors":["web-cold-start","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":650}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":10}',
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":null,"collectors":["web-layout-shift"]}',
  ].join("\n")
  const webClsResult = summarizePerfLog(unstampedWebCls, undefined, { revision: "deadbeef" })
  assert.equal(webClsResult.ok, false)
  assert.ok(webClsResult.violations.some((v) => v.includes("without a matching revision")))

  const unstampedThenStampedIdentity = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":null,"collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
    'info scryve-identity {"gitSha":"deadbeef","gitBranch":"main","platform":"ios"}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
  ].join("\n")
  const identityOrder = summarizePerfLog(unstampedThenStampedIdentity, undefined, {
    revision: "deadbeef",
  })
  assert.equal(identityOrder.ok, false)
  assert.ok(identityOrder.violations.some((v) => v.includes("without a matching revision")))

  const mixedPlatforms = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-launch {"coldLaunchTime":0.42,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"deadbeef","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":10}',
  ].join("\n")
  const mixedPlatformResult = summarizePerfLog(mixedPlatforms)
  assert.equal(mixedPlatformResult.ok, false)
  assert.ok(mixedPlatformResult.violations.some((v) => v.includes("Mixed platforms")))

  const webWithNativeLaunch = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"deadbeef","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-launch {"coldLaunchTime":0.42,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":10}',
  ].join("\n")
  const webNativeResult = summarizePerfLog(webWithNativeLaunch, undefined, { revision: "deadbeef" })
  assert.equal(webNativeResult.ok, false)
  assert.ok(webNativeResult.missingEvidence.includes("cold-start"))
  assert.ok(webNativeResult.violations.some((v) => v.includes("Native scryve-launch")))

  const stampedThenRawLaunch = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
    'info scryve-launch {"coldLaunchTime":0.55,"warmLaunchTime":0.20,"timeToInteractive":0.30}',
  ].join("\n")
  const rawSecond = summarizePerfLog(stampedThenRawLaunch, undefined, { revision: "deadbeef" })
  assert.equal(rawSecond.ok, false)
  assert.ok(rawSecond.violations.some((v) => v.includes("without a matching revision")))

  assert.throws(() => parseArgs(["summary", "--log", "a.log", "--revision"]), /--revision requires/)
  assert.throws(
    () => parseArgs(["summary", "--log", "a.log", "--revision", "  "]),
    /--revision requires/,
  )
  assert.throws(
    () => parseArgs(["summary", "--log", "a.log", "--revision", "--json"]),
    /--revision requires/,
  )
  assert.throws(
    () => parseArgs(["summary", "--log", "a.log", "--revision", "  --json  "]),
    /--revision requires/,
  )
})

test("computeMaxClsWindow uses session windows within each launch", () => {
  assert.equal(
    computeMaxClsWindow([
      { cls: 0.03, at: 1000, session: 0 },
      { cls: 0.03, at: 2000, session: 0 },
    ]),
    0.03,
  )
  assert.equal(
    computeMaxClsWindow([
      { cls: 0.03, at: 1000, session: 0 },
      { cls: 0.03, at: 1400, session: 0 },
    ]),
    0.06,
  )
  assert.ok(
    computeMaxClsWindow([
      { cls: 0.025024, at: 100, session: 0 },
      { cls: 0.025024, at: 200, session: 0 },
    ]) > 0.05,
  )

  const truncatedLaunch = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18,"timeToInteractive":0.31}',
    'info scryve-launch {"coldLaunchTime":0.99',
    'info scryve-launch {"coldLaunchTime":"not-a-duration"}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":32}',
  ].join("\n")
  assert.equal(summarizePerfLog(truncatedLaunch, undefined, { revision: "deadbeef" }).ok, true)
})

test("even-sample launch median, huge web interaction counts, partial native launch records, and identity parsing", async () => {
  const evenCold = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.5,"warmLaunchTime":0.18,"timeToInteractive":0.3}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":20}',
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-launch {"coldLaunchTime":1.8,"warmLaunchTime":0.22,"timeToInteractive":0.6}',
  ].join("\n")
  const evenResult = summarizePerfLog(evenCold)
  assert.equal(evenResult.summary.coldStart.medianMs, 1600)
  assert.equal(evenResult.summary.warmStart.medianMs, 200)
  assert.equal(evenResult.ok, false)

  const hugeCount = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"deadbeef","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":600}',
    'info scryve-perf {"kind":"interaction","name":"web:click","latencyMs":120,"interactionId":1,"interactionCount":1000000000}',
  ].join("\n")
  const hugeResult = summarizePerfLog(hugeCount)
  assert.equal(hugeResult.ok, true)
  assert.equal(hugeResult.summary.interactions.totalSamples, 1000000000)
  assert.equal(hugeResult.summary.interactions.p95Ms, 0)
  assert.equal(hugeResult.summary.interactions.maxMs, 120)

  const missingTti = [
    'info scryve-perf {"kind":"collector-ready","platform":"ios","revision":"deadbeef","collectors":["native-launch","board-interaction"]}',
    'info scryve-perf {"kind":"layout-anchor-ready","id":"life-card-seat-1"}',
    'info scryve-launch {"coldLaunchTime":0.42,"warmLaunchTime":0.18}',
    'info scryve-perf {"kind":"interaction","name":"board.menuToggle","latencyMs":20}',
  ].join("\n")
  const missingTtiResult = summarizePerfLog(missingTti)
  assert.equal(missingTtiResult.ok, false)
  assert.ok(missingTtiResult.missingEvidence.includes("cold-start"))
  assert.equal(missingTtiResult.summary.warmStart.samples, 1)

  const webTtiOnlyNative = [
    'info scryve-perf {"kind":"collector-ready","platform":"web","revision":"deadbeef","collectors":["web-cold-start","web-layout-shift","web-inp"]}',
    'info scryve-perf {"kind":"cold-start","interactiveMs":600}',
    'info scryve-launch {"timeToInteractive":0.31}',
    'info scryve-perf {"kind":"web-interaction-count","interactionCount":10}',
  ].join("\n")
  const webTtiNativeResult = summarizePerfLog(webTtiOnlyNative)
  assert.equal(webTtiNativeResult.ok, false)
  assert.ok(webTtiNativeResult.violations.some((v) => v.includes("Native scryve-launch")))

  const { parseMeasuredIdentity } = await import("../.agents/skills/verify-perf/identity.mjs")
  const idWithCollectorAndTruncated = [
    'info scryve-identity {"gitSha":"deadbeef1234","gitBranch":"feat/perf"}',
    'info scryve-perf {"kind":"collector-ready","revision":"deadbeef1234"}',
    'info scryve-identity {"gitSha":"broken',
  ].join("\n")
  assert.deepEqual(parseMeasuredIdentity(idWithCollectorAndTruncated, "fallback123"), {
    gitSha: "deadbeef1234",
    branch: "feat/perf",
    revisionSource: "device-log",
  })
  assert.deepEqual(parseMeasuredIdentity("no stamps here", "fallback123"), {
    gitSha: null,
    expectedGitSha: "fallback123",
    branch: null,
    revisionSource: "env-fallback",
  })
})
