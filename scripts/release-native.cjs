const { execFileSync } = require("node:child_process")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const util = require("node:util")

const root = path.join(path.dirname(require.resolve("./release-native.cjs")), "..")
const packageJsonPath = path.join(root, "package.json")
const easCli = `eas-cli@${require(packageJsonPath).config.easCli}`
const MAIN = "origin/main"
const REPO = "HashingSeeds/scryve"
const INTERNAL_SCOPES = new Set(["ci", "deps", "docs", "repo", "scripts", "test", "tooling"])
const NATIVE_FILES = new Map([
  ["package.json", "deps"],
  ["pnpm-lock.yaml", "deps"],
  ["app.json", "config"],
  ["app.config.ts", "config"],
  ["eas.json", "config"],
  ["fingerprint.config.js", "config"],
  [".fingerprintignore", "config"],
  ["src/features/appIcon/appIconVariants.ts", "config"],
])
const NATIVE_PERMISSION_FILE = /^src\/i18n\/[^/]+\/permissions\.ts$/
const NATIVE_DIR_AREAS = [
  ["patches/", "patches"],
  ["assets/", "assets"],
  ["modules/", "modules"],
]

const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "inherit"],
  }).trim()

const gh = (...args) =>
  execFileSync("gh", args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] })

function bumpPatch(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`package.json version ${version} is not major.minor.patch`)
  const [, major, minor, patch] = match
  return `${major}.${minor}.${Number(patch) + 1}`
}

function planVersion({ version, taggedCommit, head }) {
  if (taggedCommit === head || taggedCommit === null) return { action: "reuse", version }
  return { action: "bump", version: bumpPatch(version) }
}

function planTag({ version, taggedCommit, commit }) {
  const tag = `v${version}`
  if (taggedCommit === commit) return { action: "exists", tag, version }
  if (taggedCommit !== null)
    throw new Error(
      `${tag} already tags ${taggedCommit.slice(0, 8)}. Bump package.json before releasing another version.`,
    )
  return { action: "tag", tag, version }
}

// why: a build for a few testers cannot bump or tag main, and a tagged version may already be live, where the App Store turns away new builds of it.
const planOffMainVersion = ({ version, tagged }) => (tagged ? bumpPatch(version) : version)

function nativeArea(filePath) {
  const fileArea = NATIVE_FILES.get(filePath)
  if (fileArea) return fileArea
  if (NATIVE_PERMISSION_FILE.test(filePath)) return "config"
  for (const [prefix, area] of NATIVE_DIR_AREAS) {
    if (filePath.startsWith(prefix)) return area
  }
  return null
}

function isNativePath(filePath) {
  return nativeArea(filePath) !== null
}

