#!/bin/sh
# Builds the Android emulator APK that goldie's captures install: Release JS bundle (production
# identifiers, no Metro or LogBox), arm64-v8a only, with debuggable=true on the release manifest
# so `adb shell run-as` can seed local card SQLite databases for store captures. Talks to this
# worktree's local Convex backend via `adb reverse tcp:3210 tcp:3210`.
set -eu
cd "$(dirname "$0")/.."

set -a
. ./.env.development
. ./.env.development.local
set +a
case "$EXPO_PUBLIC_CONVEX_URL" in
  http://127.0.0.1:*) ;;
  *) echo "Point .env.development.local at pnpm convex:local first" >&2; exit 1 ;;
esac
unset EXPO_PUBLIC_POSTHOG_KEY EXPO_PUBLIC_POSTHOG_HOST EXPO_PUBLIC_REVENUECAT_API_KEY
export APP_VARIANT=production SCRYVE_PROFILE_BUILD=1 EXPO_NO_DOTENV=1 \
  EXPO_PUBLIC_INVITE_ORIGIN=https://scryve.sow.care \
  EXPO_PUBLIC_SENTRY_ENVIRONMENT=production EXPO_PUBLIC_SENTRY_DSN= SENTRY_DISABLE_AUTO_UPLOAD=true

git apply goldie/scan-photo-android.patch
trap 'git apply -R goldie/scan-photo-android.patch' EXIT

npx expo prebuild --platform android
# Enable run-as on the capture APK while keeping Release JS bundling (no dev menu or LogBox).
python3 - <<'PY'
p = "android/app/build.gradle"
s = open(p).read()
if "debuggable true" not in s:
    s = s.replace("release {\n", "release {\n            debuggable true\n", 1)
    open(p, "w").write(s)
PY
(cd android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a --no-daemon)
rm -rf build/goldie-android && mkdir -p build/goldie-android
cp android/app/build/outputs/apk/release/app-release.apk build/goldie-android/Scryve.apk
echo "Built build/goldie-android/Scryve.apk"
