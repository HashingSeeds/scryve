# Store asset capture flows

## App Store screenshots and preview (goldie)

`scenes/` holds one Maestro flow per store screenshot, plus `preview.yaml` for the app preview video. `goldie/render-v6.py` frames and captions the captures using device frames from goldie (the mchisolm0/goldie fork at `$GOLDIE_ROOT`, default `~/oss/goldie`) and captions from `src/i18n/<language>/storefront.ts` (`screenshots`). Every language's captures show the app running in that language.

Place a local card photo at `goldie/scan-photo.jpg` (gitignored so third-party card art is never committed) before running the `scan` flow.

```bash
pnpm convex:local                # in the background; the build bakes in its URL
./goldie/build-ios.sh            # Release iOS simulator app with prerelease features off
./goldie/build-android.sh        # Release Android emulator APK with prerelease features off
node goldie/seed.cjs             # riley's decks, games and named bots, then a snapshot
bun goldie/maestro.ts            # every device and locale; --device, --locale, --flow, --no-scenes, --no-preview
mise x uv -- uv run --with pillow python3 goldie/render-v6.py
```

`goldie/maestro.ts` signs riley+clerk_test@sow.care in once per simulator or emulator (`GOLDIE_STORE_PASSWORD`, from the shell or `~/.argent/secrets.env`), restores the seed snapshot before each language, and serves `goldie/table.mjs` so flows can seat and play bots. `goldie/render-v6.py` writes the framed tiles for `iphone-6.9`, `iphone-6.3`, `ipad-13`, and `pixel-10-pro` (plus contact sheets in `goldie/out/strips/`) under `goldie/out/`.

To redo only the first tile, first prepare the Android emulator. It imitates a Pixel 9a's round screen corners, and the board clips seat 3's last prize pip to match. Turn both overlays off, replacing `emulator-5554` with the first emulator that `adb devices` lists as `device`, which is the one the runner uses:

```bash
adb -s emulator-5554 shell cmd overlay disable com.android.internal.emulation.pixel_9a
adb -s emulator-5554 shell cmd overlay disable com.android.systemui.emulation.pixel_9a
```

The emulator turns both back on a few seconds after it boots. Before capturing, check that `adb -s emulator-5554 shell cmd overlay list | grep pixel_9a` still shows `[ ]` for both.

Then capture its four boards and render just that tile:

```bash
bun goldie/maestro.ts --no-preview --flow commander-damage,board-points,board-hp,board-twenty
mise x uv -- uv run --with pillow python3 goldie/render-v6.py --opener-only
```

Tiles 5 and 6 show `board-life` inside a round-cornered phone frame. After rendering the first tile, run both commands again with `enable`, then recapture `commander-damage` before a full render.

## Board captures

The capture suite prioritizes the in-game board at three representative player counts:

- `01-two-player-game.png`
- `02-five-player-game.png`
- `03-six-player-game.png`
- `04-six-player-controls.png` (phone only)

`_CaptureGame.yaml` resets application state, creates the requested game, changes two life totals, waits for animations to settle, and captures the board. `CapturePhone.yaml` and `CaptureTablet.yaml` run that helper for 2, 5, and 6 players.

## Google Play capture profiles

Run these against a dedicated emulator, always passing its ID explicitly:

```bash
# Phone and 7-inch upload assets: 1080 × 1920
adb -s emulator-5554 shell wm size 1080x1920
adb -s emulator-5554 shell wm density 420

# 10-inch upload assets: 1440 × 2560
adb -s emulator-5554 shell wm size 1440x2560
adb -s emulator-5554 shell wm density 560

MAESTRO_APP_ID=com.sowinghope.count maestro test \
  --device emulator-5554 \
  .maestro/store-assets/CaptureTablet.yaml

# Restore the emulator afterward.
adb -s emulator-5554 shell wm size reset
adb -s emulator-5554 shell wm density reset
```

The current app has a large-logical-width layout defect: at lower tablet densities, five- and six-player cards render their marks and controls but omit the life-total numerals. The compact logical-density profiles above keep the real game board visible while producing Google Play-compliant pixel dimensions. Fix that responsive breakpoint before using native large-screen-density captures.

## Apple in-app purchase review screenshot

Apple's review screenshot is an internal review artifact, not a public product-page screenshot.
`CaptureAppleReview.yaml` preserves the installed app's state, opens the live Scryve Pro
paywall, and captures both subscription choices to:

```text
.maestro/screenshots/apple-review/count-pro-paywall.png
```

Prerequisites:

1. Use an iPhone simulator whose native pixel dimensions match an App Store screenshot size.
2. Install a build with bundle ID `com.sowinghope.count` and the production RevenueCat iOS key.
3. Sign into a non-Pro Clerk test account before running the flow.
4. Set the launch destination to Play in Settings. Resolve any stale game through the normal UI, then relaunch once to confirm the board opens without a "Continue game?" prompt. Choosing Continue alone does not persist that choice across relaunches. The capture preserves app state; keep the account signed in.
5. Publish the RevenueCat paywall for the `default` offering.

Run:

```bash
pnpm run capture:apple-review
```

The same screenshot may be uploaded as the App Review screenshot for `monthly` and `yearly`
because it clearly shows both subscriptions. Regenerate it when the paywall or product
presentation materially changes.
