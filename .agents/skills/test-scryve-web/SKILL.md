---
name: test-scryve-web
description: Use AFTER implementing user-visible web UI changes, when asked for an integrated pass or to verify a change in the app. Not for unit tests or backend-only changes.
---

# Test Scryve Web

Run one focused verification pass of the changed flow against the real web
app (react-native-web via Expo) in a browser.

## Scope

1. Confirm what changed and what the expected behavior is. If nothing
   user-visible changed, say so and stop.
2. Exercise only the affected flow unless the change concerns responsive
   layout, which gets desktop and phone-width passes.
3. If a prerequisite is missing, report it rather than working around it.
   Never claim verification you did not observe.

## Choose the lightest valid launch path

- JavaScript, TypeScript, or asset-only changes: reuse a healthy dev server
  belonging to this worktree.
- Changes to web-specific config (`app.config.ts`, bundler settings):
  restart the dev server.
- Do not run production exports (`pnpm bundle:web`) as part of this pass;
  if export behavior itself is what changed, that is a separate task.

## Setup

1. Health check before starting anything: probe the Expo web port's `/status`
   and verify the process belongs to this worktree. Never kill another
   worktree's server; start on a free explicit port if needed.
2. Otherwise start `pnpm web` from the repository root and wait for the
   bundler. Do not start `convex dev`; it overwrites the shared development
   deployment. For connected play, run `pnpm convex:local` in the background
   before starting the bundler (see below).
3. Open the app in the browser using the harness's browser automation
   (preview tools where available).
4. Check the console for errors after load; record any that appear.

Development identity:

- Clerk test identities: `jane+clerk_test@sow.care`, `john+clerk_test@sow.care`
- Clerk development OTP: `424242` (same for both)
- Any `*+clerk_test@sow.care` address is a test account on the Clerk development instance.
  On dev and preview you may create more (for example `alice+clerk_test@sow.care`)
  when a test needs extra players; they use the same OTP. Never create accounts
  on production.

## Establish the required app state

Use the real consent and Clerk flows. Do not write browser storage directly,
fake authentication, or add a bypass to the app. The one exception is local game
state: open `/dev/seed/game?...` on the dev server, for example
`/dev/seed/game?format=commander&players=4&life=40,31,12,40&cmd=2>3:9`. It
replaces the active local game through real game commands and opens it on
Play. Params are documented on `buildSeededGame` in
`src/devtools/seeds/gameSeed.ts`.

Reuse the browser profile's session and legal acceptance by default. Clear site
data only when the changed behavior requires a clean install, signed-out state,
first-run consent, or account transition. Restore the normal signed-in state
after such a check when the remaining flow requires it.

Before entering the test identity, confirm the running bundle uses the Clerk
development instance and development Convex deployment. Check public config
without printing its values in logs or reports. Stop before authentication if
the Clerk publishable key is not a test key or the Convex deployment does not
match the development configuration.

When the affected flow requires authentication and a Clerk session already
exists, confirm it belongs to a `*+clerk_test@sow.care` test account. If the identity cannot
be confirmed or belongs to another account, stop and report the mismatch. Do
not sign out, switch accounts, or treat that session as valid test evidence
without separate approval.

After opening the app, inspect the current page and establish only the state the
affected flow needs:

1. If `How do you use Scryve?` is visible, press `welcome-continue`, pick a game
   (`welcome-game-mtg`), and press `welcome-start`. This is the real Scryve
   first-launch flow.
2. If the flow works signed out, continue signed out. Authentication is not a
   prerequisite for local play.
3. If the flow requires an account and the app is signed out, open the account
   action and use Clerk's real development sign-in flow with
   `jane+clerk_test@sow.care` and OTP `424242`. Inspect the current DOM or
   accessibility snapshot rather than assuming Clerk's field labels or order.
   If Clerk asks to create a username or password, the address has no account
   yet: finish creating it on dev or preview for a `*+clerk_test@sow.care`
   address, and stop and report for anything else.
4. Wait for authentication to finish and confirm the account action reflects
   the signed-in state.
5. Refresh the page once. Confirm the Clerk session persists before navigating
   to the changed screen.

The test addresses and fixed OTP work only with Clerk test mode. Never enable
Clerk test mode in production and never request or store a Clerk secret key in
the client, repository, screenshots, or report.

## Two players for connected play

Connected play needs two signed-in players in browser contexts with separate
storage. Use T3 preview tabs when available: `preview_open` with
`reuseExistingTab=false`, keeping each returned `tabId` for every call.
Otherwise use Playwright with one `browser.newContext()` per identity. Sign in
`jane+clerk_test@sow.care` in one and `john+clerk_test@sow.care` in the other
through the flow above.

Both players use this worktree's own Convex backend from `pnpm convex:local`,
which runs this worktree's `convex/` and points the app at it. Without it they
use the shared development deployment, which any worktree's `convex dev` can
overwrite with older code; then mark connected-play flows skipped if its
behavior doesn't match this worktree's code. Do not redeploy it.

For more seats, scripted remote load, or failure cases, use `pnpm bots` instead
of a second tab. Bots play on the same local backend. Host in the app and run
`pnpm bots join <CODE> --count <n>`, or run `pnpm bots host --players <n>` and
join the code it prints. `pnpm bots --help` lists play and failure options
(commander damage, socket drops, bursts, duplicates); `--json` prints one event
per line.

