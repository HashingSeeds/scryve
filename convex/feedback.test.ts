import { makeConvexTest, type ConvexTestHarness } from "../test/convexTest"
import { api, internal } from "./_generated/api"
import type { Id } from "./_generated/dataModel"
import { deleteAccountFeedback } from "./feedback"
import { feedbackCard, rakazoItem } from "./lib/feedback"

const ME = "a".repeat(64)
const OTHER = "b".repeat(64)

async function submit(t: ConvexTestHarness, key = ME) {
  return await t.mutation(api.feedback.submit, {
    key,
    kind: "feature",
    body: "Sync timers\nKeep the clock on every phone.",
    includeAccount: false,
    appVersion: "2.1.0",
    platform: "ios",
  })
}

let seq = 0
async function apollo(
  t: ConvexTestHarness,
  requestId: Id<"feedbackRequests">,
  actionId: string,
  text?: string,
) {
  seq += 1
  await t.mutation(internal.feedback.applyApolloEvent, {
    event: { seq, key: `scryve:${requestId}`, actionId, ...(text ? { text } : {}) },
  })
  return seq
}

async function signedIn(t: ConvexTestHarness, subject: string) {
  await t.run((ctx) =>
    ctx.db.insert("users", {
      clerkUserId: subject,
      displayName: "Ana",
      username: "ana",
      createdAt: 0,
      updatedAt: 0,
    }),
  )
  return t.withIdentity({ subject })
}

