const assert = require("node:assert/strict")
const { test } = require("node:test")

const { buildSponsors, sanitizeHttpUrl, updateReadme } = require("./sync-sponsors.cjs")

const product = (recognition) => ({
  metadata: { project: "scryve", kind: "sponsor", recognition },
})

test("builds opted-in active sponsors with safe links and name fallbacks", () => {
  const sponsors = buildSponsors([
    {
      status: "active",
      product: product("prominent"),
      customer: { name: "Billing Name" },
      custom_field_data: {
        "show-publicly": true,
        "display-name": "Fallback Store",
        "website-url": "www.SowingHope.how",
        "logo-url": "https://example.com/logo.png",
      },
    },
    {
      status: "active",
      product: product("standard"),
      customer: { name: "Billing Name Only" },
      custom_field_data: { "show-publicly": true },
    },
    {
      status: "active",
      product: product("standard"),
      customer: { name: "Hidden Person" },
      custom_field_data: { "show-publicly": false, "display-name": "Hidden Person" },
    },
    {
      status: "active",
      product: product("standard"),
      customer: { name: "Player" },
      custom_field_data: {
        "show-publicly": true,
        "display-name": "Player One",
        "github-username": "@playerone",
        "website-url": "javascript:alert(1)",
      },
    },
    {
      status: "canceled",
      product: product("standard"),
      customer: { name: "Former Sponsor" },
      custom_field_data: { "show-publicly": true, "display-name": "Former Sponsor" },
    },
    {
      status: "active",
      product: { metadata: { project: "other", kind: "sponsor", recognition: "standard" } },
      customer: { name: "Other Project" },
      custom_field_data: { "show-publicly": true, "display-name": "Other Project" },
    },
  ])

  assert.deepEqual(sponsors, {
    partners: [
      {
        name: "Fallback Store",
        url: "https://www.sowinghope.how/",
        logoUrl: "https://example.com/logo.png",
      },
    ],
    supporters: [{ name: "Player One", url: "https://github.com/playerone" }],
  })
})

test("collapses line breaks in display names", () => {
  const sponsors = buildSponsors([
    {
      status: "active",
      product: product("standard"),
      custom_field_data: { "show-publicly": true, "display-name": "  Acme\n\n**Store**  " },
    },
  ])

  assert.deepEqual(sponsors.supporters, [{ name: "Acme **Store**", url: null }])
})

test("updates only the README sponsors block and escapes names", () => {
  const readme =
    "# Scryve\n\nBefore.\n<!-- sponsors:start -->\nold\n<!-- sponsors:end -->\nAfter.\n"
  const updated = updateReadme(readme, {
    partners: [
      { name: "A & B", url: "https://example.com/?a=1&b=2", logoUrl: null },
      { name: "**Partner**", url: null, logoUrl: null },
    ],
    supporters: [
      { name: "<script>", url: null },
      { name: "**Acme**", url: null },
      { name: "**Linked**", url: "https://example.com" },
    ],
  })

  assert.match(updated, /^# Scryve\n\nBefore\.\n<!-- sponsors:start -->/)
  assert.match(updated, /<li><a href="https:\/\/example\.com\/\?a=1&amp;b=2">A &amp; B<\/a><\/li>/)
  assert.match(updated, /<li>\*\*Partner\*\*<\/li>/)
  assert.match(updated, /<li>&lt;script&gt;<\/li>/)
  assert.match(updated, /<li>\*\*Acme\*\*<\/li>/)
  assert.match(updated, /<li><a href="https:\/\/example\.com">\*\*Linked\*\*<\/a><\/li>/)
  assert.match(updated, /<!-- sponsors:end -->\nAfter\.\n$/)
  assert.equal(sanitizeHttpUrl("mailto:sponsor@example.com"), null)
})
