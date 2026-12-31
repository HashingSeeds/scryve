import { validateClerkIssuerDomain, validateMcpResourceUrl } from "./authConfig"

describe("Convex Clerk issuer configuration", () => {
  it("accepts an exact HTTPS origin", () => {
    expect(validateClerkIssuerDomain("https://example.clerk.accounts.dev")).toBe(
      "https://example.clerk.accounts.dev",
    )
  })

  it.each([
    undefined,
    "http://example.clerk.accounts.dev",
    "https://example.clerk.accounts.dev/extra",
    "https://example.clerk.accounts.dev?tenant=bad",
    "https://user:pass@example.clerk.accounts.dev",
  ])("rejects unsafe or imprecise issuer value %s", (value) => {
    expect(() => validateClerkIssuerDomain(value)).toThrow("CLERK_FRONTEND_API_URL")
  })
})

describe("MCP resource URL configuration", () => {
  it("accepts an exact HTTPS URL", () => {
    expect(validateMcpResourceUrl("https://example.convex.site/mcp")).toBe(
      "https://example.convex.site/mcp",
    )
  })

  it.each([
    undefined,
    "http://example.convex.site/mcp",
    "https://example.convex.site/mcp?x=1",
    "https://example.convex.site/mcp#frag",
    "https://user:pass@example.convex.site/mcp",
  ])("rejects unsafe or imprecise resource URL %s", (value) => {
    expect(() => validateMcpResourceUrl(value)).toThrow("CLERK_MCP_RESOURCE_URL")
  })
})
