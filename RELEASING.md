# Releasing

This app uses two release paths: OTA updates for JS and asset changes within an existing runtime, and native binaries when the fingerprint changes.

## OTA updates (JS-only changes)

OTA releases run as a train: every merge ships to beta, and promotion ships what beta proved to production.

1. Merge to main. `.github/workflows/beta.yml` deploys Convex to production if the backend changed, then publishes the commit to the `beta` channel. Its player notes are the newest eight `feat`, `fix`, and `perf` PR titles on main. Each build and update records its commit, so an install shows only the notes newer than what it runs.
2. Let it soak on beta. The lab devices and beta players run it, and Sentry tags every event with its `updateId`.
3. Promote: `pnpm release:promote` reports, and `pnpm release:promote --yes` promotes. The `promote` workflow does the same without local secrets (`gh workflow run promote -f promote=true`). It takes the newest beta update that has been live for 60 minutes (`--soak-minutes`), stops if Sentry has new unresolved issues from it, republishes that same update group to production, and fast-forwards the `production` branch so Cloudflare Pages ships the matching web app. It then tells each player whose feedback is linked to an issue closed as completed, either by a PR this release includes or by hand before the promoted commit. The `feedback link` workflow links feedback to any issue we file that cites its request id, which the Apollo card's File issue link adds.
4. If beta shows a problem, revert or fix forward on main. Production never received it.

For a hotfix, promote with `--soak-minutes 0`. Do not run `eas update` against the production channel: it skips beta and leaves the web app behind. An update only reaches installs with a matching runtime, so after a native change merges, installs need new binaries before they get updates again. Percentage rollouts (`--rollout-percentage`) become worthwhile once there is a real user base.

Do not republish a preview update group to production. Preview has its own app identifier, runtime fingerprint, and RevenueCat Test Store key, so it installs beside the store app and `pnpm ota:preview` checks behavior but does not prove production compatibility. Test real store purchases with a TestFlight or Play internal production build.

## Backports (fixes for older runtimes)

The train publishes only for main's runtime, so installs on an older binary keep the last update their runtime got. To bring them a merged JS-only fix:

1. `pnpm release:backport list` shows the runtimes of store releases, read from the published GitHub release manifests below, and the commit each runs: its newest production update, or the build's commit if it never got one. Main's runtime is skipped, since the train covers it. `--all` adds every runtime EAS knows.
2. `pnpm release:backport <sha...>` checks out each of those commits, cherry-picks the fixes, typechecks, runs related tests, and exports the bundle. It publishes nothing. A target fails if the checkout does not fingerprint to its runtime, the pick conflicts, or the pick changes the fingerprint (the fix is not JS-only for that binary).
3. `--rehearse` also publishes to `backport-rehearsal`, which no channel reads, and checks that EAS filed each update under the intended runtime.
4. `--yes` publishes to beta and pushes a `backport/<commit>` tag so a later backport can build on it. To see it on a device, turn on Beta updates in an older store build.
5. `pnpm release:backport promote --yes` republishes those beta groups to production if Sentry has no new issues from them. `release:promote` ignores backports.

Narrow it with `--target ios:337e20e1`. A local build EAS never saw needs its full runtime and commit: `--target ios:<runtime>@<commit>`.

## Beta updates (opt-in OTA)

Production builds have a hidden Beta updates switch: tap Version in Settings five times. It points that install at the `beta` channel, which runs the production build, runtime, and Convex backend. Settings and Sentry show `beta` as the channel after a restart. The beta workflow publishes every merge, so nothing is published to beta by hand.

If a beta update crashes during launch, expo-updates falls back to the previous working update, and the player can turn the switch off. For any other bad beta update, revert on main, or roll it back with `eas update:rollback <beta-update-group-id>` while the fix lands.

## Native releases (fingerprint changed)

