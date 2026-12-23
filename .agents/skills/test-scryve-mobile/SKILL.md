---
name: test-scryve-mobile
description: Use AFTER implementing user-visible mobile UI changes, when asked for an integrated pass or to verify a change in the app. Not for unit tests or backend-only changes.
---

# Test Scryve Mobile

Run one focused verification pass against the real app on an iOS simulator
(Android emulator when Android is the affected surface or explicitly
requested), driven through [agent-device](https://oss.callstack.com/agent-device).

## Scope

1. Confirm what changed and what the expected behavior is. If nothing
   user-visible changed, say so and stop.
2. Exercise only the affected flow on one representative device unless the
   change specifically concerns platform, OS version, or screen size.
3. If a prerequisite is missing, report it rather than working around it.
   Never claim verification you did not observe.

## Choose the lightest valid launch path

Take the first path that applies:

1. **Installed client.** JavaScript, TypeScript, or asset-only changes: reuse
   the installed development client when its native-build provenance is
   credible, and start Metro. Do not rebuild native code merely to load a new
   bundle.
2. **NAS build.** Otherwise, get a development build for the current
   fingerprint from the shared build store (`builds` skill), run from this
   worktree:
   `builds get --platform <ios|android> --profile <development|development:device> --fingerprint current --to <dir>`.
   Use `development` for a simulator or emulator and `development:device` for
   a lab device. Install it with `agent-device reinstall com.sowinghope.count.dev <path>`,
   or `agent-device-mini reinstall com.sowinghope.count.dev <path>` on a lab device.
   `builds find` with the same filters lists matches without downloading.
3. **EAS build.** If the NAS has no match, check EAS (below).
4. **Stop.** If neither has a match, report that a new `development` build is
   required.

Development identity:

- App: `Scryve (Dev)`
- Bundle identifier: `com.sowinghope.count.dev`
- Clerk test identities: `jane+clerk_test@sow.care`, `john+clerk_test@sow.care`
- Clerk development OTP: `424242` (same for both)
- Any `*+clerk_test@sow.care` address is a test account on the Clerk development instance.
  On dev and preview you may create more (for example `alice+clerk_test@sow.care`)
  when a test needs extra players; they use the same OTP. Never create accounts
  on production.

Bundle presence proves the variant, not native compatibility. An Expo
fingerprint can prove that a NAS or EAS build matches this worktree's native
runtime, but it proves the installed client matches only when the installed
client's build is known.

To check EAS:

1. Compute the current platform fingerprint with
   `eas fingerprint:generate --platform <ios|android> --build-profile development --json --non-interactive`.
2. Query finished EAS builds for the matching platform and `development`
   profile. Compare each build's `fingerprint.hash` with the generated `hash`.
   Use the build profile, not only `--environment development`: inherited `eas.json`
   environment overrides affect native configuration and can otherwise produce a false mismatch.
3. If a matching simulator or emulator build exists, stop and report its build
   ID and artifact URL as the compatible build to install.

Do not start a new build (EAS or local), or download or install an EAS build,
during this verification pass unless the user separately approved it.
Getting and installing a matching NAS build is part of the pass. Do not claim
the currently installed binary matches merely because a compatible build
exists.

## Setup

1. `agent-device devices --platform ios`; boot a simulator only if none is
   running. Prefer an already-running device.
2. Metro health check before starting anything: inspect the process on the
   Metro port and its `/status`. Reuse it only when it is healthy, belongs
   to this worktree, and matches `APP_VARIANT=development` + `--dev-client`.
   Never kill another worktree's Metro; use a free explicit port if needed.
3. Otherwise start `pnpm start:expo` from the repository root and wait for
   the bundler. Do not start `convex dev`. When the flow needs the backend,
   first run `pnpm convex:local` in the background (see Connected play).
4. Open the app with one stable session:
   `agent-device open com.sowinghope.count.dev --platform ios --session scryve-mobile-check`.
   If the development build isn't installed, follow the launch path above;
   never kick off an EAS or local build inside this pass.

Bind the first `open` to one explicit `agent-device` session and use that same
session for every snapshot, action, close, and reopen in the pass. Do not rely
on an implicit session when checking persistence.

## Establish the required app state

Use the real consent flow and real Clerk sessions. Do not inject MMKV or
SecureStore data, fake authentication, or add a bypass to the app. Two dev links
skip the tapping: a seed link (below) for local game state, and a Clerk sign-in
ticket for a test account.

Preserve the installed app's state by default. A prior test session and legal
acceptance are useful shared development prerequisites. Clear app data or the
simulator keychain only when the changed behavior requires a clean install,
signed-out state, first-run consent, or account transition. Restore the normal
signed-in state after such a check when the remaining flow requires it.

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

After opening the app, inspect the current screen and establish only the state
the affected flow needs:

1. If `How do you use Scryve?` is visible, press `welcome-continue`, pick a game
   (`welcome-game-mtg`), and press `welcome-start`. This is the real Scryve
   first-launch flow.
2. If the flow works signed out, continue signed out. Authentication is not a
   prerequisite for local play.
3. If the flow requires an account and the app is signed out, sign in with a
   ticket: `pnpm -s dev:signin` prints a one-use link for `jane` (pass `john`
   or a full `*+clerk_test` address for another), and
   `agent-device open com.sowinghope.count.dev "<link>"` signs in and lands on
   Play in a few seconds. The ticket comes from the deployment this worktree's
   app uses; after `pnpm preview:up` it needs the preview deploy key. A
   signed-in app refuses the link; sign out first only for a test account.
4. Use Clerk's own sign-in screens only when the change touches sign-in, or
   the address has no Clerk account yet: `jane+clerk_test@sow.care` and OTP
   `424242`, acting on fields from a fresh snapshot. If Clerk asks for a
   username or password, finish creating the account on dev or preview for a
   `*+clerk_test@sow.care` address, and stop and report for anything else.
5. Force-close and reopen the app once. Confirm the Clerk session persists
   before navigating to the changed screen.

The test addresses and fixed OTP work only with Clerk test mode. Never enable
Clerk test mode in production and never request or store a Clerk secret key in
the app, repository, screenshots, or report.

## Seed a local game

Development builds accept `scryve-dev://dev/seed/game?...` cold or warm. The
link replaces the active local game, replays the requested state through real
game commands, and opens it on Play. Params are documented on
`buildSeededGame` in `src/devtools/seeds/gameSeed.ts`.

`designations=3:monarch` hands seat 3 a designation (`monarch`, `initiative`).

`bestOf=1|3|5` starts the game as a best-of match, for example
`players=4&teams=1%2B2,3%2B4&bestOf=3`. The score is in the menu's status line
("Game 1 · 0-0 · Best of 3"), which opens the score dialog.

```bash
link='scryve-dev://dev/seed/game?format=commander&players=4&life=40,31,12,40&cmd=2>3:9'
xcrun simctl openurl booted "$link"
adb shell "am start -a android.intent.action.VIEW -d '$link'"
```

`scryve-dev://dev/seed/newer` replaces the active game with a save only a
newer build can open, which shows the update-needed launch screen.

An unknown seed kind or bad param shows `Seed failed` with the reason. A link
that is not shaped like `/dev/seed/<kind>` opens the root route (`/`) instead. Consent and auth
still go through the real flows.

## Agent flows

Maestro YAML in `.maestro/agent/` sets up common states in one command.
agent-device runs it in the current session, also on lab devices through
`agent-device-mini`:

```bash
agent-device replay .maestro/agent/HostConnected.yaml --maestro -e PLAYERS=4
agent-device replay .maestro/agent/HostNearby.yaml --maestro -e PLAYERS=4 -e LIFE=40
agent-device get text 'id="manual-code"'
```

Both leave the lobby's invite sheet open on its join code. HostConnected needs
a signed-in app and reuses a lobby the device already hosts.

## Drive with agent-device

Follow the open -> snapshot -i -> act -> re-snapshot/diff -> verify -> close
loop.

- Act on refs/selectors from accessibility snapshots; fall back to
  screenshot estimation only for elements the AX tree misses.
- Use `--settle` and wait for UI to settle rather than fixed sleeps.
- Treat permission dialogs as part of the flow under test unless asked to
  pre-grant them.

## What to validate

- Changed screens render correctly and match the intended layout.
- Core interactions work: life +/-/undo, seat controls, deck creation/edit,
  navigation to and from the changed area.
- Persistence: force-close and relaunch mid-flow; local game state must
  survive (MMKV).
- Signed-out behavior: the flow must degrade gracefully without Clerk auth;
  connected-play features may be skipped but must fail softly.
- Obvious regressions in adjacent screens navigated along the way.

## Connected play

When the change touches connected play, fill the other seats with `pnpm bots`
instead of more devices. Run `pnpm convex:local` in the background first: it
starts this worktree's own Convex backend and points the app at it (it passes
the development-deployment check). Restart Metro if it was already running. On
an Android emulator, `adb reverse tcp:<port> tcp:<port>` for the port in the
printed URL. A lab device on the Mac mini can't reach this machine, so there
use `pnpm preview:up` and pass `--preview <name>` to the bots. Then either host in the app
with the HostConnected flow and run `pnpm bots join <CODE> --count <n>`, or run `pnpm bots host --players <n>`
and join the code it prints. `pnpm bots --help` lists the play and failure
options (commander damage, socket drops, bursts, duplicates); add `--json` for
one event per line.

