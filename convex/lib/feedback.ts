import { ConvexError, v, type Infer } from "convex/values"

import type { Doc, Id } from "../_generated/dataModel"

export const FEEDBACK_KINDS = ["feature", "bug"] as const

export const feedbackKind = v.union(...FEEDBACK_KINDS.map((kind) => v.literal(kind)))
export type FeedbackKind = Infer<typeof feedbackKind>

export const feedbackAuto = v.union(v.literal("tracked"), v.literal("fixed"))
type FeedbackAuto = Infer<typeof feedbackAuto>

export const FEEDBACK_LIMITS = {
  body: 2000,
  message: 2000,
  version: 20,
  runtime: 64,
  updateId: 36,
  commit: 40,
} as const

export const feedbackFix = v.object({
  commit: v.string(),
  at: v.number(),
  runtimes: v.object({ ios: v.optional(v.string()), android: v.optional(v.string()) }),
})
type FeedbackFix = Infer<typeof feedbackFix>

const FEEDBACK_KEY = /^[A-Za-z0-9_-]{32,128}$/

export async function senderHash(key: string) {
  if (!FEEDBACK_KEY.test(key))
    throw new ConvexError({ code: "invalid_key", message: "Invalid feedback key" })
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")
}

export function cleanText(value: string, max: number, field: string) {
  const text = value.trim()
  if (!text || text.length > max)
    throw new ConvexError({
      code: "invalid_text",
      message: `${field} must be 1 to ${max} characters`,
    })
  return text
}

export const APOLLO_KEY_PREFIX = "scryve:"
const ISSUES_URL = "https://github.com/HashingSeeds/scryve/issues/"

