export function validateClerkIssuerDomain(value: string | undefined) {
  const guidance =
    "Set CLERK_FRONTEND_API_URL to the exact HTTPS Clerk issuer origin, for example https://example.clerk.accounts.dev"
  if (!value) throw new Error(`CLERK_FRONTEND_API_URL is missing. ${guidance}`)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`CLERK_FRONTEND_API_URL is invalid. ${guidance}`)
  }
  if (
    parsed.protocol !== "https:" ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.pathname !== "/" ||
    parsed.search ||
    parsed.hash ||
    value !== parsed.origin
  )
    throw new Error(`CLERK_FRONTEND_API_URL must be an exact HTTPS origin. ${guidance}`)
  return parsed.origin
}

// why: Clerk puts this URL in the OAuth access token's `aud`, so Convex only accepts tokens issued for the MCP server.
export function validateMcpResourceUrl(value: string | undefined) {
  const guidance =
    "Set CLERK_MCP_RESOURCE_URL to the exact HTTPS MCP resource URL, for example https://example.convex.site/mcp"
  if (!value) throw new Error(`CLERK_MCP_RESOURCE_URL is missing. ${guidance}`)
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error(`CLERK_MCP_RESOURCE_URL is invalid. ${guidance}`)
  }
  if (
    parsed.protocol !== "https:" ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    value !== parsed.href
  )
    throw new Error(`CLERK_MCP_RESOURCE_URL must be an exact HTTPS URL. ${guidance}`)
  return value
}