## Fallbacks

If agent-device cannot complete a flow, run the tagged Maestro smoke flows:

```bash
pnpm e2e
```

and report which passed or failed. If a bug blocks the flow, reproduce it
minimally and capture evidence — do not fix code during this pass.

## Animations, motion, and network layout shifts

When validating an animation, transition, or network-driven layout shift, do not rely on start/end screenshots alone:

1. **Capture the motion burst:** run `agent-device record start <out.mp4>` before the gesture, perform the interaction, wait for it to settle, then `agent-device record stop`.
2. **Inspect the in-between frames:** run `pnpm qa:filmstrip <out.mp4> --crop --clip` (add `--gif` if a GIF is preferred). Read the generated timestamped contact sheet PNG (`<out>.filmstrip.png`) and the zoomed motion crop strip (`<out>.crop.png`) so you verify every mid-transition frame (~65–80ms spacing), not just start and end.
3. **Shareable video:** embed the trimmed `<out>.clip.mp4` in chat for Matt, or upload it to GitHub PRs via `$gh-file-upload` (falling back to the R2 workflow in `$file-upload` if GitHub rejects or mishandles the video upload). Never commit recordings to the repo.
4. **Trigger real network states (`dev/net`):** development builds accept `scryve-dev://dev/net?...` warm links **in place without navigating or dismissing open modals/popups** (pass `&to=/events` if you also want to navigate):
   - `delay=1200&stagger=400` — delays and staggers Convex WebSocket transitions and `fetch` calls.
   - `hold=1` (or `hold=events`, `hold=fetch`, `hold=convex`) — holds matching responses in flight until `release=1` or `release=all`. Capture `agent-device snapshot --raw --json` while held (`before.json`), start recording, open `scryve-dev://dev/net?release=all`, stop recording, capture `after.json`.
   - `offline=1` / `offline=0` — drops the Convex socket and flips `useConvexOnline()` offline, then reconnects cleanly.
   - `fail=all` / `fail=<substring>` / `fail=503` — fails matching `fetch` calls.
   - `reset=1` — clears all overrides and flushes held responses (always reset before finishing).