function parsePlayerChange(subject) {
  const match = /^(\w+)(?:\(([^)]+)\))?!?:\s*(.+?)(?:\s+\(#\d+\))?$/.exec(subject)
  if (!match) return null
  const [, type, scope, summary] = match
  if (type !== "feat" && type !== "fix" && type !== "perf") return null
  if (scope && INTERNAL_SCOPES.has(scope)) return null
  return {
    type,
    scope: scope ?? null,
    summary: summary[0].toUpperCase() + summary.slice(1),
  }
}

function parseCommitLog(output) {
  return output
    .split("\x1e")
    .filter((entry) => entry.trim())
    .map((entry) => {
      const [header, filesPart = ""] = entry.split("\x1d")
      const [hash = "", rawSubject = "", body = ""] = header.split("\x1f")
      const subject = rawSubject.startsWith("Merge pull request")
        ? (body.split("\n").find((line) => line.trim()) ?? rawSubject)
        : rawSubject
      const files = filesPart
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
      return { hash: hash.trim(), subject: subject.trim(), files }
    })
}

function buildBrief({ version, from, to, commits }) {
  const toShort = to.slice(0, 8)
  const native = []
  const features = []
  const fixes = []
  const perf = []
  const backend = []

  for (const { hash, subject, files = [] } of commits) {
    const shortHash = hash.slice(0, 8)
    const isVersionBump =
      /^chore\(release\):/.test(subject) && files.every((file) => file === "package.json")

    if (!isVersionBump) {
      const areas = [...new Set(files.map(nativeArea).filter(Boolean))]
      if (areas.length > 0) native.push({ hash: shortHash, subject, areas })
    }

    const change = parsePlayerChange(subject)
    if (change) {
      const item = { hash: shortHash, scope: change.scope, summary: change.summary }
      if (change.type === "feat") features.push(item)
      else if (change.type === "fix") fixes.push(item)
      else perf.push(item)
    }

    if (files.some((file) => file.startsWith("convex/"))) {
      backend.push({ hash: shortHash, subject })
    }
  }

  return {
    version,
    from,
    to: toShort,
    commitCount: commits.length,
    compareUrl: `https://github.com/${REPO}/compare/${from}...${toShort}`,
    native,
    features,
    fixes,
    perf,
    backend,
  }
}

function formatBrief(brief) {
  const commitWord = brief.commitCount === 1 ? "commit" : "commits"
  const nativeCount = brief.native.length ? ` (${brief.native.length})` : ""
  const lines = [
    `Release brief for ${brief.version} (${brief.to}) since ${brief.from} (${brief.commitCount} ${commitWord})`,
    `Compare: ${brief.compareUrl}`,
    "",
    `Native changes (verify on real devices)${nativeCount}:`,
  ]
  if (brief.native.length === 0) {
    lines.push("  None — JS/backend only")
  } else {
    for (const item of brief.native)
      lines.push(`  - [${item.areas.join(", ")}] ${item.subject} (${item.hash})`)
  }

  const sections = [
    ["Features", brief.features],
    ["Fixes", brief.fixes],
    ["Performance", brief.perf],
  ]
  for (const [title, items] of sections) {
    if (items.length === 0) continue
    lines.push("", `${title} (${items.length}):`)
    for (const item of items) {
      const prefix = item.scope ? `[${item.scope}] ` : ""
      lines.push(`  - ${prefix}${item.summary}`)
    }
  }

  if (brief.backend.length > 0) {
    lines.push("", `Backend changes (confirm beta.yml deployed Convex) (${brief.backend.length}):`)
    for (const item of brief.backend) lines.push(`  - ${item.subject} (${item.hash})`)
  }

  return lines.join("\n")
}

function resolveCommit(ref) {
  try {
    return git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`)
  } catch {
    throw new Error(`Unknown commit: ${ref}`)
  }
}

function tagCommit(tag, cwd = root) {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", `refs/tags/${tag}^{commit}`], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    }).trim()
  } catch {
    return null
  }
}

function parseLsRemoteTag(output, tag) {
  let direct = null
  const ref = `refs/tags/${tag}`
  const peeled = `${ref}^{}`
  for (const line of output.split("\n")) {
    const [sha, name] = line.trim().split(/\s+/)
    if (!sha || !name) continue
    if (name === peeled) return sha
    if (name === ref) direct = sha
  }
  return direct
}

// why: git fetch does not delete a stray local-only tag left by an interrupted run, so release checks read origin directly.
function remoteTagCommit(tag, { cwd = root, remote = "origin" } = {}) {
  const output = execFileSync(
    "git",
    ["ls-remote", "--tags", remote, `refs/tags/${tag}`, `refs/tags/${tag}^{}`],
    {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "inherit"],
    },
  )
  return parseLsRemoteTag(output, tag)
}

function isAncestor(commit, ref) {
  try {
    git("merge-base", "--is-ancestor", commit, ref)
    return true
  } catch {
    return false
  }
}

function readVersion() {
  return JSON.parse(fs.readFileSync(packageJsonPath, "utf8")).version
}

function readVersionAt(commit) {
  return JSON.parse(git("show", `${commit}:package.json`)).version
}

function writeVersion(version) {
  const source = fs.readFileSync(packageJsonPath, "utf8")
  const next = source.replace(/^(\s*"version":\s*)"[^"]*"/m, `$1"${version}"`)
  if (next === source) throw new Error("Could not find the version in package.json")
  fs.writeFileSync(packageJsonPath, next)
}

// why: `checks` reports a few seconds after the PR opens, and gh errors until it does.
function waitForChecks(branch) {
  const deadline = Date.now() + 30 * 60_000
  for (;;) {
    let buckets = []
    try {
      const out = execFileSync("gh", ["pr", "checks", branch, "--required", "--json", "bucket"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 60_000,
      })
      buckets = JSON.parse(out).map((check) => check.bucket)
    } catch {}
    if (buckets.length && !buckets.includes("pending")) {
      if (buckets.every((bucket) => bucket === "pass" || bucket === "skipping")) return
      throw new Error(`Required checks failed on ${branch}.`)
    }
    if (Date.now() > deadline)
      throw new Error(`Required checks on ${branch} did not finish within 30 minutes.`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15_000)
  }
}

// why: main only takes pull requests that pass `checks`, so the bump lands as a self-merged PR. Only the squash commit skips CI; a skipped PR commit never reports `checks`.
function mergeBump(tag, base) {
  const branch = `release/${tag}`
  const title = `chore(release): ${tag} [skip ci]`
  writeVersion(tag.slice(1))
  git("commit", "--quiet", "-m", `chore(release): ${tag}`, "--", "package.json")
  const bump = git("rev-parse", "HEAD")
  try {
    git("push", "--quiet", "--force", "origin", `HEAD:refs/heads/${branch}`)
    gh(
      "pr",
      "create",
      "--base",
      "main",
      "--head",
      branch,
      "--title",
      title,
      "--body",
      `Bumps the app version to ${tag} for a native build.`,
    )
    waitForChecks(branch)
    gh(
      "pr",
      "merge",
      branch,
      "--squash",
      "--delete-branch",
      "--match-head-commit",
      bump,
      "--subject",
      title,
      "--body",
      "",
    )
  } catch (error) {
    throw new Error(`Could not merge the ${tag} bump. Close any open ${branch} PR and run again.`, {
      cause: error,
    })
  } finally {
    // why: the squash commit replaces the local bump, so a failure below still leaves a rerunnable checkout.
    git("reset", "--quiet", "--keep", base)
  }
  git("fetch", "--quiet", "origin", "main")
  const merged = git("rev-parse", MAIN)
  git("reset", "--quiet", "--keep", merged)
  if (git("rev-parse", `${merged}^`) !== base)
    throw new Error(`main moved while merging ${tag}. Run again to build main's new tip.`)
  return merged
}

function settleVersion() {
  if (git("status", "--porcelain")) throw new Error("Commit or stash your changes first.")
  // why: origin owns release tags; a stale local tag would otherwise make every fetch fail.
  git("fetch", "--quiet", "--force", "--tags", "origin", "main")

  const head = git("rev-parse", "HEAD")
  const current = readVersion()
  const taggedCommit = remoteTagCommit(`v${current}`)
  const plan = planVersion({ version: current, taggedCommit, head })
  const tag = `v${plan.version}`

  if (plan.action === "reuse" && taggedCommit === head) {
    if (!isAncestor(head, MAIN))
      throw new Error(
        `${tag} marks a commit that is not on ${MAIN}. Check out ${MAIN} and run again.`,
      )
    console.log(`Reusing ${tag}, which already tags this commit.`)
    return plan.version
  }

  if (head !== git("rev-parse", MAIN))
    throw new Error(`Release from ${MAIN}'s tip. Check it out (or pull) and run again.`)

  if (plan.action === "reuse") {
    console.log(
      `Using untagged version ${plan.version}. Tag the shipped commit with \`pnpm release:tag <commit> --yes\` once a build is ready for the stores.`,
    )
    return plan.version
  }

  if (remoteTagCommit(tag))
    throw new Error(`${tag} already exists on origin. Set package.json past it on main.`)
  mergeBump(tag, head)
  console.log(
    `Bumped package.json to ${plan.version} (untagged). Tag the shipped commit with \`pnpm release:tag <commit> --yes\` once a build is ready for the stores.`,
  )
  return plan.version
}

function parseTagArgs(args) {
  const { positionals, values } = util.parseArgs({
    args,
    allowPositionals: true,
    options: {
      yes: { type: "boolean", default: false },
    },
  })
  if (positionals.length > 1)
    throw new Error("Usage: release-native.cjs tag [commit] | tag <commit> --yes")
  if (values.yes && positionals.length === 0)
    throw new Error("Pass the exact commit that was built: pnpm release:tag <commit> --yes")
  return { ref: positionals[0] ?? "HEAD", yes: values.yes }
}

function tagRelease(args) {
  const { ref, yes } = parseTagArgs(args)

  // why: origin owns release tags; a stale local tag would otherwise make every fetch fail.
  git("fetch", "--quiet", "--force", "--tags", "origin", "main")
  const commit = resolveCommit(ref)
  if (!isAncestor(commit, MAIN))
    throw new Error(
      `${commit.slice(0, 8)} is not on ${MAIN}. Only commits on ${MAIN} can be tagged.`,
    )

  const version = readVersionAt(commit)
  const plan = planTag({ version, taggedCommit: remoteTagCommit(`v${version}`), commit })
  const shortSha = commit.slice(0, 8)
  const subject = git("show", "-s", "--format=%s", commit)

  if (plan.action === "exists") {
    console.log(`${plan.tag} already tags ${shortSha} (${subject}) on origin.`)
    return
  }
  if (!yes) {
    console.log(
      `Would tag ${shortSha} (${subject}) as ${plan.tag}. Run again with \`pnpm release:tag ${shortSha} --yes\` to push the tag.`,
    )
    return
  }

  // why: origin has no tag for this version (checked above), so -f replaces any stray local-only tag left by an interrupted run.
  git("tag", "-f", "-a", plan.tag, "-m", plan.tag, commit)
  try {
    git("push", "--quiet", "origin", `refs/tags/${plan.tag}`)
  } catch (error) {
    // why: a local tag left behind would leave the repo inconsistent with origin after a failed push.
    git("tag", "-d", plan.tag)
    throw new Error(`Could not push ${plan.tag}; git says why above.`, { cause: error })
  }
  console.log(`Tagged ${shortSha} (${subject}) as ${plan.tag} and pushed to origin.`)
  console.log(
    `Next: publish the GitHub release for ${plan.tag}, then run \`pnpm release:live ${plan.version} --yes\` once the store rollout reaches everyone.`,
  )
}

function defaultSince(toCommit) {
  const tags = git("tag", "--merged", toCommit, "--list", "v*.*.*", "--sort=-v:refname")
    .split("\n")
    .filter(Boolean)
  for (const tag of tags) {
    if (tagCommit(tag) !== toCommit) return tag
  }
  throw new Error("No earlier v*.*.* tag found. Pass --since <ref> explicitly.")
}

function collectBrief({ since, to = "HEAD" }) {
  const toCommit = resolveCommit(to)
  const fromRef = since ?? defaultSince(toCommit)
  const fromCommit = resolveCommit(fromRef)
  const fromLabel = tagCommit(fromRef) !== null ? fromRef : fromCommit.slice(0, 8)
  const version = readVersionAt(toCommit)
  const log = git(
    "-c",
    "core.quotepath=false",
    "log",
    "--first-parent",
    "-m",
    "--name-only",
    "--format=%x1e%H%x1f%s%x1f%b%x1d",
    `${fromCommit}..${toCommit}`,
  )
  return buildBrief({
    version,
    from: fromLabel,
    to: toCommit,
    commits: parseCommitLog(log),
  })
}

function printBrief(args) {
  const { values } = util.parseArgs({
    args,
    allowPositionals: false,
    options: {
      since: { type: "string" },
      to: { type: "string" },
      json: { type: "boolean", default: false },
    },
  })
  const brief = collectBrief({ since: values.since, to: values.to })
  console.log(values.json ? JSON.stringify(brief, null, 2) : formatBrief(brief))
}

// why: store releases are tagged with `pnpm release:tag` and local builds never reach EAS, so the tag's fingerprint is the store build's runtime.
function tagRuntimes(version, platforms) {
  const tag = `v${version}`
  try {
    git("fetch", "--quiet", "origin", "tag", tag)
  } catch (error) {
    throw new Error(
      `No ${tag} tag on origin; tag the shipped commit with \`pnpm release:tag <commit> --yes\` first.`,
      { cause: error },
    )
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `scryve-${tag}-`))
  try {
    execFileSync("git", ["worktree", "add", "--quiet", "--detach", dir, tag], {
      cwd: root,
      env: { ...process.env, SCRYVE_SKIP_INSTALL: "1" },
      stdio: ["ignore", "ignore", "inherit"],
    })
    execFileSync("pnpm", ["install", "--frozen-lockfile", "--silent"], {
      cwd: dir,
      stdio: ["ignore", "ignore", "inherit"],
    })
    const env = productionEnv(dir)
    return platforms.map((platform) => {
      const fingerprint = execFileSync(
        "npx",
        ["expo-updates", "fingerprint:generate", "--platform", platform],
        { cwd: dir, env, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
      )
      return { platform, runtimeVersion: JSON.parse(fingerprint).hash }
    })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    git("worktree", "prune")
  }
}

// why: the app config reads these, from the shell or a linked .env.local, so APP_VARIANT=preview would fingerprint the preview app.
function productionEnv(dir) {
  const eas = JSON.parse(fs.readFileSync(path.join(dir, "eas.json"), "utf8"))
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^(APP_VARIANT|EXPO_|EAS_|SCRYVE_|RELEASE_NOTES$|GITHUB_SHA$)/.test(name),
    ),
  )
  return { ...env, ...eas.build.production.env, EXPO_NO_DOTENV: "1" }
}