1. Build preview binaries: `eas build --profile preview` and `eas build --profile preview:device`.
2. Run the Maestro smoke suite and a manual device pass on iOS and Android. This checks behavior, not the production identity or runtime.
3. Build production binaries from main's tip: `pnpm release:native` settles the version without tagging, prints a testing brief (`pnpm release:brief`) of native, player-facing, and backend changes since the last tagged release, and builds and submits both platforms on EAS to TestFlight and Play internal testing. For local builds, run `pnpm ios:production` and `pnpm android:production` from the same commit, then `eas submit`. Play receives Android as a draft on the internal track; start that release in Play Console so testers get it. If testing turns up a bug, merge the fix to main and rebuild: the untagged version stays as is while EAS increments the build number and version code.
4. Confirm the runtime and production channel in Settings on those exact binaries, then repeat the manual smoke pass using the testing brief (`pnpm release:brief`, or `--since <sha>` to diff against an earlier candidate).
5. Write the release notes: update `whatsNew` in `src/i18n/en/storefront.ts`, run `pnpm i18n:translate`, and merge it. Once the builds reach the stores, `pnpm store:pull`, `pnpm store:apple`, and `pnpm store:push` send the App Store text for this version without touching its screenshots or previews; leave media in App Store Connect alone until the push finishes, since push deletes previews the pull did not see. `pnpm store:play` names the newest internal release; once that is the build you will promote, `--apply` puts the notes on it, and promoting it carries them along. Apple locks the text once the version is in review.
6. Tag the winning commit and promote those exact builds to the stores after acceptance: `pnpm release:tag [commit]` previews `v<version>` from `package.json` at that commit (even if main has moved on), and `pnpm release:tag <commit> --yes` creates and pushes the tag. Start public store releases with a staged rollout. The runtime version comes from the native fingerprint; any native change automatically requires a new binary before updates flow again.
7. Once a platform's rollout reaches everyone, record it so installs on older runtimes show Update app in the More menu: `pnpm release:live` previews the record for each platform, and `pnpm release:live android --yes` (or `ios`) writes it to production. It takes the runtime from the fingerprint of the version's `v<version>` tag (pushed by `pnpm release:tag`) with the production profile's environment from `eas.json`, so local builds that never reached EAS work too. It records `package.json`'s version unless you pass one. Recording it mid-rollout would send players to a store page that has no update for them yet. A version bump on the same runtime shows nothing, since OTA already covers it.
8. On Android, Update app downloads the new binary inside the app through Play's in-app updates, then the player restarts into it from the update toast or Settings. When Play reports no update for the install, usually because it was not installed from Play, the row opens the Play listing instead. Preview and dev builds never show the row. To test, upload build N to Play internal app sharing and install it from its link, upload N+1 with a higher version code, open N+1's link on the device without installing, then launch the app. Update app still needs a `storeReleases:live` record ahead of build N on the Convex deployment it talks to.

## Versions

The app version lives in `package.json`. EAS keeps the iOS build number and Android version code on its servers and bumps them on every production build, local or cloud.

Production builds settle the version first (`scripts/release-native.cjs`) without creating or pushing a git tag. Tags are pushed only once a candidate is accepted for the stores:

- Building from a commit that `v<version>` already tags reuses it, so iOS and Android, or a retried build, match.
- Building from main's tip when `v<version>` does not exist yet reuses `package.json`'s version with no bump PR and no tag. That lets multiple TestFlight and Play internal candidates share one version while EAS bumps build numbers, and lets hand-merged minor or major bumps (`pnpm version minor --no-git-tag-version`) stick.
- Building from main's tip when `v<version>` already tags an older commit bumps the patch. `main` only takes pull requests, so the script opens `chore(release): v<version> [skip ci]` from `release/v<version>` and squash-merges it without tagging. The skip keeps the bump from redeploying Convex and republishing beta. If main moves during the merge, run it again to build the new tip.
- Once a candidate is ready for the stores, `pnpm release:tag <commit> --yes` tags that commit with `v<version>` using `package.json` from that commit, so later merges on main do not get in the way.

To put an unmerged branch in front of testers, build its pushed commit with `pnpm ios:production --off-main` and submit it with `eas submit`. The build skips the bump PR and the tag. It takes the next patch when the current version is tagged, since that version may already be live, and passes it to `app.config.ts` as `SCRYVE_APP_VERSION`. TestFlight sends it to every group with automatic distribution, and production updates from main reach it only once main shares its runtime.

Builds need a clean tree. The fingerprint skips the version (`ExpoConfigVersions` in `fingerprint.config.js`), so a bump alone does not change the runtime or cut installs off from OTA updates.