5. **Measure layout shifts:** run `pnpm qa:shift --before before.json --after after.json` alongside `pnpm qa:filmstrip` to catch pixel jumps (`dx`/`dy`) and approximate CLS across loading -> settled states.

## Evidence

Capture before/after screenshots of every meaningful state; for motion, timing, or layout-shift checks, generate a filmstrip contact sheet (`pnpm qa:filmstrip <clip> --crop --clip`) and keep the trimmed `.clip.mp4` to show in chat or attach to PRs (`$gh-file-upload`, or `$file-upload` R2 fallback for videos). Save artifacts outside the worktree — never commit PR-only images or videos. Reference them by path in the report.

## Verify and clean up

Before finishing:

1. Confirm the app loaded this worktree's bundle from the intended Metro
   port, not a stale bundle from another session.
2. Capture the relevant final state.
3. Remove any `adb reverse` rules created for this test.
4. Stop only the Metro, simulator, and log processes started by this test.
5. Keep artifacts outside the worktree unless they hold reproduction
   evidence worth preserving; say which you kept and why.

## Report

Return a verdict per validated item (pass/fail/skipped + why), observed vs
expected behavior, artifact paths, and environment caveats (no Convex
backend, stale dev client, etc.). Be specific about what you actually saw.

## Troubleshoot predictable failures

- **Old UI or stale errors appear:** verify Metro's worktree, variant, and
  port before diagnosing the app; reload the bundle.
- **App won't connect to Metro:** confirm the installed build is the
  `com.sowinghope.count.dev` variant — production builds ignore Metro.
- **Flow blocked by a permission dialog:** handle it as part of the flow;
  pre-grant permissions only if asked.
- **agent-device can't see an element:** take a fresh snapshot after
  navigation; fall back to screenshot estimation, then Maestro smoke.
- **Connected-play screens fail:** expected without a Convex backend; use
  `pnpm convex:local` and `pnpm bots` (see Connected play), else record as skipped.
- **Clerk rejects the test identity or OTP:** confirm the app uses the Clerk
  development instance and that email-code sign-in is enabled. Do not switch
  to a personal account, production instance, or secret-bearing workaround.
