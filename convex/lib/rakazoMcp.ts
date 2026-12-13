import { FEEDBACK_LIMITS } from "./feedback"

const PROTOCOL_VERSION = "2025-03-26"

export const SCRYVE_FEEDBACK_MCP_TOOLS = [
  {
    name: "reply_to_player_feedback",
    description: "Send a team reply to a Scryve player's in-app feedback thread.",
    annotations: { title: "Scryve feedback", readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          minLength: 1,
          readOnly: true,
          description: "Scryve feedback request ID",
        },
        body: {
          type: "string",
          minLength: 1,
          maxLength: FEEDBACK_LIMITS.message,
          description: `Reply shown to the player in Scryve (max ${FEEDBACK_LIMITS.message} characters)`,
        },
      },
      required: ["requestId", "body"],
    },
  },
  {
    name: "link_feedback_issue",
    description:
      "Link a Scryve feedback request to a GitHub issue number (e.g. #123). Scryve notifies the player when the fix ships.",
    annotations: { title: "Link Scryve issue", readOnlyHint: false },
    inputSchema: {
      type: "object",
      properties: {
        requestId: {
          type: "string",
          minLength: 1,
          description: "Scryve feedback request ID",
        },
        issueNumber: {
          type: "string",
          minLength: 1,
          description: "GitHub issue number such as #123",
        },
      },
      required: ["requestId", "issueNumber"],
    },
  },
] as const

type JsonRpcId = string | number | null
type AnswerResult = "ok" | "ignored" | "not_found"

const rpcResult = (id: JsonRpcId, result: unknown) => Response.json({ jsonrpc: "2.0", id, result })

const rpcError = (id: JsonRpcId, code: number, message: string, status = 200) =>
  Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status })

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

export async function handleFeedbackMcp(
  request: Request,
  runAnswer: (args: {
    requestId: string
    action: "reply" | "link_issue"
    text: string
  }) => Promise<AnswerResult>,
): Promise<Response> {
  if (request.method === "DELETE") return new Response(null, { status: 204 })
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST, DELETE" } })
  }

  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    return rpcError(null, -32700, "Parse error", 400)
  }
  const message = asRecord(parsed)
  if (!message || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    const id =
      typeof message?.id === "string" || typeof message?.id === "number" ? message.id : null
    return rpcError(id, -32600, "Invalid JSON-RPC request", 400)
  }

  if (message.id === undefined) return new Response(null, { status: 202 })
  const id: JsonRpcId =
    typeof message.id === "string" || typeof message.id === "number" ? message.id : null
  const params = asRecord(message.params)

  switch (message.method) {
    case "initialize": {
      const protocolVersion =
        typeof params?.protocolVersion === "string" ? params.protocolVersion : PROTOCOL_VERSION
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "scryve-feedback", version: "1.0.0" },
      })
    }
    case "ping":
      return rpcResult(id, {})
    case "tools/list":
      return rpcResult(id, { tools: SCRYVE_FEEDBACK_MCP_TOOLS })
    case "tools/call": {
      const name = params?.name
      const args = asRecord(params?.arguments)
      if (typeof name !== "string" || !args) {
        return rpcError(id, -32602, "tools/call requires name and arguments object")
      }
      if (name === "reply_to_player_feedback") {
        if (typeof args.requestId !== "string" || typeof args.body !== "string") {
          return rpcError(id, -32602, "requestId and body must be strings")
        }
        const trimmed = args.body.trim()
        if (!trimmed) {
          return rpcResult(id, {
            content: [{ type: "text", text: "Reply body cannot be empty." }],
            isError: true,
          })
        }
        if (trimmed.length > FEEDBACK_LIMITS.message) {
          return rpcResult(id, {
            content: [
              {
                type: "text",
                text: `Reply must be at most ${FEEDBACK_LIMITS.message} characters (got ${trimmed.length}).`,
              },
            ],
            isError: true,
          })
        }
        const outcome = await runAnswer({
          requestId: args.requestId,
          action: "reply",
          text: trimmed,
        })
        if (outcome === "not_found") {
          return rpcResult(id, {
            content: [{ type: "text", text: `Feedback request ${args.requestId} was not found.` }],
            isError: true,
          })
        }
        if (outcome === "ignored") {
          return rpcResult(id, {
            content: [{ type: "text", text: "Reply was rejected because the text was empty." }],
            isError: true,
          })
        }
        return rpcResult(id, {
          content: [{ type: "text", text: `Sent reply to feedback request ${args.requestId}.` }],
        })
      }
      if (name === "link_feedback_issue") {
        if (typeof args.requestId !== "string" || typeof args.issueNumber !== "string") {
          return rpcError(id, -32602, "requestId and issueNumber must be strings")
        }
        const outcome = await runAnswer({
          requestId: args.requestId,
          action: "link_issue",
          text: args.issueNumber,
        })
        if (outcome === "not_found") {
          return rpcResult(id, {
            content: [{ type: "text", text: `Feedback request ${args.requestId} was not found.` }],
            isError: true,
          })
        }
        if (outcome === "ignored") {
          return rpcResult(id, {
            content: [
              {
                type: "text",
                text: `Invalid issue number "${args.issueNumber}". Send a number like #123.`,
              },
            ],
            isError: true,
          })
        }
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: `Linked ${args.issueNumber} to feedback request ${args.requestId}.`,
            },
          ],
        })
      }
      return rpcError(id, -32602, `Unknown tool: ${name}`)
    }
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}`)
  }
}