## Release record

Every store release gets its `v<version>` tag from `pnpm release:tag` once a candidate is accepted. Give it a published GitHub release whose notes contain this manifest; backports target the runtimes it lists. Keep TestFlight-only versions as drafts:

```
git-sha:
app-version:
ios-build-number:
android-version-code:
runtime-version:
eas-build-id-ios:
eas-build-id-android:
convex-deploy-commit:
sentry-release:
```

## Convex deploys

The beta workflow (`.github/workflows/beta.yml`) deploys Convex to production with the `CONVEX_DEPLOY_KEY` repository secret before it publishes the app to beta. Merging to main is a production backend release. If the deploy fails, nothing is published.

It skips the deploy only when the beta run that finished last succeeded and `convex/`, `pnpm-lock.yaml`, and `package.json` other than its `version` match that run's commit (`scripts/convex-backend.cjs`). A root `convex.json` always deploys, since it can move the functions. A burst of merges skips runs, so comparing with the previous commit could miss a backend change. Any other outcome, including a failed lookup, deploys.

Cloudflare Pages builds the web app with `pnpm build:pages` (`scripts/pages-build.cjs`). Pages' production branch is `production`, which moves only on promotion. Preview builds are off in Cloudflare (preview branch setting: None) to stay on the free tier, so main and PR branches get no web preview. To check a web-only change before promotion, export the values in `.env.development` and `.env.local`, build it with `pnpm build:web:pages`, and serve `dist/` with `npx wrangler pages dev dist`. The preview rules below apply only if they are turned back on:

- **Production (`production`):** builds the web app against production Convex (`EXPO_PUBLIC_CONVEX_URL` in the Pages Production environment) without deploying. It trails main, so pushing its older backend would roll production back.
- **Preview, backend changed:** when `convex/`, `pnpm-lock.yaml`, or `package.json` other than its `version` differs from main's tip, pushes to a preview deployment named after the branch with the preview `CONVEX_DEPLOY_KEY`. Previews start with no data. The preview default env var `CARD_CATALOG_SYNC=off` skips the scheduled card dataset sync and deck catalog refresh, so Lorcana and Flesh and Blood have no cards until a branch opts in with `npx convex run --preview-name <branch> cardDatasetSync:sync '{"game":"lorcana"}'` or unsets the var on that preview. The `convex preview cleanup` workflow deletes a preview when its branch is deleted, and its daily sweep deletes previews whose PRs are all closed. Convex deletes any left 5 days after creation. Push the branch again to recreate one. The workflow needs a Convex team access token as the `CONVEX_TEAM_TOKEN` secret in the `convex-preview-cleanup` environment, which is limited to main.
- **Preview, backend matches main** (including main itself): pushes to the shared staging dev deployment with `CONVEX_STAGING_DEPLOY_KEY` (Preview environment only, scoped to `deployment:deploy`). Staging keeps its data and does not count against the deployment cap. Without that variable, every branch gets its own preview.

Convex schema and function changes must follow the compatibility rules in AGENTS.md. Because every merge that changes the backend deploys:

- Give each step of an expand-and-contract rollout its own PR and merge them in order. A squash merge cannot preserve an intermediate checkpoint.
- Check removed or renamed functions against installed clients before merging. Convex does not block them.
- Use staged indexes on large tables. A blocking index backfill can time out the deploy.
- Before publishing a binary, confirm the beta workflow for the backend it needs succeeded.
- Undo a bad deploy by merging a revert or forward fix. Server data does not roll back.
- Run `npx convex deploy` against production by hand only to recover from a failed beta workflow.

`convex-deploy-commit` in the release record is the newest main commit whose beta workflow ran the deploy. Later runs that skipped it ship that same backend.

## Scryve Pro rollout

RevenueCat owns purchase status. Convex verifies it through the subscriber API and
updates all Pro features together, including the legacy `unlimited_decks` flag.
Existing clients keep their current API contracts and cached offline access.

