import { FEEDBACK_LIMITS } from "./feedback"

const DEFAULT_PROTOCOL_VERSION = "2025-03-26"
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
])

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
      "Link a Scryve feedback request to a GitHub issue number (e.g. #123). On the first link, immediately sends the player a tracking message and push notification; Scryve also notifies them when the fix ships.",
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

type JsonRpcId = string | number
type JsonRpcPayload = {
  jsonrpc: "2.0"
  id: JsonRpcId | null
  result?: unknown
  error?: { code: number; message: string }
}
type AnswerResult = "ok" | "ignored" | "not_found"

const isValidId = (value: unknown): value is JsonRpcId =>
  typeof value === "string" || (typeof value === "number" && Number.isInteger(value))

const rpcResult = (id: JsonRpcId, result: unknown): JsonRpcPayload => ({
  jsonrpc: "2.0",
  id,
  result,
})

const rpcError = (id: JsonRpcId | null, code: number, message: string): JsonRpcPayload => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
})

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

async function handleOneMessage(
  raw: unknown,
  runAnswer: (args: {
    requestId: string
    action: "reply" | "link_issue"
    text: string
  }) => Promise<AnswerResult>,
): Promise<JsonRpcPayload | null> {
  const message = asRecord(raw)
  if (!message) return rpcError(null, -32600, "Invalid JSON-RPC request")
  const hasId = Object.prototype.hasOwnProperty.call(message, "id")
  if (hasId && !isValidId(message.id)) {
    return rpcError(null, -32600, "JSON-RPC id must be a string or integer")
  }
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(
      hasId && isValidId(message.id) ? message.id : null,
      -32600,
      "Invalid JSON-RPC request",
    )
  }
  if (!hasId) return null

  const id = message.id as JsonRpcId
  const params = asRecord(message.params)

  switch (message.method) {
    case "initialize": {
      const requested =
        typeof params?.protocolVersion === "string" ? params.protocolVersion : undefined
      const protocolVersion =
        requested && SUPPORTED_PROTOCOL_VERSIONS.has(requested)
          ? requested
          : DEFAULT_PROTOCOL_VERSION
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

export async function handleFeedbackMcp(
  request: Request,
  runAnswer: (args: {
    requestId: string
    action: "reply" | "link_issue"
    text: string
  }) => Promise<AnswerResult>,
): Promise<Response> {
  if (request.headers.get("origin")) return new Response("Forbidden", { status: 403 })
  if (request.method === "DELETE") return new Response(null, { status: 204 })
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "POST, DELETE" } })
  }

  const versionHeader = request.headers.get("mcp-protocol-version")
  if (versionHeader && !SUPPORTED_PROTOCOL_VERSIONS.has(versionHeader)) {
    return Response.json(
      rpcError(null, -32600, `Unsupported MCP-Protocol-Version: ${versionHeader}`),
      { status: 400 },
    )
  }

  let parsed: unknown
  try {
    parsed = await request.json()
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 })
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0)
      return Response.json(rpcError(null, -32600, "Empty JSON-RPC batch"), { status: 400 })
    const responses: JsonRpcPayload[] = []
    for (const item of parsed) {
      const reply = await handleOneMessage(item, runAnswer)
      if (reply) responses.push(reply)
    }
    return responses.length === 0 ? new Response(null, { status: 202 }) : Response.json(responses)
  }

  const reply = await handleOneMessage(parsed, runAnswer)
  if (!reply) return new Response(null, { status: 202 })
  return Response.json(reply, { status: reply.error?.code === -32600 ? 400 : 200 })
}
