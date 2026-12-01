import { gameLine, loadEventPage, slugOf, summary, whenText, type Env } from "../_lib/eventPage"

const STORE_LINKS = {
  appStore: "https://apps.apple.com/us/app/scryve/id6798955244",
  googlePlay: "https://play.google.com/store/apps/details?id=com.sowinghope.count",
}

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  )

const STYLE = `
@font-face{font-family:Rubik;src:url(/fonts/Rubik-Regular.ttf);font-weight:400}
@font-face{font-family:Rubik;src:url(/fonts/Rubik-Bold.ttf);font-weight:700}
*{box-sizing:border-box}
body{margin:0;background:#000;color:#f4f4f4;font:16px/1.5 Rubik,system-ui,sans-serif}
main{max-width:640px;margin:0 auto;padding:24px 16px 48px}
.cover{width:100%;aspect-ratio:1200/630;object-fit:cover;border-radius:12px;display:block;margin-bottom:24px}
.game{color:#e8c1b4;font-size:13px;letter-spacing:.08em;text-transform:uppercase;margin:0}
h1{font-size:36px;line-height:1.1;margin:8px 0 16px}
dl{display:grid;grid-template-columns:auto 1fr;gap:4px 16px;margin:0 0 24px}
dt{color:#9a9a9a}dd{margin:0}
.about{white-space:pre-line;margin:0 0 32px}
.join{border-top:1px solid #222;padding-top:24px;color:#bbb}
a{color:#e8c1b4}
.stores{display:flex;gap:16px;margin-top:8px}
`

function html(page: Awaited<ReturnType<typeof loadEventPage>> & {}, url: URL, card: string) {
  const when = whenText(page)
  const rows = [
    when && ["When", when],
    page.venue && ["Where", page.venue],
    [
      "Players",
      page.status === "finished" ? `${page.playerCount} played` : `${page.playerCount} signed up`,
    ],
  ].filter((row): row is string[] => Array.isArray(row))
  const title = escape(page.name)
  const description = escape(summary(page))
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title}</title>
<meta name="description" content="${description}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Scryve">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${escape(url.href)}">
<meta property="og:image" content="${escape(card)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/play/favicon.ico">
<style>${STYLE}</style>
</head>
<body>
<main>
${page.coverUrl ? `<img class="cover" src="${escape(page.coverUrl)}" alt="">` : ""}
<p class="game">${escape(gameLine(page))}</p>
<h1>${title}</h1>
<dl>${rows.map(([term, value]) => `<dt>${term}</dt><dd>${escape(value!)}</dd>`).join("")}</dl>
${page.about ? `<p class="about">${escape(page.about)}</p>` : ""}
<div class="join">
<p>Join with the event code at the venue, in Scryve.</p>
<div class="stores"><a href="${STORE_LINKS.appStore}">App Store</a><a href="${STORE_LINKS.googlePlay}">Google Play</a><a href="/play/">Web</a></div>
</div>
</main>
</body>
</html>`
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const page = await loadEventPage(request, env, slugOf(params))
  if (!page)
    return new Response((await env.ASSETS.fetch(new URL("/404", request.url))).body, {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8" },
    })
  const url = new URL(request.url)
  const card = new URL(`/events/${slugOf(params)}/card.png?v=${page.version}`, url).href
  return new Response(html(page, url, card), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=60",
    },
  })
}