function recordLive(args) {
  const version = args.find((arg) => /^\d/.test(arg)) ?? readVersion()
  const platforms = args.filter((arg) => arg === "android" || arg === "ios")
  // why: recording mid-rollout sends players to a store page with no update for them, so it previews by default.
  const write = args.includes("--yes")
  let previewed = false
  const runtimes = tagRuntimes(version, platforms.length ? platforms : ["android", "ios"])
  const commitAt = Number(git("log", "-1", "--format=%ct", `v${version}^{commit}`)) * 1000
  for (const { platform, runtimeVersion } of runtimes) {
    const record = JSON.stringify({ platform, version, runtimeVersion, commitAt })
    if (!write) {
      console.log(`${platform}: would record ${record}`)
      previewed = true
      continue
    }
    execFileSync("npx", ["convex", "run", "--prod", "storeReleases:setLive", record], {
      cwd: root,
      stdio: "inherit",
    })
    console.log(`${platform}: recorded ${record}`)
  }
  if (previewed)
    console.log("Once the rollout reaches everyone, run again with --yes to record it.")
}

function main() {
  const [command, ...args] = process.argv.slice(2)
  if (command === "version") return void settleVersion()
  if (command === "tag") return tagRelease(args)
  if (command === "brief") return printBrief(args)
  if (command === "live") return recordLive(args)
  if (command === "cloud") {
    const version = settleVersion()
    try {
      console.log("")
      console.log(formatBrief(collectBrief({})))
      console.log("")
    } catch (error) {
      console.warn(`Could not generate release brief: ${error.message}`)
    }
    console.log(`Building ${version} for iOS and Android on EAS.`)
    execFileSync(
      "npx",
      ["--yes", easCli, "build", "--profile", "production", "--platform", "all", "--auto-submit"],
      { cwd: root, stdio: "inherit" },
    )
    return
  }
  throw new Error(
    "Usage: release-native.cjs version | cloud | tag [commit] | tag <commit> --yes | brief [--since <ref>] [--to <ref>] [--json] | live [version] [android|ios] [--yes]",
  )
}

if (require.main === module) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}

function settleOffMainVersion() {
  if (git("status", "--porcelain")) throw new Error("Commit or stash your changes first.")
  git("fetch", "--quiet", "--force", "--tags", "origin", "main")
  const head = git("rev-parse", "HEAD")
  if (head === git("rev-parse", MAIN))
    throw new Error(`This is ${MAIN}'s tip; release it without --off-main.`)
  if (!git("branch", "--remotes", "--contains", head))
    throw new Error("Push this commit first, so the build traces back to it.")
  const current = readVersion()
  const version = planOffMainVersion({
    version: current,
    tagged: remoteTagCommit(`v${current}`) !== null,
  })
  console.log(`Building ${head.slice(0, 8)} off main as ${version}, without a tag.`)
  return version
}

module.exports = {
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
  settleOffMainVersion,
  settleVersion,
  tagCommit,
}