1. In RevenueCat, attach every Pro store product to the exact entitlement identifier
   `Count Pro`. Configure the `default` offering with `$rc_monthly` and `$rc_annual`
   packages and make it the default offering. Store product identifiers
   must match the stores; the package identifiers above are RevenueCat identifiers.
   Configure its paywall and Customer Center for the app's existing billing UI.
   Keep `default` and its published paywall limited to monthly and regular yearly.
   In a separate non-default `foil_supporter` offering, include only the
   `foil_yearly` package with a US$500 auto-renewing yearly web subscription
   attached to the same `Count Pro` entitlement. Its unlisted web entry is
   `/play/foil-supporter/`, with no links in ordinary app navigation. The account
   screen labels active `foil_yearly` access as Scryve Foil on web and mobile.
   Keep this product mapped only to the web billing app. Never add a Foil product
   to Apple, Google Play, or the Test Store, or target this offering as the default.
   For commercial tiers, configure two separate non-default RevenueCat Billing web
   offerings and two exact entitlement identifiers:
   - **`Scryve Vendor` (`vendor` offering):** monthly (`$rc_monthly`, product
     `vendor_monthly`, US$9.99/month) and yearly (`$rc_annual`, product
     `vendor_yearly`, US$99.99/year). Attach both Vendor products to **both** the
     `Scryve Vendor` and `Count Pro` entitlements so existing and updated clients
     grant all Pro features alongside the 500,000-record sync cap.
   - **`Scryve Store` (`store` offering):** monthly (`$rc_monthly`, product
     `store_monthly`, US$24.99/month) and yearly (`$rc_annual`, product
     `store_yearly`, US$249/year). Attach both Store products to **all three**
     entitlements (`Scryve Store`, `Scryve Vendor`, and `Count Pro`) so active
     Store subscribers receive Store, Vendor, and Pro access everywhere.
   Their unlisted web entry is `/play/vendor/`, with no links in ordinary app
   navigation; the page reads live prices from the `vendor` and `store` offerings
   and shows an unavailable state per tier until its offering is published. The
   account screen labels active access in precedence order: `Scryve Store`, then
   `Scryve Vendor` or `Scryve Foil`, then `Scryve Pro`. Configure RevenueCat
   Billing's Customer Portal to allow plan changes across web subscriptions
   (`monthly`, `yearly`, `foil_yearly`, `vendor_monthly`, `vendor_yearly`,
   `store_monthly`, and `store_yearly`) so existing web Pro, Foil, and Vendor
   subscribers can switch tiers from Manage subscription without double-billing.
   Apple App Store and Google Play Pro subscribers cannot switch stores inside
   RevenueCat Billing; they must cancel in their mobile store and purchase on
   `/play/vendor/` after their Pro access expires. Keep Vendor and Store
   products mapped only to the web billing app; never add them to Apple, Google
   Play, or the Test Store, or make `vendor` or `store` the default offering.
   Set `EXPO_PUBLIC_REVENUECAT_WEB_API_KEY` in the web build environment to the
   RevenueCat Billing public key. Use its `rcb_sb_` sandbox key for isolated web
   purchase testing; the shared Test Store key does not load web billing products.
2. In each Convex deployment's Settings → Environment Variables, set
   `REVENUECAT_SECRET_API_KEY` to a RevenueCat key that can read v1 subscriber info
   (the Test Store SDK key works for QA; a v1 secret API key also works),
   `REVENUECAT_WEBHOOK_AUTH` to a random secret header value such as `Bearer <secret>`,
   and `REVENUECAT_ENVIRONMENT` to `SANDBOX` for isolated testing or `PRODUCTION`
   for production. The default is `PRODUCTION`. Never expose these secrets through
   `EXPO_PUBLIC_*` variables.
3. Deploy schema expansion checkpoint `85ab031` first: the new
   `revenueCatCustomerStates` and `revenueCatWebhookEvents` tables and their indexes.
   Preserve this checkpoint when merging. Then deploy the backend code
   before releasing the client. No existing fields or functions are removed.
