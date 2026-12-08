import { existsSync, readFileSync } from "node:fs"

function revisionsMatch(a, b) {
  if (!a || !b) return false
  if (a === b) return true
  const minLen = Math.min(a.length, b.length)
  return minLen >= 7 && (a.startsWith(b) || b.startsWith(a))
}

export function parseMeasuredIdentity(logText, fallbackRevision = null) {
  const lines = (logText || "").split(/\r?\n/)
  let collectorSha = null
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = lines[i]
    const idIdx = text.indexOf("scryve-identity {")
    if (idIdx !== -1) {
      try {
        const parsed = JSON.parse(text.slice(idIdx + "scryve-identity ".length))
        const gitSha =
          typeof parsed?.gitSha === "string" && parsed.gitSha.trim() ? parsed.gitSha.trim() : null
        if (!gitSha) continue
        const branch =
          typeof parsed.gitBranch === "string" && parsed.gitBranch.trim()
            ? parsed.gitBranch.trim()
            : null
        if (collectorSha) {
          if (revisionsMatch(gitSha, collectorSha)) {
            return {
              gitSha: gitSha.length >= collectorSha.length ? gitSha : collectorSha,
              branch,
              revisionSource: "device-log",
            }
          }
          return { gitSha: collectorSha, branch: null, revisionSource: "device-log" }
        }
        return { gitSha, branch, revisionSource: "device-log" }
      } catch {
        continue
      }
    }
    const perfIdx = text.indexOf("scryve-perf {")
    if (perfIdx !== -1 && text.includes('"collector-ready"')) {
      try {
        const parsed = JSON.parse(text.slice(perfIdx + "scryve-perf ".length))
        if (parsed?.kind !== "collector-ready") continue
        if (collectorSha) {
          return { gitSha: collectorSha, branch: null, revisionSource: "device-log" }
        }
        const rev =
          typeof parsed.revision === "string" && parsed.revision.trim()
            ? parsed.revision.trim()
            : null
        if (rev) collectorSha = rev
      } catch {
        continue
      }
    }
  }
  if (collectorSha) {
    return { gitSha: collectorSha, branch: null, revisionSource: "device-log" }
  }
  const expectedGitSha =
    typeof fallbackRevision === "string" && fallbackRevision.trim() ? fallbackRevision.trim() : null
  return {
    gitSha: null,
    expectedGitSha,
    branch: null,
    revisionSource: expectedGitSha ? "env-fallback" : "none",
  }
}

export function readMeasuredIdentity(logPath, fallbackRevision = process.env.PERF_REVISION ?? null) {
  try {
    if (logPath && existsSync(logPath)) {
      return parseMeasuredIdentity(readFileSync(logPath, "utf8"), fallbackRevision)
    }
  } catch {
    void 0
  }
  const expectedGitSha =
    typeof fallbackRevision === "string" && fallbackRevision.trim() ? fallbackRevision.trim() : null
  return {
    gitSha: null,
    expectedGitSha,
    branch: null,
    revisionSource: expectedGitSha ? "env-fallback" : "none",
  }
}