## Drive the flow

- Interact like a user: navigate to the changed screen, perform its primary
  actions, exercise empty/error/loading states where they exist.
- Verify taps land correctly (life deltas, undo, seat controls, deck
  creation/edit) and navigation reaches and leaves the screen cleanly.
- For layout changes, check at desktop width and a phone-width viewport
  (~390px); Scryve web is often used at phone sizes.
- Treat sign-in prompts as part of the flow under test. Use the development
  test identities above when the flow requires authentication. If the configured
  server is not a development Clerk and Convex environment, mark the flow
  skipped rather than working around auth.

## Platform-gap awareness

Web is a secondary surface. Some native capabilities degrade here (haptics,
camera scanning for invites, secure storage). When behavior legitimately
differs from native, record it as expected platform behavior, not a bug —
but flag anything that fails softly *worse* than documented fallbacks.

## What to validate

- Changed screens render correctly and match the intended layout at both
  viewport sizes when relevant.
- Core interactions work and state updates render without full-page reloads
  or hydration-style flicker.
- Persistence survives a page refresh where local state is involved.
- Obvious regressions in adjacent screens navigated along the way.

## Fallbacks

If browser automation cannot complete a step, capture a screenshot of the
blocked state and report exactly which interaction failed and why.

## Animations, motion, and network layout shifts

When validating an animation, transition, or network-driven layout shift, do not rely on start/end screenshots alone:

1. **Capture the motion burst:** call `preview_recording_start`, perform the interaction, wait for it to settle, then `preview_recording_stop`.
2. **Inspect the in-between frames:** run `pnpm qa:filmstrip <recording> --crop --clip` (works on both `.webm` and `.mp4`; add `--gif` if needed). Read the timestamped contact sheet PNG (`*.filmstrip.png`) and zoomed motion strip (`*.crop.png`) to inspect every mid-transition frame.
3. **Shareable video:** embed the trimmed `*.clip.mp4` in chat for Matt, or upload it to GitHub PRs via `$gh-file-upload` (falling back to the R2 workflow in `$file-upload` if GitHub rejects or mishandles the video upload). Never commit recordings to the repo.
4. **Trigger real network states (`dev/net`):** on development builds, call `window.__SCRYVE_DEV_NET__` via `preview_evaluate` in place without navigating or dismissing open popups (or navigate to `/dev/net?hold=1&to=/events`):
   - `window.__SCRYVE_DEV_NET__.apply("delay=1200&stagger=400")` — delays and staggers Convex transitions and `fetch` calls.
   - `window.__SCRYVE_DEV_NET__.apply("hold=1")` (or `"hold=events"`, `"hold=fetch"`, `"hold=convex"`), then `window.__SCRYVE_DEV_NET__.release(1)` or `.release("all")` while recording.
   - `window.__SCRYVE_DEV_NET__.setOffline(true)` / `.setOffline(false)` — drops the Convex socket and flips `useConvexOnline()`, then reconnects.
   - `window.__SCRYVE_DEV_NET__.apply("fail=503")` or `"fail=<substring>"` — fails matching `fetch` calls.
   - `window.__SCRYVE_DEV_NET__.reset()` — clears all overrides and flushes held responses (always reset before finishing).
5. **Measure web CLS per transition:** call `window.__SCRYVE_PERF_RESET__()` right before releasing held responses, then read `window.__SCRYVE_PERF__.cumulativeCls` and `window.__SCRYVE_PERF__.layoutShifts` (each entry includes shifted element `sources` and `dx`/`dy`).

## Evidence

Capture before/after screenshots of every meaningful state; for motion, timing, or layout-shift checks, generate a filmstrip contact sheet (`pnpm qa:filmstrip <clip> --crop --clip`) and keep the trimmed `.clip.mp4` to show in chat or attach to PRs (`$gh-file-upload`, or `$file-upload` R2 fallback for videos). Save artifacts outside the worktree — never commit PR-only images or videos. Reference them by path in the report.

## Verify and clean up

Before finishing:

1. Confirm the page was served by this worktree's server on the intended
   port, not a stale session from another bundle.
2. Capture the relevant final state.
3. Stop only the dev server and helper processes started by this test.
4. Keep artifacts outside the worktree unless they hold reproduction
   evidence worth preserving; say which you kept and why.

## Report

Return a verdict per validated item (pass/fail/skipped + why), observed vs
expected behavior, artifact paths, and environment caveats (no Convex
backend, unauthenticated flows skipped, etc.). Be specific about what you
actually saw.

## Troubleshoot predictable failures

- **Old UI or stale errors appear:** verify the server's worktree and port;
  hard-reload to bypass the cached bundle.
- **Auth dead-end:** confirm Clerk environment variables are configured for the
  development instance and email-code sign-in is enabled. If they are missing,
  skip authenticated flows and record them as such. Do not switch to a personal
  account, production instance, or secret-bearing workaround.
- **Connected-play screens fail:** confirm both tabs are signed in as
  different test accounts and `pnpm convex:local` is running, else record as
  skipped, not failed.
- **Interaction has no effect:** check the console first — RN-web-only
  crashes often appear there before the UI visibly breaks.