4. In RevenueCat → Integrations → Webhooks, add a configuration pointing to
   `https://<deployment>.convex.site/revenuecat/webhooks`. Set its Authorization
   header to the **exact** `REVENUECAT_WEBHOOK_AUTH` value, including `Bearer ` if
   used. Select all event types and the relevant apps. Use separate configurations
   for the sandbox and production URLs, each filtered to its matching environment.
   Webhooks are included in RevenueCat's current Pro plan, which starts free up to
   $2,500 in monthly tracked revenue, then charges 1% under its published pricing.
   Some legacy free plans exclude webhooks; check the account's actual plan before
   changing the integration. See [RevenueCat pricing](https://www.revenuecat.com/pricing).
5. Clerk needs no new premium claims or billing configuration. Keep the existing
   Convex integration with audience `convex`, the matching `CLERK_FRONTEND_API_URL`,
   and the `user.created` / `user.updated` webhook at `/clerk/webhooks`. RevenueCat's
   app user ID must remain the Clerk user ID, as the app already configures it.
6. Verify an isolated sandbox purchase, restore, renewal, cancellation before expiry,
   expiration, and transfer. Check `entitlements.current` and deck capacity as well
   as the device paywall. For Scryve Vendor and Scryve Store, complete sandbox
   purchases through `/play/vendor/` using the `rcb_sb_` key against a `SANDBOX`
   Convex backend, and confirm `entitlements.current` returns `vendor: true,
   store: false` for Vendor and `vendor: true, store: true` for Store alongside
   Pro features, the account screen shows `Scryve Vendor` or `Scryve Store`, and
   `sync.push` accepts live records above the standard 100,000 cap up to 500,000
   for both tiers. Also verify a sandbox Vendor-to-Store plan change through the
   Customer Portal updates `entitlements.current` to `store: true`. Send the same webhook twice and
   confirm no duplicate grants. A dashboard test event checks delivery and
   authorization only; it does not prove entitlement sync.
7. Publish the client after backend verification. It checks existing subscribers
   when billing and the signed-in profile are ready, after purchase or restore,
   and after reconnect. Older clients gain server access through webhooks; for an
   existing subscriber without a new event, open the updated client to sync
   their current status. RevenueCat's Retry action applies to failed or retrying
   deliveries, not arbitrary successful historical events.

The endpoint waits for a bounded RevenueCat fetch and the atomic database update
before acknowledging delivery. Failed fetches return non-200 so RevenueCat retries.
If retries are exhausted, repair the configuration and use RevenueCat's Retry
action. A cancellation preserves access until RevenueCat's entitlement expires,
including an active billing grace period. Sandbox transactions never grant access
on the production backend.

Setup references: [RevenueCat webhooks](https://www.revenuecat.com/docs/integrations/webhooks),
[entitlements](https://www.revenuecat.com/docs/getting-started/entitlements),
[offerings](https://www.revenuecat.com/docs/offerings/overview), and
[REST API v1](https://www.revenuecat.com/docs/api-v1).

## Deck sync rollout

1. Deploy schema expansion checkpoint `cc26f1873b5826cd41def31d68bc5f21772b580c` first. It adds optional deck sync fields, the receipt table, and the staged `decks.by_owner_and_sync_id` index. Wait for that index to finish backfilling before deploying the subsequent backend commit that activates and queries it. Preserve both commits when merging the backend PR.
2. Deploy the backend with `decks:syncPage` and `decks:syncWrite`, including the owner-tagged query responses and `expectedOwnerId` write guard from the persisted-shelf PR, before enabling deck sync or publishing a client that uses those endpoints. Existing clients continue using the original deck endpoints.
3. Keep the client flag disabled until a development-device pass verifies offline metadata edits, restart with pending writes, reconnect, conflicting edits, remote deletion, and account switching. Offline creation, deletion, and card/version editing are outside this rollout.
4. Retain operation receipts for as long as a client can replay pending writes. Do not add a time-based purge without defining a supported offline/retry window. Account deletion removes the owner's receipts in batches.

Merging deploys Convex but does not enable client sync.

## Moderation retention rollout

1. Check the production deploy history for the PR #83 expansion checkpoint (`3c542e1`). If it is not live, deploy that checkpoint first. Confirm
   `gameCommanderClaims.by_actor_user`,
   `gameCommanderClaims.by_resolved_by_user`, and
   `moderationReports.by_retention_expires_at` have finished staging in the
   target deployment before deploying current main.
2. Deploy current main at or after `25ae2de` as an explicit Convex release. This activates retention enforcement and deploys `games:updateLobbySettings` for the merged PR #107 client. Record the expansion and current-main deployment commits.
3. The retention backfill was retired on 2026-10-02 after production showed 0
   documents in `moderationReports` needing it. Reports now receive
   `retentionExpiresAt` when resolved. Verify that the daily purge is scheduled.
4. Confirm `games:updateLobbySettings` is live before publishing any client from PR #107. Publish the updated privacy disclosure only after retention enforcement is live. Follow the OTA or binary release steps above.

These are separate authorized release actions. Merging a PR does not authorize
an incidental production command.

## Account deletion webhook protection rollout

1. Deploy the schema-only expansion checkpoint `0b8f313793dbdef7fa809b6311f669e9b2491d61` from PR #112. It adds the optional `accountDeletionReceipts.deletedIdentityHash` field and stages `by_deleted_identity_hash`. Wait for the staged index backfill to finish before deploying the following server-fix commit, which activates and queries it. Preserve both commits when merging PR #112 so the expansion checkpoint remains available.
2. Deploy the server fix before publishing the revised privacy disclosure. Verify in a development deployment that delayed profile webhooks are ignored during deletion and after the receipt says completed.
3. Keep the deletion hash when retaining or cleaning up receipts. Removing it allows delayed events to recreate profiles. Existing completed receipts contain no account identifier, so past deletions cannot be backfilled from those receipts. This fix protects deletions completed after the server change is deployed.

## Incident response

**Bad OTA update:** Roll back to the previous update or the embedded update (`eas update:rollback`). Never roll back past the update that added Arabic: it saves a forced right-to-left flag that older bundles never clear, so Arabic phones would stay mirrored. Fix forward instead.

**Bad native binary:** Halt the staged store rollout and prepare a fixed binary. Disable affected cloud features if possible.

**Bad Convex deploy or migration:** Roll FORWARD with backward-compatible server code. A client rollback does not repair server data.

## Optional PostHog analytics

Before setting `EXPO_PUBLIC_POSTHOG_KEY` and `EXPO_PUBLIC_POSTHOG_HOST` for a release:

- Configure the chosen PostHog region and a maximum 90-day event retention period. Confirm the privacy policy matches the project configuration and provider agreement.
- Update App Store privacy details and Google Play Data safety for optional product interaction data and installation identifiers. Review the privacy and web storage policy changes before publishing.
- Use a separate development PostHog project to check opt-in, offline capture followed by reconnect, and opt-out with queued events. Never use the live analytics project for development checks.
- Measure cold start, first gameplay action, frame time, stored queue size, and upload batches with analytics off and on in the same development build. SDK initialization and event processing are scheduled after the current task, but that is not a measured performance guarantee.

The explicit events are `app_opened`, `game_started`, `game_completed`, `game_abandoned`,
`connection_attempt`, `deck_used`, `stats_viewed`, `dice_rolled`, `deck_browse_empty`, `card_scan_completed`, `store_checkout_opened`, `rules_search`, `rules_opened`, `rules_closed`, `keyword_viewed`, `card_search`, `card_picked`, `recap_share_tapped`, and `recap_shared`. A local start means the first
accepted gameplay action, not rendering the fresh board. Completed local games include
`end_source`: `game_menu`, `new_game_prompt`, or `stale_game_prompt`. A cancelled
prompt does not label a later manual finish. Connected completion observations
use `unknown` because the observing client does not know the finishing player's
entry point. This describes the UI path, not the player's motivation. Local
`game_completed` and `game_abandoned` (a started game discarded instead of finished,
sent once Undo is no longer offered; `event_match` when an event match replaced it)
also say how the game went: `duration_ms` from the first life change to the end,
`idle_ms` since the last one, `change_count` and `undo_count`, `result` (`win`,
`draw`, `none`), `lowest_life_pct` and `seat_out` for the seat nearest defeat, and
whether commander damage was used and whether counters or the round clock were on
the board at the end. A stale-prompted
game with a long `idle_ms` and `seat_out` was likely finished but never closed. Every
event carries the device's `local_hour` and `weekday`, since timestamps are UTC
and geoip is off. Connected starts and
completions count observations per consenting installation, not unique games or
all players at the table. Historical views do not emit game events. Stats events
mean a visit to history or a loaded deck page showing its record, not proof the
player read the stats. A saved deck and an assigned deck are separate from browsing. Dice events name the
tool and system only. `deck_browse_empty` fires when an unsearched Browse
list answers with no decks, naming the game, format, and catalog status, so an empty
Browse screen can be told apart from a format that really has no lists.
`recap_share_tapped` counts taps on a finished game's Share button, and
`recap_shared` a share the sheet reports as sent, which only iOS and web report. Both
carry only the common properties, such as `platform`.
`card_scan_completed` fires when the card scanner closes (prerelease builds only). It carries counts and booleans, never card names: cards added (including any later fixed with Wrong card), not added, skipped as already in the deck, fixed, printing/finish edits, collector-strip fallbacks, skipped token frames, reads, reads where the card was outlined, size-rejected frames, whether zoom or the torch was used, the session length, the phone's peak heat (`nominal` to `critical`) and how many heat changes it reported (both omitted when the camera reports none), average camera frame processing latency and its sample count (omitted when a camera binary does not report it), and same-card repeat counts split into explicit +1 / add-another taps versus automatic re-adds after a blank reset in gap buckets from the previous add.
`store_checkout_opened` fires when Buy missing on a deck hands its cart to a store (prerelease builds only). It names the store (`tcgplayer` or `cardkingdom`) and carries counts, never card names: copies sent, cards left out because the store doesn't list them or no card matches their name, and the estimated total in cents.
Rules search runs on the device, so these events are the only record of it.
`rules_search` fires once a search settles (1.5s without typing), when a result is opened, or
when the rules screen closes. It carries the system, `result_count` (capped at 50), and
`top_results`, the first three rule ids (`glossary` for a glossary term), and `query`, the
search text lowercased and cut to 80 characters. Each result opened from a search sends
`rules_opened` with its `rank`, the `rule` and `query`, and `open_count`, the number of results opened from that
search so far, so `open_count` 2 or more means the first pick was wrong. A glossary term
answers in place, so a search with no open is not always a miss. `rules_closed` fires once
when the native rules screen closes after at least one rule was opened, from a search, a
section, a reference, or a deep link: `rule_path` lists those rule ids in tap order (the
last 10), `rule` is the last one read, `open_count` how many were opened, `query` the
search text at the last open when that open came from a search, and `dwell_ms` /
`last_rule_ms` the time since the first and last open. `keyword_viewed` fires when
a Magic keyword on a card opens its definition, naming the keyword's rule id.
Card search follows the same pattern for the text a player types, minus the filter terms it reads:
`card_search` carries the system, `result_count`, and `query`, and each result added or opened
from it sends `card_picked` with its `rank`, the `card` name, the `query`, and `pick_count`.

Use `consent_source = first_use` for activation cohorts from the optional, unchecked
choice on the first-use legal screen. `consent_source = settings` includes existing
players and must not be labeled new players. Retention is per installation, not
per person; reinstalling or clearing storage can create a new installation. Players who decline or never
reconnect remain unmeasured. No activity before consent is backfilled. Use event
timestamps rather than ingestion times for offline cohorts.

Usage sharing is a device preference, separate from legal acceptance and sign-in.
The SDK stays unloaded without consent and build configuration. No PostHog replay
plugin or provider is installed. Sentry diagnostics retain their existing behavior.
For analytics deletion requests, locate events using the Analytics ID the player
provides from Settings; these IDs are intentionally not linked to account IDs.

## Native store review prompts

`expo-store-review` requires a new native binary before shipping this change via OTA.
The app counts the first five distinct completed local or connected games on the
installation, independent of analytics consent and game outcome. Abandoned games
and previously finished connected games loaded from history do not count.

After the threshold, a finished summary must stay focused for two seconds with
no app dialog open. Leaving the screen or backgrounding the app cancels the
pending request. Web and development mode skip prompting. The app persists one
request attempt per installation, even if the store declines to display it or the
native call fails; it does not track whether a review was submitted.

Verify the native prompt on iOS and Android using their supported store-review
test distribution paths. TestFlight does not display the iOS review prompt, and
the stores may suppress prompts based on their own quotas. Unit tests cover our
eligibility and cancellation logic, not whether the OS displays its dialog.
