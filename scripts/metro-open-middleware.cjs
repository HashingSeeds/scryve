const { URL } = require("node:url")

const OPEN_PATH = "/open"
const ALLOWED_SCHEMES = new Set(["scryve-dev", "scryve-preview"])

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function resolveRequestOrigin(req) {
  const rawProto = String(req.headers?.["x-forwarded-proto"] ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase()
  const proto =
    rawProto === "https" || rawProto === "http"
      ? rawProto
      : req.socket?.encrypted
        ? "https"
        : "http"
  const rawHost = String(req.headers?.["x-forwarded-host"] ?? req.headers?.host ?? "")
    .split(",")[0]
    .trim()
  if (!rawHost || /[\s/\\@\u0000-\u001f]/.test(rawHost)) return null
  try {
    const parsed = new URL(`${proto}://${rawHost}`)
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.pathname !== "/" ||
      parsed.username ||
      parsed.password ||
      parsed.origin === "null"
    ) {
      return null
    }
    return parsed.origin
  } catch {
    return null
  }
}

function buildDeepLink(scheme, metroUrl) {
  return `${scheme}://expo-development-client/?url=${encodeURIComponent(metroUrl)}`
}

function renderOpenHtml({ scheme, metroUrl }) {
  const safeScheme = ALLOWED_SCHEMES.has(scheme) ? scheme : "scryve-dev"
  const deepLink = buildDeepLink(safeScheme, metroUrl)
  const label = safeScheme === "scryve-preview" ? "Open Scryve (Preview)" : "Open Scryve (Dev)"
  const escapedLink = escapeHtml(deepLink)
  const escapedMetroUrl = escapeHtml(metroUrl)
  const scriptTarget = JSON.stringify(deepLink).replace(/</g, "\\u003c")
  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(label)}</title>`,
    `<meta http-equiv="refresh" content="0;url=${escapedLink}">`,
    "</head>",
    '<body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;background:#111;color:#fff;display:flex;flex-direction:column;gap:16px;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:24px;text-align:center">',
    `<a href="${escapedLink}" style="background:#fff;color:#111;padding:16px 28px;border-radius:14px;text-decoration:none;font-weight:600;font-size:18px">${escapeHtml(label)}</a>`,
    `<code style="color:#a1a1aa;font-size:13px;word-break:break-all">${escapedMetroUrl}</code>`,
    `<script>location.href=${scriptTarget};</script>`,
    "</body>",
    "</html>",
  ].join("")
}

function createMetroOpenMiddleware({ defaultScheme = "scryve-dev" } = {}) {
  const fallbackScheme = ALLOWED_SCHEMES.has(defaultScheme) ? defaultScheme : "scryve-dev"
  return (nextMiddleware) => (req, res, next) => {
    const method = (req.method || "GET").toUpperCase()
    if (method !== "GET" && method !== "HEAD") {
      return nextMiddleware(req, res, next)
    }
    let parsedUrl
    try {
      parsedUrl = new URL(req.url || "/", "http://localhost")
    } catch {
      return nextMiddleware(req, res, next)
    }
    const cleanPath = parsedUrl.pathname.replace(/\/+$/, "") || "/"
    if (cleanPath !== OPEN_PATH) {
      return nextMiddleware(req, res, next)
    }
    const origin = resolveRequestOrigin(req)
    if (!origin) {
      res.writeHead(400, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      })
      res.end("Invalid Host header")
      return undefined
    }
    const requestedScheme = parsedUrl.searchParams.get("scheme") || ""
    const scheme = ALLOWED_SCHEMES.has(requestedScheme) ? requestedScheme : fallbackScheme
    const html = renderOpenHtml({ scheme, metroUrl: origin })
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    })
    if (method === "HEAD") {
      res.end()
    } else {
      res.end(html)
    }
    return undefined
  }
}

module.exports = {
  ALLOWED_SCHEMES,
  OPEN_PATH,
  buildDeepLink,
  createMetroOpenMiddleware,
  renderOpenHtml,
  resolveRequestOrigin,
}
