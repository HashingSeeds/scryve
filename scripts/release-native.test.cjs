const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { test } = require("node:test")

const {
  buildBrief,
  bumpPatch,
  formatBrief,
  isNativePath,
  nativeArea,
  parseCommitLog,
  parseLsRemoteTag,
  parsePlayerChange,
  parseTagArgs,
  planOffMainVersion,
  planTag,
  planVersion,
  remoteTagCommit,
  tagCommit,
} = require("./release-native.cjs")

test("the commit that built a version reuses it for the other platform", () => {
  assert.deepEqual(planVersion({ version: "1.2.3", taggedCommit: "abc", head: "abc" }), {
    action: "reuse",
    version: "1.2.3",
  })
})

test("an untagged version is reused without bumping or tagging so multiple candidates share it", () => {
  assert.deepEqual(planVersion({ version: "2.0.0", taggedCommit: null, head: "abc" }), {
    action: "reuse",
    version: "2.0.0",
  })
})

test("a newer commit bumps the patch past the released version", () => {
  assert.deepEqual(planVersion({ version: "1.2.9", taggedCommit: "old", head: "new" }), {
    action: "bump",
    version: "1.2.10",
  })
})

test("only plain major.minor.patch versions bump", () => {
  assert.throws(() => bumpPatch("1.2.3-beta.1"), /major\.minor\.patch/)
})

test("an off-main build moves past a tagged version, which may already be live", () => {
  assert.equal(planOffMainVersion({ version: "0.2.0", tagged: true }), "0.2.1")
  assert.equal(planOffMainVersion({ version: "0.3.0", tagged: false }), "0.3.0")
})

test("planTag tags an untagged version, accepts a matching commit, and rejects a conflicting tag", () => {
  assert.deepEqual(planTag({ version: "0.2.5", taggedCommit: null, commit: "111122223333" }), {
    action: "tag",
    tag: "v0.2.5",
    version: "0.2.5",
  })
  assert.deepEqual(
    planTag({ version: "0.2.5", taggedCommit: "111122223333", commit: "111122223333" }),
    {
      action: "exists",
      tag: "v0.2.5",
      version: "0.2.5",
    },
  )
  assert.throws(
    () => planTag({ version: "0.2.5", taggedCommit: "aaaabbbbcccc", commit: "111122223333" }),
    /v0\.2\.5 already tags aaaabbbb/,
  )
})

test("parseTagArgs defaults preview to HEAD and requires an explicit commit with --yes", () => {
  assert.deepEqual(parseTagArgs([]), { ref: "HEAD", yes: false })
  assert.deepEqual(parseTagArgs(["abc1234"]), { ref: "abc1234", yes: false })
  assert.deepEqual(parseTagArgs(["abc1234", "--yes"]), { ref: "abc1234", yes: true })
  assert.throws(() => parseTagArgs(["--yes"]), /Pass the exact commit that was built/)
  assert.throws(() => parseTagArgs(["a", "b"]), /Usage:/)
})