function clip(text: string, max: number) {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

function clipOldestFirst(parts: string[], max: number) {
  const kept: string[] = []
  let room = max
  for (const part of [...parts].reverse()) {
    if (room <= 1) break
    const piece = clip(part, room)
    kept.unshift(piece)
    room -= piece.length + 2
  }
  return kept.join("\n\n")
}

export type FeedbackCardInput = {
  request: Doc<"feedbackRequests">
  messages: Doc<"feedbackMessages">[]
  account?: string
}

export function deletedFeedbackCard(requestId: Id<"feedbackRequests">) {
  return {
    source: "feedback",
    key: `${APOLLO_KEY_PREFIX}${requestId}`,
    kind: "update",
    push: "none",
    title: "Feedback deleted by the player",
  } as const
}

const STORES = { ios: "App Store", android: "Google Play" } as const

export function isStorePlatform(platform: string | undefined): platform is keyof typeof STORES {
  return platform === "ios" || platform === "android"
}

type LiveStoreRelease = Pick<Doc<"storeReleases">, "runtimeVersion" | "commitAt">

export function fixReach(
  request: Doc<"feedbackRequests">,
  fix: FeedbackFix,
  store: LiveStoreRelease | null,
) {
  if (request.platform === "web") return "update"
  if (!isStorePlatform(request.platform)) return "unknown"
  const shipped = fix.runtimes[request.platform]
  if (shipped && shipped === request.runtimeVersion) return "update"
  const live = !!store && (store.runtimeVersion === shipped || (store.commitAt ?? 0) >= fix.at)
  if (!live) return "waiting"
  return request.runtimeVersion ? "store" : "unknown"
}

const KIND_COPY = {
  bug: {
    label: "Bug",
    push: "New bug report",
    issue: { title: "Bug: ", labels: "bug" },
    tracked: "We're tracking this bug. We'll tell you here when the fix is out.",
    fixed: "We fixed this bug 🐞 😁",
  },
  feature: {
    label: "Idea",
    push: "New idea",
    issue: { title: "Idea: ", labels: "enhancement" },
    tracked: "We're tracking this idea. We'll tell you here when it ships.",
    fixed: "We added this feature! 🎉",
  },
  message: {
    label: "Message",
    push: "New message",
    issue: {},
    tracked: "We're tracking this. We'll tell you here when it's done.",
    fixed: "This is done! 🎉",
  },
} as const

const kindCopy = (request: Doc<"feedbackRequests">) => KIND_COPY[request.kind ?? "message"]

/** why: automated messages sent before `auto` existed are only recognizable by their text. */
export function messageAuto(message: Doc<"feedbackMessages">): FeedbackAuto | undefined {
  if (message.auto || message.from === "player") return message.auto
  const copies = [KIND_COPY.bug, KIND_COPY.feature]
  if (copies.some(({ tracked }) => message.body === tracked)) return "tracked"
  if (copies.some(({ fixed }) => message.body.startsWith(fixed))) return "fixed"
  return undefined
}

export const isWrittenReply = (message: Doc<"feedbackMessages">) =>
  message.from === "team" && !messageAuto(message)

export function feedbackStatus(request: Doc<"feedbackRequests">, repliedLast: boolean) {
  if (repliedLast) return "replied"
  if (request.fixedIn && !request.awaitingStore) return "fixed"
  return request.issue ? "tracked" : "sent"
}

export function fixedReply(
  request: Doc<"feedbackRequests">,
  reach: Exclude<ReturnType<typeof fixReach>, "waiting">,
) {
  const news = kindCopy(request).fixed
  const store =
    request.platform === "ios"
      ? "the App Store"
      : request.platform === "android"
        ? "Google Play"
        : "the store"
  if (reach === "update") return `${news} Restart Scryve to update.`
  if (reach === "store") return `${news} Update Scryve from ${store}.`
  return `${news} Restart Scryve to update. Still not there? Update from ${store}.`
}

export function trackedReply(request: Doc<"feedbackRequests">) {
  return kindCopy(request).tracked
}

function fixedMeta(request: Doc<"feedbackRequests">, fix: FeedbackFix) {
  const where = request.awaitingStore
    ? `waiting on ${STORES[request.awaitingStore]}`
    : isStorePlatform(request.platform) && fix.runtimes[request.platform] !== request.runtimeVersion
      ? STORES[request.platform]
      : "update"
  return `${fix.commit.slice(0, 7)} · ${where}`
}

// why: issues are public, so the player's words stay in their feedback and whoever files the issue describes it instead.
function newIssueUrl(request: Doc<"feedbackRequests">, app: string | undefined) {
  const body = [
    "<!-- Describe the problem in your own words. The player's text stays in their feedback. -->",
    "",
    ...(app ? [`Scryve ${app}`] : []),
    ...(request.updateId ? [`Update: ${request.updateId}`] : []),
    ...(request.commit ? [`Commit: ${request.commit}`] : []),
    ...(request.sentryEventId ? [`Sentry: ${sentryUrl(request.sentryEventId)}`] : []),
    `Feedback: ${request._id}`,
  ].join("\n")
  return `${ISSUES_URL}new?${new URLSearchParams({ ...kindCopy(request).issue, body })}`
}

function sentryUrl(eventId: string) {
  return `https://matthew-chisolm.sentry.io/issues/?query=${eventId}`
}

function feedbackTitle(request: Doc<"feedbackRequests">) {
  return clip(`${kindCopy(request).label}: ${request.body.split("\n")[0] ?? ""}`, 120)
}

function appLabel(request: Doc<"feedbackRequests">) {
  return [request.appVersion, request.platform].filter(Boolean).join(" · ") || undefined
}

// why: text, not a button, because Apollo refuses the whole card when a link is outside its token's allowed prefixes.
function updateLabel({ updateId, commit, platform }: Doc<"feedbackRequests">) {
  if (!updateId && !commit) return undefined
  const update = updateId?.slice(0, 8) ?? (isStorePlatform(platform) ? "bundled" : undefined)
  return [update, commit?.slice(0, 7)].filter(Boolean).join(" · ")
}

// why: the message window is bounded, so a count would stop changing on long threads; the newest player message's id always does.
export function playerTurn(messages: Doc<"feedbackMessages">[]) {
  return messages.findLast((message) => message.from === "player")?._id ?? "request"
}

export function rakazoItem({ request, messages, account }: FeedbackCardInput) {
  const title = feedbackTitle(request)
  const app = appLabel(request)
  const update = updateLabel(request)
  return {
    requestId: request._id,
    turn: playerTurn(messages),
    // why: Rakazo has always been sent a kind; the title says when the player gave none.
    kind: request.kind ?? "feature",
    title,
    from: account ?? "Anonymous",
    ...(app ? { app } : {}),
    ...(update ? { update } : {}),
    ...(request.issue
      ? { issue: `${ISSUES_URL}${request.issue}` }
      : { fileIssue: newIssueUrl(request, app) }),
    ...(request.sentryEventId ? { sentry: sentryUrl(request.sentryEventId) } : {}),
    thread: [
      { from: "player", body: request.body },
      ...messages.slice(-6).map(({ from, body }) => ({ from, body })),
    ],
  }
}

export function feedbackCard({ request, messages, account }: FeedbackCardInput) {
  const lastPlayer = messages.findLast((message) => message.from === "player")
  const turn = playerTurn(messages)
  const fix = request.fixedIn
  const awaitingTeam = (messages.at(-1)?.from ?? "player") === "player"
  const title = feedbackTitle(request)
  const app = appLabel(request)
  const update = updateLabel(request)
  const thread = messages
    .slice(-6)
    .map((message) => `${message.from === "player" ? "Player" : "You"}: ${message.body}`)
  // why: Apollo shows cards from a scoped token as plain text, so player text can't carry a tappable link.
  const body = clipOldestFirst([request.body, ...thread], 4000)
  return {
    source: "feedback",
    key: `${APOLLO_KEY_PREFIX}${request._id}`,
    kind: awaitingTeam ? "approval" : "update",
    phase: fix
      ? `fixed:${fix.commit.slice(0, 7)}:${request.awaitingStore ? "w" : "s"}:${Math.round(lastPlayer?._creationTime ?? request._creationTime)}`
      : `player:${turn}`,
    push: "alert",
    // why: the lock screen and Expo's servers get only this line, never what the player wrote.
    pushText:
      fix && ((lastPlayer?._creationTime ?? 0) < fix.at || messages.at(-1)?.from === "team")
        ? request.awaitingStore
          ? "Fix waiting on the store"
          : "Fix shipped, player told"
        : turn === "request"
          ? kindCopy(request).push
          : "Player replied",
    title,
    body,
    meta: {
      from: account ?? "Anonymous",
      ...(app ? { app } : {}),
      ...(update ? { update } : {}),
      ...(request.issue ? { issue: `#${request.issue}` } : {}),
      ...(fix ? { fixed: fixedMeta(request, fix) } : {}),
    },
    actions: [
      {
        id: "reply",
        label: "Reply",
        style: "primary",
        input: "text",
        repeat: true,
      },
      // why: Apollo hides a non-repeat action once the card turns into an update.
      ...(request.sentryEventId
        ? [{ id: "sentry", label: "Sentry", url: sentryUrl(request.sentryEventId), repeat: true }]
        : []),
      request.issue
        ? {
            id: "issue",
            label: `#${request.issue}`,
            url: `${ISSUES_URL}${request.issue}`,
            repeat: true,
          }
        : {
            id: "file_issue",
            label: "File issue",
            url: newIssueUrl(request, app),
            repeat: true,
          },
      { id: "link_issue", label: "Link issue", input: "text", repeat: true },
      { id: "archive", label: "Archive" },
    ],
  } as const
}
