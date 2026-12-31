import type { AuthConfig } from "convex/server"

import { validateClerkIssuerDomain, validateMcpResourceUrl } from "./lib/authConfig"

const clerkIssuer = validateClerkIssuerDomain(process.env.CLERK_FRONTEND_API_URL)
const mcpResource = process.env.CLERK_MCP_RESOURCE_URL
  ? validateMcpResourceUrl(process.env.CLERK_MCP_RESOURCE_URL)
  : undefined

export default {
  providers: [
    {
      domain: clerkIssuer,
      applicationID: "convex",
    },
    // why: Clerk OAuth access tokens for the MCP server carry the resource URL in `aud` and use `at+jwt`, so they need customJwt rather than the OIDC entry above.
    ...(mcpResource
      ? [
          {
            type: "customJwt" as const,
            applicationID: mcpResource,
            issuer: clerkIssuer,
            jwks: `${clerkIssuer}/.well-known/jwks.json`,
            algorithm: "RS256" as const,
          },
        ]
      : []),
  ],
} satisfies AuthConfig