test("tagCommit dereferences lightweight and annotated tags and feeds planTag checks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-tag-test-"))
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim()
  try {
    git("init", "-q")
    fs.writeFileSync(path.join(dir, "a.txt"), "one\n")
    git("add", "a.txt")
    git("commit", "-q", "-m", "first")
    const first = git("rev-parse", "HEAD")
    git("tag", "v0.1.0", first)
    git("tag", "-a", "v0.1.1", "-m", "v0.1.1", first)

    fs.writeFileSync(path.join(dir, "a.txt"), "two\n")
    git("add", "a.txt")
    git("commit", "-q", "-m", "second")
    const second = git("rev-parse", "HEAD")

    assert.equal(tagCommit("v0.1.0", dir), first)
    assert.equal(tagCommit("v0.1.1", dir), first)
    assert.equal(tagCommit("v9.9.9", dir), null)
    assert.deepEqual(
      planTag({ version: "0.1.1", taggedCommit: tagCommit("v0.1.1", dir), commit: first }),
      { action: "exists", tag: "v0.1.1", version: "0.1.1" },
    )
    assert.throws(
      () => planTag({ version: "0.1.1", taggedCommit: tagCommit("v0.1.1", dir), commit: second }),
      new RegExp(`v0\\.1\\.1 already tags ${first.slice(0, 8)}`),
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("remoteTagCommit reads origin as authoritative and ignores unpushed local-only tags", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scryve-remote-tag-test-"))
  const bare = path.join(dir, "origin.git")
  const work = path.join(dir, "work")
  const git = (cwd, ...args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim()
  try {
    fs.mkdirSync(bare)
    fs.mkdirSync(work)
    git(bare, "init", "--bare", "-q")
    git(work, "init", "-q")
    git(work, "remote", "add", "origin", bare)
    fs.writeFileSync(path.join(work, "a.txt"), "one\n")
    git(work, "add", "a.txt")
    git(work, "commit", "-q", "-m", "first")
    const first = git(work, "rev-parse", "HEAD")

    git(work, "tag", "v0.1.0", first)
    git(work, "tag", "-a", "v0.1.1", "-m", "v0.1.1", first)
    git(work, "tag", "-a", "v0.1.2", "-m", "v0.1.2", first)
    git(work, "push", "-q", "origin", "refs/tags/v0.1.0", "refs/tags/v0.1.1")

    assert.equal(remoteTagCommit("v0.1.0", { cwd: work }), first)
    assert.equal(remoteTagCommit("v0.1.1", { cwd: work }), first)
    assert.equal(remoteTagCommit("v0.1.2", { cwd: work }), null)
    assert.equal(
      parseLsRemoteTag(
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\trefs/tags/v1.0.0\nbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\trefs/tags/v1.0.0^{}\n",
        "v1.0.0",
      ),
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test("isNativePath and nativeArea match fingerprint-affecting paths", () => {
  assert.equal(nativeArea("package.json"), "deps")
  assert.equal(nativeArea("pnpm-lock.yaml"), "deps")
  assert.equal(nativeArea("app.json"), "config")
  assert.equal(nativeArea("app.config.ts"), "config")
  assert.equal(nativeArea("eas.json"), "config")
  assert.equal(nativeArea("fingerprint.config.js"), "config")
  assert.equal(nativeArea(".fingerprintignore"), "config")
  assert.equal(nativeArea("src/i18n/en/permissions.ts"), "config")
  assert.equal(nativeArea("src/i18n/ja/permissions.ts"), "config")
  assert.equal(nativeArea("src/features/appIcon/appIconVariants.ts"), "config")
  assert.equal(nativeArea("patches/react-native.patch"), "patches")
  assert.equal(nativeArea("assets/images/icon.png"), "assets")
  assert.equal(nativeArea("modules/local-scanner/ios/Scanner.swift"), "modules")
  assert.equal(isNativePath("app.config.ts"), true)
  assert.equal(isNativePath("src/i18n/en/permissions.ts"), true)
  assert.equal(isNativePath("src/features/appIcon/appIconVariants.ts"), true)
  assert.equal(isNativePath("src/i18n/en/account.ts"), false)
  assert.equal(isNativePath("src/features/appIcon/AppIconSheet.tsx"), false)
  assert.equal(isNativePath("src/screens/GameBoard.tsx"), false)
  assert.equal(isNativePath("convex/games.ts"), false)
  assert.equal(isNativePath("scripts/release-native.cjs"), false)
})

test("parsePlayerChange extracts feat, fix, and perf changes and skips internal scopes", () => {
  assert.deepEqual(parsePlayerChange("feat(decks): add Lorcana legality rules (#1332)"), {
    type: "feat",
    scope: "decks",
    summary: "Add Lorcana legality rules",
  })
  assert.deepEqual(parsePlayerChange("fix!: stop crash on cold boot"), {
    type: "fix",
    scope: null,
    summary: "Stop crash on cold boot",
  })
  assert.deepEqual(parsePlayerChange("perf(launch): remove iOS keyboard preload hang (#1298)"), {
    type: "perf",
    scope: "launch",
    summary: "Remove iOS keyboard preload hang",
  })
  assert.equal(parsePlayerChange("chore(release): v0.2.5 [skip ci]"), null)
  assert.equal(parsePlayerChange("fix(ci): retry flaky upload (#1200)"), null)
  assert.equal(parsePlayerChange("feat(scripts): add brief command (#1340)"), null)
})

test("parseCommitLog reads commit hashes, subjects, merge titles, and file lists", () => {
  const raw = [
    "\x1e111122223333\x1ffeat(board): redesign prompt (#10)\x1f\x1d\nsrc/board.tsx\nassets/icon.png\n",
    "\x1e444455556666\x1fMerge pull request #11 from HashingSeeds/fix-sync\x1ffix(decks): keep sync steady\n\nMore details\x1d\nsrc/decks.tsx\n",
  ].join("")
  assert.deepEqual(parseCommitLog(raw), [
    {
      hash: "111122223333",
      subject: "feat(board): redesign prompt (#10)",
      files: ["src/board.tsx", "assets/icon.png"],
    },
    {
      hash: "444455556666",
      subject: "fix(decks): keep sync steady",
      files: ["src/decks.tsx"],
    },
  ])
})

test("buildBrief classifies native, player-facing, and backend commits and skips version bumps", () => {
  const brief = buildBrief({
    version: "0.2.5",
    from: "v0.2.4",
    to: "abcdef1234567890",
    commits: [
      {
        hash: "abcdef123456",
        subject: "chore(release): v0.2.5 [skip ci]",
        files: ["package.json"],
      },
      {
        hash: "222233334444",
        subject: "feat(scanner): add hardware zoom (#1324)",
        files: [
          "modules/scanner/ios/Zoom.swift",
          "app.config.ts",
          "package.json",
          "pnpm-lock.yaml",
        ],
      },
      {
        hash: "333344445555",
        subject: "fix(decks): refresh stale legality (#1315)",
        files: ["convex/decks.ts", "src/features/decks/DeckIssues.tsx"],
      },
      {
        hash: "444455556666",
        subject: "perf(launch): remove boot blocker (#1298)",
        files: ["src/app/_layout.tsx"],
      },
      {
        hash: "555566667777",
        subject: "chore(ci): update workflow cache (#1290)",
        files: [".github/workflows/checks.yml"],
      },
    ],
  })

  assert.equal(brief.version, "0.2.5")
  assert.equal(brief.from, "v0.2.4")
  assert.equal(brief.to, "abcdef12")
  assert.equal(brief.commitCount, 5)
  assert.equal(brief.compareUrl, "https://github.com/HashingSeeds/scryve/compare/v0.2.4...abcdef12")
  assert.deepEqual(brief.native, [
    {
      hash: "22223333",
      subject: "feat(scanner): add hardware zoom (#1324)",
      areas: ["modules", "config", "deps"],
    },
  ])
  assert.deepEqual(brief.features, [
    { hash: "22223333", scope: "scanner", summary: "Add hardware zoom" },
  ])
  assert.deepEqual(brief.fixes, [
    { hash: "33334444", scope: "decks", summary: "Refresh stale legality" },
  ])
  assert.deepEqual(brief.perf, [
    { hash: "44445555", scope: "launch", summary: "Remove boot blocker" },
  ])
  assert.deepEqual(brief.backend, [
    { hash: "33334444", subject: "fix(decks): refresh stale legality (#1315)" },
  ])
})

test("formatBrief renders sections cleanly and notes when there are no native changes", () => {
  const jsOnly = buildBrief({
    version: "0.2.5",
    from: "v0.2.4",
    to: "999988887777",
    commits: [
      {
        hash: "999988887777",
        subject: "fix(board): keep tokens clear of life (#1328)",
        files: ["src/features/game/GameBoard.tsx"],
      },
    ],
  })
  const output = formatBrief(jsOnly)
  assert.match(output, /Release brief for 0\.2\.5 \(99998888\) since v0\.2\.4 \(1 commit\)/)
  assert.match(
    output,
    /Compare: https:\/\/github\.com\/HashingSeeds\/scryve\/compare\/v0\.2\.4\.\.\.99998888/,
  )
  assert.match(output, /Native changes \(verify on real devices\):\n  None — JS\/backend only/)
  assert.match(output, /Fixes \(1\):\n  - \[board\] Keep tokens clear of life/)
  assert.doesNotMatch(output, /Features/)
  assert.doesNotMatch(output, /Performance/)
  assert.doesNotMatch(output, /Backend changes/)
})
