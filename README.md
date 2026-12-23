# Scryve

Scryve is a life counter and deck tracking app for trading card games, with multiplayer built in. It is local-first (MMKV) with Convex sync, and runs on iOS, Android, and web with Expo and React Native.

Offline, local games are always available, even without an account.

<!-- sponsors:start -->
## Sponsors

Support Scryve on [Polar](https://scryve.sow.care/sponsors): one-time or monthly.
<!-- sponsors:end -->

## Toolchain

The project pins Node 24.18.1 in `.nvmrc` and pnpm 10.34.5 through the `packageManager`
field in `package.json`. Install pnpm 10 or newer and call it directly; it switches itself to the
pinned version. Don't use `corepack pnpm`: scripts that call `pnpm` again fail with a version
mismatch when the global pnpm is a different major.

## Getting Started

```bash
nvm use
pnpm install --frozen-lockfile
pnpm run start
```

`pnpm start` runs Metro and `convex dev` together and heals the usual worktree problems
first: it stops this worktree's leftover Metro and `convex dev`, runs
`pnpm install --frozen-lockfile` when `pnpm-lock.yaml` changed since the last install,
and uses the next free port when 8081 is taken. It refuses to start unless
`CONVEX_DEPLOYMENT` is a `dev:` deployment. All worktrees share one dev deployment
through `.env.local`, so when another worktree's `convex dev` already pushes to it,
`pnpm start` warns and starts Metro only. The running instance is recorded in
`~/.local/state/scryve-dev/` and removed on exit. Concurrent starts take turns through a
loopback lock on ports 18080-18089; if another app needs those, set
`SCRYVE_DEV_LOCK_PORT=<port>` for every start to move the range.

Development configuration is split three ways:

- `.env.development` is tracked and holds only public client values, so it reaches
  every checkout and worktree through git.
- `~/.config/scryve/.env.local` holds this machine's per-developer values, such
  as your own Convex deployment. It holds no secrets. It lives outside the repo so
  worktrees can share one copy. Link it with:

```bash
./scripts/link-dev-env.sh
```

  That symlinks the ignored `.env.local` to it, and Expo and Convex load it
  natively. A `post-checkout` hook does this automatically for new worktrees, and
  also installs dependencies. To install the hook on a fresh clone:

```bash
cp scripts/post-checkout-hook.sh "$(git rev-parse --git-common-dir)/hooks/post-checkout"
chmod +x "$(git rev-parse --git-common-dir)/hooks/post-checkout"
```

- Backend secrets are set on each Convex deployment, not in any local file.
  `CLERK_SECRET_KEY`, `CLERK_WEBHOOK_SIGNING_SECRET`, `CLERK_FRONTEND_API_URL`,
  `RESEND_API_KEY`, and `MODERATION_ALERT_*` are read by `convex/` code running on
  the deployment. Set them with `npx convex env set`.
- Secrets for local scripts (`SENTRY_AUTH_TOKEN`, `ANTHROPIC_API_KEY`,
  `CONVEX_PREVIEW_DEPLOY_KEY`) live in 1Password. `.env.schema` holds their
  references, and scripts fetch each one through varlock only when they need it.
  This needs the `op` CLI with the 1Password app's CLI integration turned on. A
  value set in the shell wins. Run `pnpm exec varlock load` to check that they
  resolve; it prints sensitive values redacted.

Contributors without the shared file can copy `.env.example` to `.env.local`.

### Local Convex backend for this worktree

`pnpm convex:local` runs a Convex backend of this worktree's own on this machine and
pushes `convex/` to it on every change. It is not billed, and each worktree gets its own
data and ports (from 3210). The first run downloads the backend and copies the
project's preview default env vars onto it, which needs `npx convex login`. Once
ready, it points this worktree's app at it in `.env.development.local`; serve the app
with `pnpm start:expo`. `pnpm bots`, `pnpm event-bots`, and `pnpm dev:signin` use it.
Its state lives in `.convex/`; delete that folder to start over.

Simulators and web on this machine reach it, and so does an Android emulator after
`adb reverse tcp:<port> tcp:<port>`. Anything else needs a preview.

### Convex preview for this worktree

Use a cloud preview only for clients that can't reach this machine: PR preview
builds, Revyl cloud simulators, and the Mac mini's physical devices. Pass
`--preview <name>` to `pnpm bots` to play there.

`pnpm preview:up` reads the Convex **preview deploy key** from 1Password
(`CONVEX_PREVIEW_DEPLOY_KEY` in `.env.schema`), or from `CONVEX_DEPLOY_KEY` in the
shell.

Run `pnpm preview:up` to create or update a preview for the current branch.
It writes the preview URL, site URL, and deployment name to this worktree's
ignored `.env.development.local`. It never changes the shared `.env.local`.
Run `pnpm preview:check` to check that deployment, then `pnpm start:expo` to
serve the development client against it. Use `pnpm start:expo` here because
`pnpm start` also starts `convex dev`.

A fresh preview has no Clerk user projections. Sign in with a development
test account and open Account once to sync its profile before testing decks
or connected play. Preview deployments expire; rerun `pnpm preview:up` when
needed.

## Static checks

```bash
pnpm compile
pnpm run lint:check
pnpm test --runInBand
```

## Flesh and Blood precons

Browse lists the official precons in `convex/lib/games/fabPrecons.json`. To add one, copy its list by hand from `https://fabtcg.com/decklists/<slug>/` (hero, then each card with its pitch and count), then run `node scripts/fab-precons.cjs`. It fills in each card's fab-cube id from the pinned release, refreshes the test fixture, and names any card that release lacks; such a deck waits for the fab-cube bump.

## Builds

Builds run locally through [EAS](https://docs.expo.dev/build/introduction/). Each target in `package.json` is `<platform>:<profile>`:

```bash
pnpm ios:development:sim   # iOS simulator, development profile
pnpm ios:development       # iOS device, development profile
pnpm ios:preview           # iOS device, preview profile
pnpm ios:production        # iOS, production profile
```

Android has `android:development`, `android:preview`, and `android:production`.

A bare target builds into `build/` (for example `build/ios-preview.ipa`). `--upload` sends that file to EAS with project metadata through `eas-local`, a fork of eas-cli that must be on your PATH. `--nas` puts it on the home NAS with `builds` (from Matthew's dotfiles), where other machines and agents can find it by fingerprint. `--ship` builds, then uploads; pass `--build` with `--nas` to build first. `--build-path <path>` points any step at another file:

```bash
pnpm ios:preview --ship
pnpm android:production --upload --build-path ~/Downloads/app.aab
pnpm ios:development --build --nas
```

A plain `pnpm ios:development:sim` or `pnpm android:development` first runs `builds get` for the current fingerprint and copies a match (CI builds every main fingerprint) into `build/` instead of building. Without a match it builds only this machine's simulator or emulator architecture, about half the native compile. `--fresh` always builds, and `--all-archs` builds every architecture, as a physical Android device needs. CI builds keep every architecture, and so do these two targets with `--nas` or `--upload`, which always rebuild them.

EAS signs device builds ad hoc, and Instruments and xctrace cannot attach to those. `pnpm ios:profile` instead builds the preview app in Release with Xcode's Apple Development signing, OTA updates off, and Sentry events under `profile`. It replaces a preview install on the device. Run it on a Mac whose Xcode is signed into the team, in Terminal or after `security unlock-keychain` over SSH. To trace on a test device:

```bash
pnpm ios:profile --build --nas
ssh mini builds get --app scryve --platform ios --profile profile   # prints the path on the mini
agent-device-mini install com.sowinghope.count.preview <path>
```

## Running Maestro end-to-end tests

Maestro drives the installed iOS or Android development build through native accessibility, so no
Maestro npm package is linked into the app. Install the
[Maestro CLI](https://docs.maestro.dev/maestro-cli), boot a simulator/emulator with the Scryve
development build installed, and start Metro before running:

```bash
pnpm run test:maestro:check  # fast Jest validation of flow selectors
pnpm run test:maestro:smoke  # one local-game journey
pnpm run test:maestro        # all configured flows
```

The flows, conventions, and troubleshooting notes live in [`.maestro/README.md`](.maestro/README.md).

## Marketing site and web app layout

The public site at `https://scryve.sow.care/` is a static Astro project in `site/`. The Expo web app
is exported with the base path `/play`, so it lives at `https://scryve.sow.care/play`. Invite links
stay `https://scryve.sow.care/join/<token>` (native app links claim `/join`) and redirect to
`/play/join/<token>` on the web.

```bash
pnpm site:dev    # run the marketing site locally
pnpm site:build  # build it to site/dist
```

`SCRYVE_WEB_BASE_URL=/play` is set only by the web export scripts (`bundle:web`, `bundle:web:prod`,
`build:web:pages`). Native builds, EAS, and `pnpm web` do not use a base path.

`scripts/prepare-web-deploy.cjs` assembles the Cloudflare Pages output in `dist/`: the site at the
root, the Expo export under `dist/play/`, and `web/_redirects` as `dist/_redirects`. Add a rewrite
for any new top-level route in `src/app` to `web/_redirects` so deep links return 200.

The Git-connected Cloudflare Pages project builds with `pnpm build:pages` and outputs `dist`. Its
production branch is `production`, which moves only when a beta update is promoted. Set
`EXPO_PUBLIC_CONVEX_URL` to the production Convex URL in the Production environment; production builds
don't deploy Convex, because the beta workflow already did. Set `CONVEX_DEPLOY_KEY` to a preview deploy
key in the Preview environment, and optionally `CONVEX_STAGING_DEPLOY_KEY` to a staging dev deployment
key so branches that don't touch the backend reuse staging. Preview deploys inject their Convex URLs.
See [RELEASING.md](RELEASING.md#convex-deploys).

## License

Scryve's source code is licensed under the [MIT License](LICENSE).

Brand assets, logos, app icons, and store artwork (including `assets/images/`, `public/app-icon.png`,
`app-store-assets/`, and `play-store-assets/`) are Copyright (c) 2026 Hashing Seeds LLC, All Rights
Reserved, and are not covered by the MIT License. Third-party fonts and icon sets remain under their
own licenses (see `assets/fonts/` and `src/components/`).