describe("feedback", () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  it("shows a long thread's newest messages in order", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    await t.run(async (ctx) => {
      for (let i = 1; i <= 205; i++)
        await ctx.db.insert("feedbackMessages", { requestId, from: "player", body: `m${i}` })
    })
    const bodies = (await t.query(api.feedback.thread, { key: ME, requestId }))!.messages.map(
      (message) => message.body,
    )
    expect(bodies).toHaveLength(200)
    expect(bodies.slice(-2)).toEqual(["m204", "m205"])
  })

  it("shows a thread only to its sender, and null for malformed ids", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    expect(await t.query(api.feedback.thread, { key: OTHER, requestId })).toBeNull()
    expect(await t.query(api.feedback.thread, { key: ME, requestId: "not-a-real-id" })).toBeNull()
    expect(await t.query(api.feedback.mine, { key: OTHER })).toEqual([])
    expect(await t.query(api.feedback.mine, { key: ME })).toMatchObject([
      { _id: requestId, linked: false, unread: false },
    ])
  })

  it("turns Apollo replies into team messages, each applied once", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    await t.mutation(api.feedback.reply, { key: ME, requestId, body: "Also on web please" })

    const replySeq = await apollo(t, requestId, "reply", "On it.")
    await t.mutation(internal.feedback.applyApolloEvent, {
      event: { seq: replySeq, key: `scryve:${requestId}`, actionId: "reply", text: "On it." },
    })

    const thread = await t.query(api.feedback.thread, { key: ME, requestId })
    expect(thread?.messages.map(({ from, body }) => [from, body])).toEqual([
      ["player", "Also on web please"],
      ["team", "On it."],
    ])
    expect(thread?.request).toMatchObject({ unread: true })

    await t.mutation(api.feedback.markRead, { key: ME, requestId })
    expect(await t.query(api.feedback.mine, { key: ME })).toMatchObject([{ unread: false }])
  })

  it("ignores Apollo events for other keys and actions, but still moves past them", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    await t.mutation(internal.feedback.applyApolloEvent, { event: { seq: 50, key: "other:1" } })
    await t.mutation(internal.feedback.applyApolloEvent, {
      event: { seq: 51, key: `scryve:${requestId}`, actionId: "approve", text: "yes" },
    })
    expect(await t.query(internal.feedback.apolloCursor, {})).toBe(51)
    expect((await t.query(api.feedback.thread, { key: ME, requestId }))?.messages).toEqual([])
  })

  it("links a request to the account only when the player asks", async () => {
    const t = makeConvexTest()
    const ana = await signedIn(t, "ana-subject")
    const draft = { key: ME, kind: "bug" as const, body: "Crash on launch" }
    await expect(
      t.mutation(api.feedback.submit, { ...draft, includeAccount: true }),
    ).rejects.toThrow("Sign in to include your account")

    const linked = await ana.mutation(api.feedback.submit, { ...draft, includeAccount: true })
    const anonymous = await ana.mutation(api.feedback.submit, { ...draft, includeAccount: false })

    expect((await ana.query(api.feedback.mine, { key: OTHER })).map(({ _id }) => _id)).toEqual([
      linked,
    ])
    expect(await t.query(internal.feedback.apolloCardInput, { requestId: linked })).toMatchObject({
      account: "@ana",
    })
    expect(
      await t.query(internal.feedback.apolloCardInput, { requestId: anonymous }),
    ).not.toHaveProperty("account")

    await ana.mutation(api.feedback.setAccount, { key: ME, requestId: linked, included: false })
    expect(await ana.query(api.feedback.mine, { key: OTHER })).toEqual([])
  })

  it("won't link feedback to an account that is being deleted", async () => {
    const t = makeConvexTest()
    const ana = await signedIn(t, "ana-subject")
    const linked = await ana.mutation(api.feedback.submit, {
      key: ME,
      kind: "bug",
      body: "Crash on launch",
      includeAccount: true,
    })
    await t.run((ctx) =>
      ctx.db.insert("accountDeletionRequests", {
        clerkUserId: "ana-subject",
        status: "processing",
        attempts: 0,
        requestedAt: 0,
        updatedAt: 0,
      }),
    )

    await expect(
      ana.mutation(api.feedback.submit, {
        key: OTHER,
        kind: "bug",
        body: "Again",
        includeAccount: true,
      }),
    ).rejects.toThrow("Sign in to include your account")
    expect(await ana.query(api.feedback.mine, {})).toEqual([])
    expect(await ana.query(api.feedback.mine, { key: ME })).toMatchObject([{ _id: linked }])
  })

  it("lists account feedback on a device that never sent any", async () => {
    const t = makeConvexTest()
    const ana = await signedIn(t, "ana-subject")
    const linked = await ana.mutation(api.feedback.submit, {
      key: ME,
      kind: "feature",
      body: "Sent from my phone",
      includeAccount: true,
    })
    expect((await ana.query(api.feedback.mine, {})).map(({ _id }) => _id)).toEqual([linked])
    expect(await t.query(api.feedback.mine, {})).toEqual([])
  })

  it("deletes a deleted account's linked requests ten at a time, and no one else's", async () => {
    const t = makeConvexTest()
    const ana = await signedIn(t, "ana-subject")
    const user = await t.run((ctx) => ctx.db.query("users").first())
    const anonymous = await ana.mutation(api.feedback.submit, {
      key: ME,
      kind: "bug",
      body: "Sent without the account",
      includeAccount: false,
    })
    const other = await signedIn(t, "other-subject")
    const kept = await other.mutation(api.feedback.submit, {
      key: OTHER,
      kind: "feature",
      body: "Other request",
      includeAccount: true,
    })
    await t.run(async (ctx) => {
      for (let n = 0; n < 11; n++)
        await ctx.db.insert("feedbackRequests", {
          kind: "feature",
          body: `Request ${n}`,
          senderHash: "h",
          unread: false,
          updatedAt: n,
          userId: user!._id,
        })
    })
    expect(await t.run((ctx) => deleteAccountFeedback(ctx, user!._id))).toBe(10)
    expect(await t.run((ctx) => deleteAccountFeedback(ctx, user!._id))).toBe(1)
    expect(
      (await t.run((ctx) => ctx.db.query("feedbackRequests").collect())).map(({ _id }) => _id),
    ).toEqual([anonymous, kept])
  })

  it("deletes everything an install sent and no one else's", async () => {
    const t = makeConvexTest()
    const theirs = await submit(t, OTHER)
    const mine = await submit(t)
    await t.mutation(api.feedback.reply, { key: ME, requestId: mine, body: "More detail" })

    await t.mutation(api.feedback.deleteMine, { key: ME })

    expect(await t.query(api.feedback.mine, { key: ME })).toEqual([])
    expect((await t.query(api.feedback.mine, { key: OTHER })).map(({ _id }) => _id)).toEqual([
      theirs,
    ])
    expect(await t.run((ctx) => ctx.db.query("feedbackMessages").collect())).toEqual([])
  })

  it("deletes account feedback from other devices too, when signed in", async () => {
    const t = makeConvexTest()
    const ana = await signedIn(t, "ana-subject")
    await ana.mutation(api.feedback.submit, {
      key: OTHER,
      kind: "feature",
      body: "Sent from my other phone",
      includeAccount: true,
    })
    const anonymous = await submit(t, OTHER)

    await ana.mutation(api.feedback.deleteMine, { key: ME })

    expect(await ana.query(api.feedback.mine, { key: ME })).toEqual([])
    expect((await t.query(api.feedback.mine, { key: OTHER })).map(({ _id }) => _id)).toEqual([
      anonymous,
    ])
  })

  it("deletes long threads a few hundred messages at a time until they're gone", async () => {
    const t = makeConvexTest()
    const requestIds = [await submit(t), await submit(t)]
    await t.run(async (ctx) => {
      for (const requestId of requestIds)
        for (let i = 0; i < 300; i++)
          await ctx.db.insert("feedbackMessages", { requestId, from: "player", body: `m${i}` })
    })

    await t.mutation(api.feedback.deleteMine, { key: ME })
    expect(await t.run((ctx) => ctx.db.query("feedbackMessages").collect())).toHaveLength(200)
    await t.finishAllScheduledFunctions(() => jest.runAllTimers())

    expect(await t.query(api.feedback.mine, { key: ME })).toEqual([])
    expect(await t.run((ctx) => ctx.db.query("feedbackMessages").collect())).toEqual([])
  })

  it("posts cards to Apollo and pulls Matthew's replies back", async () => {
    process.env.APOLLO_CLOUD_URL = "https://apollo.test/"
    process.env.APOLLO_FEEDBACK_TOKEN = "feedback-token"
    try {
      const t = makeConvexTest()
      const requestId = await submit(t)
      const calls: { url: string; init?: RequestInit }[] = []
      jest.spyOn(global, "fetch").mockImplementation(async (input, init) => {
        calls.push({ url: String(input), init })
        const body = String(input).includes("/v1/events")
          ? [
              {
                seq: 7,
                key: `scryve:${requestId}`,
                type: "action",
                actionId: "reply",
                text: "Thanks!",
              },
              { seq: 8, key: `scryve:${requestId}`, type: "pick", pick: 0, done: true },
            ]
          : {}
        return new Response(JSON.stringify(body), { status: 200 })
      })

      await t.action(internal.feedback.postApolloCard, { requestId })
      expect(calls[0]?.url).toBe("https://apollo.test/v1/cards")
      expect(calls[0]?.init?.headers).toMatchObject({ Authorization: "Bearer feedback-token" })
      expect(JSON.parse(String(calls[0]?.init?.body))).toMatchObject({
        source: "feedback",
        key: `scryve:${requestId}`,
      })

      await t.action(internal.feedback.pullApollo, {})
      expect(calls[1]?.url).toBe("https://apollo.test/v1/events?after=0&source=feedback")
      expect(await t.query(internal.feedback.apolloCursor, {})).toBe(8)
      expect((await t.query(api.feedback.thread, { key: ME, requestId }))?.messages).toMatchObject([
        { from: "team", body: "Thanks!" },
      ])
    } finally {
      delete process.env.APOLLO_CLOUD_URL
      delete process.env.APOLLO_FEEDBACK_TOKEN
      jest.restoreAllMocks()
    }
  })

  it("pulls Matthew's replies as soon as Apollo's hook calls", async () => {
    process.env.APOLLO_CLOUD_URL = "https://apollo.test"
    process.env.APOLLO_FEEDBACK_TOKEN = "feedback-token"
    process.env.APOLLO_HOOK_SECRET = "hook-secret"
    try {
      const t = makeConvexTest()
      const urls: string[] = []
      jest.spyOn(global, "fetch").mockImplementation(async (input) => {
        urls.push(String(input))
        return new Response("[]", { status: 200 })
      })
      const nudge = (secret: string) =>
        t.fetch("/apollo/events", {
          method: "POST",
          headers: { authorization: `Bearer ${secret}` },
          body: JSON.stringify({ source: "feedback" }),
        })

      expect((await nudge("wrong")).status).toBe(401)
      expect((await nudge("hook-secret")).status).toBe(204)
      await t.finishAllScheduledFunctions(() => jest.runAllTimers())
      expect(urls).toEqual(["https://apollo.test/v1/events?after=0&source=feedback"])
    } finally {
      delete process.env.APOLLO_CLOUD_URL
      delete process.env.APOLLO_FEEDBACK_TOKEN
      delete process.env.APOLLO_HOOK_SECRET
      jest.restoreAllMocks()
    }
  })

  it("holds each player turn for Rakazo until the bridge delivers that turn", async () => {
    process.env.RAKAZO_BRIDGE_SECRET = "bridge-secret"
    try {
      const t = makeConvexTest()
      const pending = () => t.query(api.feedback.rakazoPending, { secret: "bridge-secret" })
      await expect(t.query(api.feedback.rakazoPending, { secret: "wrong" })).rejects.toThrow(
        "Unauthorized",
      )

      const requestId = await submit(t)
      const [first] = await pending()
      expect(first).toMatchObject({ requestId, turn: "request", title: "Idea: Sync timers" })

      await t.mutation(api.feedback.reply, { key: ME, requestId, body: "Also on web please" })
      await t.mutation(api.feedback.rakazoDelivered, {
        secret: "bridge-secret",
        requestId,
        turn: first!.turn,
      })
      const [second] = await pending()
      expect(second?.turn).not.toBe("request")
      expect(second?.thread.at(-1)).toEqual({ from: "player", body: "Also on web please" })

      await t.mutation(api.feedback.rakazoDelivered, {
        secret: "bridge-secret",
        requestId,
        turn: second!.turn,
      })
      expect(await pending()).toEqual([])
    } finally {
      delete process.env.RAKAZO_BRIDGE_SECRET
    }
  })

  it("takes Rakazo's approved replies and issue links over HTTP", async () => {
    process.env.RAKAZO_BRIDGE_SECRET = "bridge-secret"
    process.env.RAKAZO_REPLY_TOKEN = "reply-token"
    try {
      const t = makeConvexTest()
      const requestId = await submit(t)
      const send = (body: object, token = "reply-token") =>
        t.fetch("/rakazo/feedback", {
          method: "POST",
          headers: { authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        })

      expect((await send({ requestId, action: "reply", text: "Hi" }, "wrong")).status).toBe(401)
      expect((await send({ requestId, action: "archive", text: "x" })).status).toBe(400)
      expect((await send({ requestId: "nope", action: "reply", text: "Hi" })).status).toBe(404)
      expect((await send({ requestId, action: "link_issue", text: "soon" })).status).toBe(422)
      expect((await send({ requestId, action: "link_issue", text: "#42" })).status).toBe(200)
      expect((await send({ requestId, action: "reply", text: "Shipping Friday." })).status).toBe(
        200,
      )

      const thread = await t.query(api.feedback.thread, { key: ME, requestId })
      expect(thread?.messages).toMatchObject([
        { from: "team", body: "We're tracking this idea. We'll tell you here when it ships." },
        { from: "team", body: "Shipping Friday." },
      ])
      expect(await t.run(async (ctx) => (await ctx.db.get(requestId))?.issue)).toBe(42)
      expect(await t.query(api.feedback.rakazoPending, { secret: "bridge-secret" })).toHaveLength(1)
    } finally {
      delete process.env.RAKAZO_BRIDGE_SECRET
      delete process.env.RAKAZO_REPLY_TOKEN
    }
  })

  it("exposes feedback replies and issue linking over Streamable HTTP MCP for Rakazo", async () => {
    process.env.RAKAZO_REPLY_TOKEN = "reply-token"
    try {
      const t = makeConvexTest()
      const requestId = await submit(t)
      const mcp = (body: object, token = "reply-token") =>
        t.fetch("/rakazo/mcp", {
          method: "POST",
          headers: { "authorization": `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify(body),
        })

      expect((await mcp({ jsonrpc: "2.0", id: 1, method: "ping" }, "wrong")).status).toBe(401)
      expect((await mcp({ jsonrpc: "2.0", id: null, method: "ping" })).status).toBe(400)
      expect((await mcp({ jsonrpc: "2.0", id: 1.5, method: "ping" })).status).toBe(400)
      expect(
        (
          await t.fetch("/rakazo/mcp", {
            method: "POST",
            headers: {
              "authorization": "Bearer reply-token",
              "content-type": "application/json",
              "origin": "https://evil.test",
            },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
          })
        ).status,
      ).toBe(403)
      expect(
        (
          await mcp({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-03-26" },
          })
        ).status,
      ).toBe(200)
      expect((await mcp({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202)
      expect(
        await (
          await mcp([
            { jsonrpc: "2.0", id: 9, method: "ping" },
            { jsonrpc: "2.0", method: "notifications/initialized" },
          ])
        ).json(),
      ).toEqual([{ jsonrpc: "2.0", id: 9, result: {} }])

      const listed = await (await mcp({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()
      expect(listed.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
        "reply_to_player_feedback",
        "link_feedback_issue",
      ])
      expect(listed.result.tools[0].inputSchema.properties.body.maxLength).toBe(2000)

      const tooLong = await (
        await mcp({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "reply_to_player_feedback",
            arguments: { requestId, body: "x".repeat(2001) },
          },
        })
      ).json()
      expect(tooLong.result.isError).toBe(true)

      const linked = await (
        await mcp({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "link_feedback_issue",
            arguments: { requestId, issueNumber: "#99" },
          },
        })
      ).json()
      expect(linked.result.isError).toBeUndefined()

      const replied = await (
        await mcp({
          jsonrpc: "2.0",
          id: 5,
          method: "tools/call",
          params: {
            name: "reply_to_player_feedback",
            arguments: { requestId, body: "Fix is queued!" },
          },
        })
      ).json()
      expect(replied.result.isError).toBeUndefined()

      const thread = await t.query(api.feedback.thread, { key: ME, requestId })
      expect(thread?.messages).toMatchObject([
        { from: "team", body: "We're tracking this idea. We'll tell you here when it ships." },
        { from: "team", body: "Fix is queued!" },
      ])
      expect(await t.run(async (ctx) => (await ctx.db.get(requestId))?.issue)).toBe(99)
    } finally {
      delete process.env.RAKAZO_REPLY_TOKEN
    }
  })

  it("reopens an archived card when the player replies", async () => {
    process.env.APOLLO_CLOUD_URL = "https://apollo.test"
    process.env.APOLLO_FEEDBACK_TOKEN = "feedback-token"
    try {
      const t = makeConvexTest()
      const bodies: { reopen?: boolean }[] = []
      jest.spyOn(global, "fetch").mockImplementation(async (_, init) => {
        bodies.push(JSON.parse(String(init?.body)))
        return new Response("{}", { status: 200 })
      })
      const requestId = await submit(t)
      await t.mutation(api.feedback.reply, { key: ME, requestId, body: "Still broken" })
      await t.finishAllScheduledFunctions(() => jest.runAllTimers())
      expect(bodies.map((body) => body.reopen)).toEqual([undefined, true])
    } finally {
      delete process.env.APOLLO_CLOUD_URL
      delete process.env.APOLLO_FEEDBACK_TOKEN
      jest.restoreAllMocks()
    }
  })

  it("links a bug's Sentry report on its Apollo card", async () => {
    const t = makeConvexTest()
    const requestId = await t.mutation(api.feedback.submit, {
      key: ME,
      kind: "bug",
      body: "Crash on launch",
      includeAccount: false,
      sentryEventId: "0123456789abcdef0123456789abcdef",
    })
    const input = await t.query(internal.feedback.apolloCardInput, { requestId })
    expect(feedbackCard(input!).actions).toContainEqual({
      id: "sentry",
      label: "Sentry",
      url: "https://matthew-chisolm.sentry.io/issues/?query=0123456789abcdef0123456789abcdef",
      repeat: true,
    })
  })

  it("shows a report's update and commit on its card and in the issue it files", async () => {
    const t = makeConvexTest()
    const updateId = "019a1b2c-3d4e-7f50-8a6b-7c8d9e0f1a2b"
    const commit = "0123456789abcdef0123456789abcdef01234567"
    const report = async (build: { updateId?: string; commit?: string }) => {
      const requestId = await t.mutation(api.feedback.submit, {
        key: ME,
        kind: "bug",
        body: "Numbers look weird",
        includeAccount: false,
        platform: "ios",
        ...build,
      })
      return feedbackCard((await t.query(internal.feedback.apolloCardInput, { requestId }))!)
    }
    const card = await report({ updateId, commit })
    expect(card.meta).toMatchObject({ update: "019a1b2c · 0123456" })
    const action = card.actions.find(({ id }) => id === "file_issue")
    const url = action && "url" in action ? action.url : ""
    expect(new URL(url).searchParams.get("body")).toContain(
      `Update: ${updateId}\nCommit: ${commit}\n`,
    )
    expect((await report({ commit })).meta).toMatchObject({ update: "bundled · 0123456" })
    expect((await report({})).meta).not.toHaveProperty("update")
  })

  it("links an issue from Matthew's reply, ignoring anything but a number", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    const issue = () => t.run(async (ctx) => (await ctx.db.get(requestId))?.issue ?? null)
    await apollo(t, requestId, "link_issue", "soon")
    await apollo(t, requestId, "link_issue", "#0")
    expect(await issue()).toBeNull()
    await apollo(t, requestId, "link_issue", " #123 ")
    expect(await issue()).toBe(123)
    await apollo(t, requestId, "link_issue", "124")
    expect(await issue()).toBe(124)
  })

  it("tells the player once that their report is tracked, on the first link", async () => {
    const t = makeConvexTest()
    const requestId = await submit(t)
    await apollo(t, requestId, "link_issue", "#123")
    await apollo(t, requestId, "link_issue", "#124")
    const thread = await t.query(api.feedback.thread, { key: ME, requestId })
    expect(thread?.messages.map(({ from, body }) => ({ from, body }))).toEqual([
      { from: "team", body: "We're tracking this idea. We'll tell you here when it ships." },
    ])
    expect(thread?.request.unread).toBe(true)
  })

  it("gives installed apps and Rakazo a kind when the player chose none", async () => {
    const t = makeConvexTest()
    const requestId = await t.mutation(api.feedback.submit, {
      key: ME,
      body: "Timer drifts",
      includeAccount: false,
    })
    expect(await t.query(api.feedback.mine, { key: ME })).toMatchObject([{ kind: "feature" }])
    const request = (await t.run((ctx) => ctx.db.get(requestId)))!
    expect(rakazoItem({ request, messages: [] })).toMatchObject({
      kind: "feature",
      title: "Message: Timer drifts",
    })
  })

  it("tells automated updates apart from written replies", async () => {
    const t = makeConvexTest()
    const requestId = await t.mutation(api.feedback.submit, {
      key: ME,
      body: "Timer drifts",
      includeAccount: false,
      platform: "web",
    })
    const status = async () => (await t.query(api.feedback.mine, { key: ME }))[0]?.status
    expect(await status()).toBe("sent")
    await apollo(t, requestId, "link_issue", "12")
    expect(await status()).toBe("tracked")
    await apollo(t, requestId, "reply", "Which phone?")
    expect(await status()).toBe("replied")
    await t.mutation(api.feedback.reply, { key: ME, requestId, body: "Pixel" })
    expect(await status()).toBe("tracked")
    await t.mutation(internal.feedback.shipFixes, {
      commit: "c".repeat(40),
      runtimes: {},
      issues: [12],
    })
    expect(await status()).toBe("fixed")
    await t.run(async (ctx) => {
      await ctx.db.patch(requestId, { repliedLast: undefined })
      await ctx.db.insert("feedbackMessages", {
        requestId,
        from: "team",
        body: "We fixed this bug 🐞 😁 Restart Scryve to update.",
      })
    })
    expect(await status()).toBe("fixed")
    const thread = await t.query(api.feedback.thread, { key: ME, requestId })
    expect(thread?.messages.map(({ auto }) => auto)).toEqual([
      "tracked",
      undefined,
      undefined,
      "fixed",
      "fixed",
    ])
    await t.run((ctx) =>
      ctx.db.insert("feedbackMessages", { requestId, from: "team", body: "Is it gone now?" }),
    )
    expect(await status()).toBe("replied")
  })

  it("marks only unfixed requests linked to a shipped issue as fixed", async () => {
    const t = makeConvexTest()
    const [fixed, linked, other, unlinked] = [
      await submit(t),
      await submit(t),
      await submit(t),
      await submit(t),
    ]
    const earlier = { commit: "old", at: 1, runtimes: {} }
    await t.run(async (ctx) => {
      await ctx.db.patch(fixed, { issue: 7, fixedIn: earlier })
      await ctx.db.patch(linked, { issue: 7 })
      await ctx.db.patch(other, { issue: 8 })
    })
    await t.mutation(internal.feedback.shipFixes, {
      commit: "abcdef1234",
      issues: [7, 9],
      runtimes: { ios: "rt-1" },
    })
    const fixedIn = await t.run(async (ctx) =>
      Promise.all(
        [fixed, linked, other, unlinked].map(async (id) => (await ctx.db.get(id))?.fixedIn ?? null),
      ),
    )
    expect(fixedIn).toEqual([
      earlier,
      { commit: "abcdef1234", at: expect.any(Number), runtimes: { ios: "rt-1" } },
      null,
      null,
    ])
  })

  describe("telling players a fix shipped", () => {
    const ship = (t: ConvexTestHarness, runtimes: { ios?: string }) =>
      t.mutation(internal.feedback.shipFixes, { commit: "abcdef1234", issues: [7], runtimes })
    const setup = async (
      t: ConvexTestHarness,
      patch: { kind?: "bug"; runtimeVersion?: string },
    ) => {
      const requestId = await submit(t)
      await t.run((ctx) => ctx.db.patch(requestId, { issue: 7, ...patch }))
      return requestId
    }
    const told = (t: ConvexTestHarness, requestId: Id<"feedbackRequests">) =>
      t.run(async (ctx) => {
        const messages = await ctx.db
          .query("feedbackMessages")
          .withIndex("by_request", (q) => q.eq("requestId", requestId))
          .collect()
        const request = await ctx.db.get(requestId)
        return { messages: messages.map(({ body }) => body), awaiting: request?.awaitingStore }
      })
    const live = async (t: ConvexTestHarness, runtimeVersion: string, commitAt?: number) => {
      await t.mutation(internal.storeReleases.setLive, {
        platform: "ios",
        version: "0.3.0",
        runtimeVersion,
        ...(commitAt === undefined ? {} : { commitAt }),
      })
      await t.finishAllScheduledFunctions(() => jest.runAllTimers())
    }

    it("tells the player at promote when their build loads the update", async () => {
      const t = makeConvexTest()
      const requestId = await setup(t, { kind: "bug", runtimeVersion: "rt-1" })
      await ship(t, { ios: "rt-1" })
      expect(await told(t, requestId)).toEqual({
        messages: ["We fixed this bug 🐞 😁 Restart Scryve to update."],
        awaiting: undefined,
      })
      expect(await t.query(api.feedback.mine, { key: ME })).toMatchObject([{ unread: true }])
    })

    it("waits for the store build that loads the fix, then tells the player", async () => {
      const t = makeConvexTest()
      const requestId = await setup(t, { runtimeVersion: "rt-0" })
      await live(t, "rt-0")
      await ship(t, { ios: "rt-1" })
      expect(await told(t, requestId)).toEqual({ messages: [], awaiting: "ios" })
      await live(t, "rt-1")
      expect(await told(t, requestId)).toEqual({
        messages: ["We added this feature! 🎉 Update Scryve from the App Store."],
        awaiting: undefined,
      })
      const android = await submit(t)
      await t.run((ctx) =>
        ctx.db.patch(android, { issue: 8, platform: "android", runtimeVersion: "rt-a0" }),
      )
      await t.mutation(internal.storeReleases.setLive, {
        platform: "android",
        version: "0.3.0",
        runtimeVersion: "rt-a1",
      })
      await t.finishAllScheduledFunctions(() => jest.runAllTimers())
      await t.mutation(internal.feedback.shipFixes, {
        commit: "abcdef1234",
        issues: [8],
        runtimes: { android: "rt-a1" },
      })
      expect((await told(t, android)).messages).toEqual([
        "We added this feature! 🎉 Update Scryve from Google Play.",
      ])
    })

    it("counts a store build tagged after the promote, but not one tagged before", async () => {
      const t = makeConvexTest()
      const requestId = await setup(t, { runtimeVersion: "rt-0" })
      await ship(t, { ios: "rt-1" })
      const at = await t.run(async (ctx) => (await ctx.db.get(requestId))!.fixedIn!.at)
      await live(t, "rt-2", at - 1)
      expect((await told(t, requestId)).awaiting).toBe("ios")
      await live(t, "rt-2", at)
      expect((await told(t, requestId)).messages).toHaveLength(1)
    })

    it("tells every waiting player, past one page", async () => {
      const t = makeConvexTest()
      const fixedIn = { commit: "abcdef1234", at: 1, runtimes: { ios: "rt-1" } }
      await t.run(async (ctx) => {
        for (let n = 0; n < 101; n++)
          await ctx.db.insert("feedbackRequests", {
            kind: "bug",
            body: "Crash",
            senderHash: "h",
            platform: "ios",
            runtimeVersion: "rt-0",
            fixedIn,
            awaitingStore: "ios",
            unread: false,
            updatedAt: 0,
          })
      })
      await live(t, "rt-1")
      const waiting = await t.run((ctx) =>
        ctx.db
          .query("feedbackRequests")
          .withIndex("by_awaiting_store", (q) => q.eq("awaitingStore", "ios"))
          .collect(),
      )
      expect(waiting).toEqual([])
    })

    it("covers both ways when the player's runtime is unknown", async () => {
      const t = makeConvexTest()
      const requestId = await setup(t, {})
      await live(t, "rt-1")
      await ship(t, { ios: "rt-1" })
      expect((await told(t, requestId)).messages).toEqual([
        "We added this feature! 🎉 Restart Scryve to update. Still not there? Update from the App Store.",
      ])
    })
  })

  it("caps sends across every install, not just each one", async () => {
    const t = makeConvexTest()
    const sender = (n: number) => String(n).padStart(64, "d")
    for (let n = 0; n < 200; n++) await submit(t, sender(n))
    await expect(submit(t, sender(200))).rejects.toThrow("Try again in")
  })

  it("rejects keys that aren't long random strings", async () => {
    const t = makeConvexTest()
    await expect(submit(t, "short")).rejects.toThrow("Invalid feedback key")
  })
})

describe("feedbackCard", () => {
  const request = {
    _id: "r1" as Id<"feedbackRequests">,
    _creationTime: 0,
    kind: "feature" as const,
    body: "See https://evil.test/x\nLike ftp://files.test",
    senderHash: "h",
    unread: false,
    updatedAt: 0,
  }
  const message = (from: "player" | "team", body: string) => ({
    _id: "m" as Id<"feedbackMessages">,
    _creationTime: 0,
    requestId: request._id,
    from,
    body,
  })

  it("asks for Matthew while the player spoke last, titled by the first line", () => {
    const card = feedbackCard({ request, messages: [message("player", "http://a.test")] })
    expect(card).toMatchObject({
      key: "scryve:r1",
      kind: "approval",
      phase: "player:m",
      title: "Idea: See https://evil.test/x",
      pushText: "Player replied",
      meta: { from: "Anonymous" },
    })
    expect(card.body).toBe(`${request.body}\n\nPlayer: http://a.test`)
    expect(card.actions.map(({ id }) => id)).toEqual([
      "reply",
      "file_issue",
      "link_issue",
      "archive",
    ])
  })

  it("pushes a generic line for a new request, never the player's text", () => {
    expect(feedbackCard({ request, messages: [] }).pushText).toBe("New idea")
    expect(feedbackCard({ request: { ...request, kind: "bug" }, messages: [] }).pushText).toBe(
      "New bug report",
    )
  })

  it("files the card under updates once the team replied, keeping the phase", () => {
    const card = feedbackCard({
      request,
      messages: [message("player", "hi"), message("team", "done")],
    })
    expect(card).toMatchObject({ kind: "update", phase: "player:m" })
  })

  it("files a new issue without the player's words", () => {
    const card = feedbackCard({
      request: { ...request, kind: "bug", body: `Crash: 50% & "more"…\n${"x".repeat(1500)}` },
      messages: [],
    })
    const action = card.actions.find(({ id }) => id === "file_issue")
    const url = action && "url" in action ? action.url : ""
    expect(url.startsWith("https://github.com/HashingSeeds/scryve/issues/new?")).toBe(true)
    expect(new URL(url).href).toBe(url)
    expect(new URL(url).searchParams.get("labels")).toBe("bug")
    expect(new URL(url).searchParams.get("title")).toBe("Bug: ")
    expect(new URL(url).searchParams.get("body")).toMatch(/^<!--.*-->\n\nFeedback: r1$/)
    expect(url).not.toContain("Crash")
  })

  it("links the issue once Matthew names it", () => {
    const card = feedbackCard({ request: { ...request, issue: 123 }, messages: [] })
    expect(card.meta).toMatchObject({ issue: "#123" })
    expect(card.actions.map(({ id }) => id)).toEqual(["reply", "issue", "link_issue", "archive"])
    expect(card.actions[1]).toMatchObject({
      label: "#123",
      url: "https://github.com/HashingSeeds/scryve/issues/123",
    })
  })

  it("drops the oldest text first so the newest reply always shows", () => {
    const card = feedbackCard({
      request: { ...request, body: "a".repeat(2000) },
      messages: [message("player", "b".repeat(1990)), message("player", "newest")],
    })
    expect(card.body.length).toBeLessThanOrEqual(4000)
    expect(card.body.endsWith("Player: newest")).toBe(true)
  })

  describe("a shipped fix", () => {
    const fixedIn = { commit: "abcdef1234", at: 10, runtimes: { ios: "rt-1" } }
    const fixed = (patch: { awaitingStore?: "ios"; runtimeVersion?: string }, from = "team") =>
      feedbackCard({
        request: { ...request, platform: "ios", issue: 7, fixedIn, ...patch },
        messages: [
          { ...message(from === "team" ? "team" : "player", "Fixed!"), _creationTime: 11 },
        ],
      })

    it("shows where the fix stands and pushes when the player is told", () => {
      const waiting = fixed({ awaitingStore: "ios", runtimeVersion: "rt-0" })
      expect(waiting).toMatchObject({
        kind: "update",
        pushText: "Fix waiting on the store",
        meta: { fixed: "abcdef1 · waiting on App Store" },
      })
      const store = fixed({ runtimeVersion: "rt-0" })
      expect(store).toMatchObject({
        pushText: "Fix shipped, player told",
        meta: { fixed: "abcdef1 · App Store" },
      })
      expect(store.phase).not.toBe(waiting.phase)
      expect(store.phase.length).toBeLessThanOrEqual(40)
      expect(fixed({ runtimeVersion: "rt-1" }).meta).toMatchObject({ fixed: "abcdef1 · update" })
      const repliedWhileWaiting = feedbackCard({
        request: { ...request, platform: "ios", issue: 7, fixedIn, runtimeVersion: "rt-0" },
        messages: [
          { ...message("player", "Any news?"), _creationTime: 11 },
          { ...message("team", "We fixed this bug"), _creationTime: 12 },
        ],
      })
      expect(repliedWhileWaiting.pushText).toBe("Fix shipped, player told")
    })
  })
})
