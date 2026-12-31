const DEFAULT_PROTOCOL_VERSION = "2025-03-26"
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
])

export type McpTool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: { title: string; readOnlyHint: boolean }
}

export type McpToolResult = {
  content: Array<{ type: "text"; text: string }>
  isError?: boolean
}

/** why: the MCP transport maps this to JSON-RPC -32602, while other tool failures stay visible to the model as isError results. */
export class McpInvalidParams extends Error {}

export const mcpText = (text: string, isError = false): McpToolResult => ({
  content: [{ type: "text", text }],
  ...(isError ? { isError: true } : {}),
})

export const mcpJson = (value: unknown): McpToolResult => mcpText(JSON.stringify(value))

type JsonRpcId = string | number
type JsonRpcPayload = {
  jsonrpc: "2.0"
  id: JsonRpcId | null
  result?: unknown
  error?: { code: number; message: string }
}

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
  server: {
    serverInfo: { name: string; version: string }
    tools: readonly McpTool[]
    callTool: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>
  },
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
        serverInfo: server.serverInfo,
      })
    }
    case "ping":
      return rpcResult(id, {})
    case "tools/list":
      return rpcResult(id, { tools: server.tools })
    case "tools/call": {
      const name = params?.name
      const args = asRecord(params?.arguments)
      if (typeof name !== "string" || !args) {
        return rpcError(id, -32602, "tools/call requires name and arguments object")
      }
      if (!server.tools.some((tool) => tool.name === name)) {
        return rpcError(id, -32602, `Unknown tool: ${name}`)
      }
      try {
        return rpcResult(id, await server.callTool(name, args))
      } catch (error) {
        if (error instanceof McpInvalidParams) return rpcError(id, -32602, error.message)
        throw error
      }
    }
    default:
      return rpcError(id, -32601, `Method not found: ${message.method}`)
  }
}

// why: stateless JSON-RPC over Streamable HTTP so any request can be answered without session state.
export async function handleMcp(
  request: Request,
  server: {
    serverInfo: { name: string; version: string }
    tools: readonly McpTool[]
    callTool: (name: string, args: Record<string, unknown>) => Promise<McpToolResult>
  },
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
      const reply = await handleOneMessage(item, server)
      if (reply) responses.push(reply)
    }
    return responses.length === 0 ? new Response(null, { status: 202 }) : Response.json(responses)
  }

  const reply = await handleOneMessage(parsed, server)
  if (!reply) return new Response(null, { status: 202 })
  return Response.json(reply, { status: reply.error?.code === -32600 ? 400 : 200 })
}
