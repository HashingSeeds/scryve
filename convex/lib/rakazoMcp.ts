import { FEEDBACK_LIMITS } from "./feedback"
import { handleMcp, McpInvalidParams, mcpText, type McpTool } from "./mcp"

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
] as const satisfies readonly McpTool[]

type AnswerResult = "ok" | "ignored" | "not_found"

export async function handleFeedbackMcp(
  request: Request,
  runAnswer: (args: {
    requestId: string
    action: "reply" | "link_issue"
    text: string
  }) => Promise<AnswerResult>,
): Promise<Response> {
  return await handleMcp(request, {
    serverInfo: { name: "scryve-feedback", version: "1.0.0" },
    tools: SCRYVE_FEEDBACK_MCP_TOOLS,
    callTool: async (name, args) => {
      if (name === "reply_to_player_feedback") {
        if (typeof args.requestId !== "string" || typeof args.body !== "string")
          throw new McpInvalidParams("requestId and body must be strings")
        const trimmed = args.body.trim()
        if (!trimmed) return mcpText("Reply body cannot be empty.", true)
        if (trimmed.length > FEEDBACK_LIMITS.message) {
          return mcpText(
            `Reply must be at most ${FEEDBACK_LIMITS.message} characters (got ${trimmed.length}).`,
            true,
          )
        }
        const outcome = await runAnswer({
          requestId: args.requestId,
          action: "reply",
          text: trimmed,
        })
        if (outcome === "not_found")
          return mcpText(`Feedback request ${args.requestId} was not found.`, true)
        if (outcome === "ignored")
          return mcpText("Reply was rejected because the text was empty.", true)
        return mcpText(`Sent reply to feedback request ${args.requestId}.`)
      }
      if (name === "link_feedback_issue") {
        if (typeof args.requestId !== "string" || typeof args.issueNumber !== "string")
          throw new McpInvalidParams("requestId and issueNumber must be strings")
        const outcome = await runAnswer({
          requestId: args.requestId,
          action: "link_issue",
          text: args.issueNumber,
        })
        if (outcome === "not_found")
          return mcpText(`Feedback request ${args.requestId} was not found.`, true)
        if (outcome === "ignored") {
          return mcpText(
            `Invalid issue number "${args.issueNumber}". Send a number like #123.`,
            true,
          )
        }
        return mcpText(`Linked ${args.issueNumber} to feedback request ${args.requestId}.`)
      }
      throw new McpInvalidParams(`Unknown tool: ${name}`)
    },
  })
}
