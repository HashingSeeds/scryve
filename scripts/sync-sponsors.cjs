const fs = require("node:fs")
const path = require("node:path")
const { URL, URLSearchParams } = require("node:url")

const README_START = "<!-- sponsors:start -->"
const README_END = "<!-- sponsors:end -->"
const SITE_URL = "https://scryve.sow.care"

/** why: sponsor fields are public on the site and README, so only http(s) links are safe. */
function sanitizeHttpUrl(raw) {
  if (typeof raw !== "string") return null
  const value = raw.trim()
  if (!value) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`
  try {
    const url = new URL(withScheme)
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null
  } catch {
    return null
  }
}

function sanitizeGithubUsername(raw) {
  if (typeof raw !== "string") return null
  const value = raw.trim().replace(/^@/, "")
  return /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(value) ? value : null
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

function buildSponsors(subscriptions) {
  const partners = []
  const supporters = []

  for (const subscription of subscriptions) {
    if (!["active", "trialing"].includes(subscription.status)) continue
    const metadata = subscription.product?.metadata
    if (metadata?.project !== "scryve" || metadata?.kind !== "sponsor") continue
    if (metadata.recognition !== "standard" && metadata.recognition !== "prominent") continue

    const fields = subscription.custom_field_data ?? {}
    if (fields["show-publicly"] !== true) continue

    const github = sanitizeGithubUsername(fields["github-username"])
    const displayName =
      (typeof fields["display-name"] === "string" ? fields["display-name"].trim() : "") ||
      (typeof subscription.customer?.name === "string" ? subscription.customer.name.trim() : "") ||
      github
    if (!displayName) continue

    const url =
      sanitizeHttpUrl(fields["website-url"]) ?? (github ? `https://github.com/${github}` : null)
    if (metadata.recognition === "prominent") {
      const logoUrl =
        sanitizeHttpUrl(fields["logo-url"]) ??
        (github ? `https://github.com/${github}.png?size=200` : null)
      partners.push({ name: displayName, url, logoUrl })
    } else {
      supporters.push({ name: displayName, url })
    }
  }

  const byName = (a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" })
  return { partners: partners.sort(byName), supporters: supporters.sort(byName) }
}

function renderReadmeSection(sponsors) {
  const lines = [
    README_START,
    "## Sponsors",
    "",
    `Support Scryve on [Polar](${SITE_URL}/sponsors): one-time or monthly.`,
  ]

  if (sponsors.partners.length) {
    lines.push("", "### Partners", "")
    for (const partner of sponsors.partners) {
      const image = partner.logoUrl
        ? `<img src="${escapeHtml(partner.logoUrl)}" alt="${escapeHtml(partner.name)}" height="64" />`
        : escapeHtml(partner.name)
      lines.push(partner.url ? `<a href="${escapeHtml(partner.url)}">${image}</a>` : image, "")
    }
    if (lines.at(-1) === "") lines.pop()
  }

  if (sponsors.supporters.length) {
    lines.push("", "### Supporters", "")
    for (const supporter of sponsors.supporters) {
      lines.push(
        `- ${supporter.url ? `<a href="${escapeHtml(supporter.url)}">${escapeHtml(supporter.name)}</a>` : escapeHtml(supporter.name)}`,
      )
    }
  }

  lines.push(README_END)
  return lines.join("\n")
}

function updateReadme(readme, sponsors) {
  const start = readme.indexOf(README_START)
  const end = readme.indexOf(README_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error("README.md is missing the sponsors markers")
  }
  return `${readme.slice(0, start)}${renderReadmeSection(sponsors)}${readme.slice(end + README_END.length)}`
}

async function fetchSponsorSubscriptions(token, environment = "production") {
  const api = environment === "sandbox" ? "https://sandbox-api.polar.sh" : "https://api.polar.sh"
  const subscriptions = []

  for (let page = 1; ; page++) {
    const params = new URLSearchParams({ limit: "100", page: String(page) })
    params.append("status", "active")
    params.append("status", "trialing")
    const response = await fetch(`${api}/v1/subscriptions/?${params}`, {
      headers: { "Authorization": `Bearer ${token}`, "Polar-Version": "2026-10" },
    })
    if (!response.ok) {
      throw new Error(
        `Polar subscriptions request failed (${response.status}): ${await response.text()}`,
      )
    }
    const body = await response.json()
    subscriptions.push(...body.items)
    if (page >= body.pagination.max_page || body.items.length === 0) break
  }

  return subscriptions
}

async function main() {
  const token = process.env.POLAR_ACCESS_TOKEN
  if (!token) throw new Error("POLAR_ACCESS_TOKEN is required")
  const environment = process.env.POLAR_ENVIRONMENT ?? "production"
  const subscriptions = await fetchSponsorSubscriptions(token, environment)
  const sponsors = buildSponsors(subscriptions)

  const root = path.join(path.dirname(require.resolve("./sync-sponsors.cjs")), "..")
  const readmePath = path.join(root, "README.md")
  const sponsorsPath = path.join(root, "site", "src", "data", "sponsors.json")
  const readme = fs.readFileSync(readmePath, "utf8")
  fs.mkdirSync(path.dirname(sponsorsPath), { recursive: true })
  fs.writeFileSync(sponsorsPath, `${JSON.stringify(sponsors, null, 2)}\n`)
  fs.writeFileSync(readmePath, updateReadme(readme, sponsors))
  console.log(
    `Synced ${sponsors.partners.length} partners and ${sponsors.supporters.length} supporters`,
  )
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

module.exports = {
  buildSponsors,
  fetchSponsorSubscriptions,
  renderReadmeSection,
  sanitizeHttpUrl,
  updateReadme,
}
