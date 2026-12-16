import type { ConfigContext, ExpoConfig } from "expo/config"
import {
  AndroidConfig,
  CodeGenerator,
  IOSConfig,
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
  withMainActivity,
  withXcodeProject,
} from "expo/config-plugins"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

import { APP_ICON_VARIANTS, appIconAssets } from "./src/features/appIcon/appIconVariants.ts"
import permissions from "./src/i18n/en/permissions.ts"
import { resources } from "./src/i18n/resources.ts"

const IS_DEV = process.env.APP_VARIANT === "development"
const IS_PREVIEW = process.env.APP_VARIANT === "preview"

function readGitRef(args: string[]): string | undefined {
  try {
    return (
      execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() ||
      undefined
    )
  } catch {
    return undefined
  }
}

/** why: safe only because fingerprint.config.js skips ExpoConfigExtraSection; otherwise notes change the runtime. The commit lets later updates skip notes this build already has. */
const RELEASE_NOTES: { notes: string[]; newSince: Record<string, number> } | null = process.env
  .RELEASE_NOTES
  ? JSON.parse(process.env.RELEASE_NOTES)
  : null
const nonEmpty = (value: string | undefined) => value?.trim() || undefined
const RELEASE_COMMIT =
  nonEmpty(process.env.EAS_BUILD_GIT_COMMIT_HASH) ?? nonEmpty(process.env.GITHUB_SHA)
const DEV_GIT_SHA =
  IS_DEV || IS_PREVIEW
    ? (nonEmpty(process.env.EXPO_PUBLIC_GIT_SHA) ??
      RELEASE_COMMIT ??
      readGitRef(["rev-parse", "HEAD"]))
    : undefined
const DEV_GIT_BRANCH =
  IS_DEV || IS_PREVIEW
    ? (nonEmpty(process.env.EXPO_PUBLIC_GIT_BRANCH) ??
      readGitRef(["rev-parse", "--abbrev-ref", "HEAD"]))
    : undefined

function normalizeHttpsOrigin(value: string | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value.trim())
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/"
    )
      return null
    const port = url.port ? `:${url.port}` : ""
    return `https://${url.hostname.toLowerCase()}${port}`
  } catch {
    return null
  }
}

const getAppName = () => {
  if (IS_DEV) {
    return "Scryve (Dev)"
  }
  if (IS_PREVIEW) {
    return "Scryve (Preview)"
  }
  return "Scryve"
}

const getUniqueIdentifier = () => {
  if (IS_DEV) {
    return "com.sowinghope.count.dev"
  }
  if (IS_PREVIEW) {
    return "com.sowinghope.count.preview"
  }
  return "com.sowinghope.count"
}

const getAppScheme = () => {
  if (IS_DEV) {
    return "scryve-dev"
  }
  if (IS_PREVIEW) {
    return "scryve-preview"
  }
  return "scryve"
}

const getLegacyAppScheme = () => {
  if (IS_DEV) {
    return "count-dev"
  }
  if (IS_PREVIEW) {
    return "count-preview"
  }
  return "count"
}

/** why: expo-alternate-app-icons writes only PNGs. Xcode uses an Icon Composer file named like an alternate icon in place of its PNG set, and renders it for iOS before Liquid Glass. */
function withLiquidGlassAlternateIcons(config: ExpoConfig, projectRoot: string): ExpoConfig {
  const glassIcons = APP_ICON_VARIANTS.map(({ name }) => ({
    name,
    source: path.join(projectRoot, "assets/images/app-icons", `${name.toLowerCase()}.icon`),
  })).filter(({ source }) => existsSync(source))
  if (glassIcons.length === 0) return config

  const withCopiedIcons = withDangerousMod(config, [
    "ios",
    (config) => {
      const { platformProjectRoot, projectName = "" } = config.modRequest
      for (const { name, source } of glassIcons) {
        cpSync(source, path.join(platformProjectRoot, projectName, `${name}.icon`), {
          recursive: true,
        })
      }
      return config
    },
  ])
  return withXcodeProject(withCopiedIcons, (config) => {
    const { projectName = "" } = config.modRequest
    for (const { name } of glassIcons) {
      IOSConfig.XcodeUtils.addResourceFileToGroup({
        filepath: `${projectName}/${name}.icon`,
        groupName: projectName,
        project: config.modResults,
        isBuildFile: true,
      })
    }
    return config
  })
}

/**
 * why: Auto Backup saves only the local card database (expo-sqlite's files/SQLite: the collection, guest
 * decks and cached card details) and the MMKV store "scryve-backup". Other app state stays on the device:
 * SDK sessions and secure-store's Keystore-bound values do not survive a restore, the default MMKV store
 * holds device ids, push registration and outboxes, and expo-updates' bundles in files/.expo-internal would
 * pass the 25 MB quota, so Android would skip the backup.
 */
function withAndroidBackupRules(config: ExpoConfig): ExpoConfig {
  const include = ["SQLite", "mmkv/scryve-backup", "mmkv/scryve-backup.crc"]
    .map((file) => `<include domain="file" path="${file}"/>`)
    .join("")
  const files = {
    backup_rules: `<full-backup-content>${include}</full-backup-content>`,
    data_extraction_rules: `<data-extraction-rules><cloud-backup>${include}</cloud-backup><device-transfer>${include}</device-transfer></data-extraction-rules>`,
  }

  const withRuleFiles = withDangerousMod(config, [
    "android",
    (config) => {
      const dir = path.join(config.modRequest.platformProjectRoot, "app/src/main/res/xml")
      mkdirSync(dir, { recursive: true })
      for (const [name, xml] of Object.entries(files)) {
        writeFileSync(
          path.join(dir, `${name}.xml`),
          `<?xml version="1.0" encoding="utf-8"?>\n${xml}`,
        )
      }
      return config
    },
  ])
  return withAndroidManifest(withRuleFiles, (config) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults)
    application.$["android:fullBackupContent"] = "@xml/backup_rules"
    application.$["android:dataExtractionRules"] = "@xml/data_extraction_rules"
    return config
  })
}

const ANDROID_QUICK_ACTION_ICONS: Record<string, string> = {
  ic_quick_action_new_game:
    "M12,2C6.48,2 2,6.48 2,12s4.48,10 10,10 10,-4.48 10,-10S17.52,2 12,2zM17,13h-4v4h-2v-4H7v-2h4V7h2v4h4v2z",
  ic_quick_action_host_game:
    "M16,11c1.66,0 2.99,-1.34 2.99,-3S17.66,5 16,5s-3,1.34 -3,3 1.34,3 3,3zM8,11c1.66,0 2.99,-1.34 2.99,-3S9.66,5 8,5 5,6.34 5,8s1.34,3 3,3zM8,13c-2.33,0 -7,1.17 -7,3.5V19h14v-2.5c0,-2.33 -4.67,-3.5 -7,-3.5zM16,13c-0.29,0 -0.62,0.02 -0.97,0.05 1.16,0.84 1.97,1.97 1.97,3.45V19h6v-2.5c0,-2.33 -4.67,-3.5 -7,-3.5z",
  ic_quick_action_scan:
    "M3,11h8V3H3V11zM5,5h4v4H5V5zM3,21h8v-8H3V21zM5,15h4v4H5V15zM13,3v8h8V3H13zM19,9h-4V5h4V9zM19,19h2v2h-2V19zM13,13h2v2h-2V13zM15,15h2v2h-2V15zM13,17h2v2h-2V17zM15,19h2v2h-2V19zM17,17h2v2h-2V17zM17,13h2v2h-2V13zM19,15h2v2h-2V15z",
  ic_quick_action_search_cards:
    "M15.5,14h-0.79l-0.28,-0.27C15.41,12.59 16,11.11 16,9.5 16,5.91 13.09,3 9.5,3S3,5.91 3,9.5 5.91,16 9.5,16c1.61,0 3.09,-0.59 4.23,-1.57l0.27,0.28v0.79l5,4.99L20.49,19l-4.99,-5zM9.5,14C7.01,14 5,11.99 5,9.5S7.01,5 9.5,5 14,7.01 14,9.5 11.99,14 9.5,14z",
}

function withAndroidQuickActionIcons(config: ExpoConfig): ExpoConfig {
  return withDangerousMod(config, [
    "android",
    (config) => {
      const drawableDir = path.join(
        config.modRequest.platformProjectRoot,
        "app/src/main/res/drawable",
      )
      const rawDir = path.join(config.modRequest.platformProjectRoot, "app/src/main/res/raw")
      mkdirSync(drawableDir, { recursive: true })
      mkdirSync(rawDir, { recursive: true })
      const keepRefs: string[] = []
      for (const [name, pathData] of Object.entries(ANDROID_QUICK_ACTION_ICONS)) {
        keepRefs.push(`@drawable/${name}`)
        writeFileSync(
          path.join(drawableDir, `${name}.xml`),
          `<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48"><path android:fillColor="#FFF3F4F6" android:pathData="M24,0A24,24 0 1,1 24,48A24,24 0 1,1 24,0Z"/><group android:translateX="12" android:translateY="12"><path android:fillColor="#FF111827" android:pathData="${pathData}"/></group></vector>\n`,
        )
      }
      // why: shortcut drawables are resolved at runtime via getIdentifier(), so release resource shrinking would strip them without an explicit keep rule.
      writeFileSync(
        path.join(rawDir, "keep_quick_actions.xml"),
        `<?xml version="1.0" encoding="utf-8"?>\n<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="${keepRefs.join(",")}" />\n`,
      )
      return config
    },
  ])
}

const permissionPrompts = (text: typeof permissions) => ({
  NSCameraUsageDescription: text.camera,
  NSPhotoLibraryUsageDescription: text.photos,
  NSLocalNetworkUsageDescription: text.localNetwork,
})

const permissionLocales = Object.fromEntries(
  Object.keys(resources)
    .filter((language) => language !== "en")
    .map((language) => {
      const text: typeof permissions = require(`./src/i18n/${language}/permissions.ts`).default
      return [language, { ios: permissionPrompts(text) }]
    }),
)

export default ({ config, projectRoot }: ConfigContext): Partial<ExpoConfig> => {
  const existingPlugins = config.plugins ?? []

  const requiredPlugins = ["@clerk/expo", "expo-secure-store", "expo-image"]
  const plugins = [...existingPlugins]
  for (const plugin of requiredPlugins) {
    if (!plugins.some((entry) => (Array.isArray(entry) ? entry[0] : entry) === plugin)) {
      plugins.push(plugin)
    }
  }
  // spike: on-device LLM only; opt-in native code, off until the assistant setting turns it on.
  plugins.push(["expo-ai-kit", { llm: true }])
  plugins.push([
    "expo-font",
    {
      fonts: ["Light", "Regular", "Medium", "SemiBold", "Bold"].map(
        (weight) => `./assets/fonts/Rubik-${weight}.ttf`,
      ),
    },
  ])
  plugins.push([
    "expo-image-picker",
    {
      microphonePermission: false,
    },
  ])
  plugins.push([
    "expo-alternate-app-icons",
    APP_ICON_VARIANTS.map(({ name, background }) => {
      const assets = appIconAssets(name)
      return {
        name,
        // why: a picked icon is the player's choice, so dark mode keeps its own background instead of the system's.
        ios: { light: assets.ios, dark: assets.ios, tinted: assets.iosTinted },
        android: {
          foregroundImage: assets.androidForeground,
          monochromeImage: assets.androidMonochrome,
          backgroundColor: background,
        },
      }
    }),
  ])

  const normalizedInviteOrigin = normalizeHttpsOrigin(process.env.EXPO_PUBLIC_INVITE_ORIGIN)
  const inviteUrl = normalizedInviteOrigin ? new URL(normalizedInviteOrigin) : undefined

  const webExportBaseUrl = process.env.SCRYVE_WEB_BASE_URL?.trim()

  const expoConfig = {
    ...config,
    experiments: {
      ...config.experiments,
      ...(webExportBaseUrl ? { baseUrl: webExportBaseUrl } : {}),
      // why: Oxc leaves some Platform.OS branches unfolded (minified web +8%), so exports stay on Babel.
      ...(IS_DEV ? { noxcturnalTransformWorker: true } : {}),
    },
    // why: an off-main production build takes its version from scripts/native.cjs, since it cannot commit a bump to main.
    ...(process.env.SCRYVE_APP_VERSION ? { version: process.env.SCRYVE_APP_VERSION } : {}),
    name: getAppName(),
    slug: config.slug ?? "count",
    scheme: [getAppScheme(), getLegacyAppScheme()],
    locales: permissionLocales,
    // why: profile builds have no EAS channel, so they run only the JS they were built from.
    ...(process.env.SCRYVE_PROFILE_BUILD ? { updates: { ...config.updates, enabled: false } } : {}),
    ios: {
      ...config.ios,
      bundleIdentifier: getUniqueIdentifier(),
      associatedDomains: inviteUrl
        ? [`applinks:${inviteUrl.host}`, `webcredentials:${inviteUrl.host}`]
        : [],
      infoPlist: {
        ...config.ios?.infoPlist,
        ...permissionPrompts(permissions),
        NSBonjourServices: ["_scryve._tcp"],
        // why: the dev menu's floating button lives in its own full-screen window, which overrides the board's hidden status bar.
        ...(IS_DEV ? { EXDevMenuShowFloatingActionButton: false } : {}),
      },
      // This privacyManifests is to get you started.
      // See Expo's guide on apple privacy manifests here:
      // https://docs.expo.dev/guides/apple-privacy/
      // You may need to add more privacy manifests depending on your app's usage of APIs.
      // More details and a list of "required reason" APIs can be found in the Apple Developer Documentation.
      // https://developer.apple.com/documentation/bundleresources/privacy-manifest-files
      privacyManifests: {
        NSPrivacyAccessedAPITypes: [
          {
            NSPrivacyAccessedAPIType: "NSPrivacyAccessedAPICategoryUserDefaults",
            NSPrivacyAccessedAPITypeReasons: ["CA92.1"], // CA92.1 = "Access info from same app, per documentation"
          },
        ],
      },
    },
    android: {
      ...config.android,
      package: getUniqueIdentifier(),
      // why: Android push needs Firebase; EAS provides this file as a secret file variable.
      ...(process.env.GOOGLE_SERVICES_JSON
        ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }
        : {}),
      permissions: [
        ...(config.android?.permissions ?? []),
        "android.permission.ACCESS_LOCAL_NETWORK",
      ],
      intentFilters: inviteUrl
        ? [
            {
              action: "VIEW",
              autoVerify: true,
              data: ["/join", "/deck"].map((pathPrefix) => ({
                scheme: "https",
                host: inviteUrl.host,
                pathPrefix,
              })),
              category: ["BROWSABLE", "DEFAULT"],
            },
          ]
        : [],
    },
    plugins,
    extra: {
      ...config.extra,
      appVariant: process.env.APP_VARIANT || "local",
      ...(RELEASE_NOTES
        ? { releaseNotes: RELEASE_NOTES.notes, releaseNotesNewSince: RELEASE_NOTES.newSince }
        : {}),
      ...(RELEASE_COMMIT ? { releaseCommit: RELEASE_COMMIT } : {}),
      ...(DEV_GIT_SHA ? { devGitSha: DEV_GIT_SHA } : {}),
      ...(DEV_GIT_BRANCH ? { devGitBranch: DEV_GIT_BRANCH } : {}),
    },
  }

  const withGlassIcons = withLiquidGlassAlternateIcons(
    withAndroidQuickActionIcons(withAndroidBackupRules(expoConfig)),
    projectRoot,
  )
  const withRotation = withMainActivity(withGlassIcons, (config) => {
    const { modResults } = config
    modResults.contents = CodeGenerator.mergeContents({
      src: modResults.contents,
      tag: "scryve-rotation-animation",
      anchor: /super\.onCreate\(null\)/,
      offset: 1,
      comment: "    //",
      newSrc:
        "    window.attributes = window.attributes.apply { rotationAnimation = android.view.WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT }",
    }).contents
    return config
  })

  // why: R8 runs inside the Gradle daemon and runs out of heap at the template's 2 GB.
  const withGradleHeap = withGradleProperties(withRotation, (config) => {
    const jvmArgs = config.modResults.find(
      (item) => item.type === "property" && item.key === "org.gradle.jvmargs",
    )
    const value = "-Xmx4096m -XX:MaxMetaspaceSize=1024m"
    if (jvmArgs?.type === "property") jvmArgs.value = value
    else config.modResults.push({ type: "property", key: "org.gradle.jvmargs", value })
    return config
  })

  // why: expo-alternate-app-icons copies only android.intentFilters to its aliases, so with an alternate icon on, scheme links and Clerk's callback would reach no enabled activity.
  return withAndroidManifest(withGradleHeap, (config) => {
    const main = AndroidConfig.Manifest.getMainActivityOrThrow(config.modResults)
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults)
    for (const alias of application["activity-alias"] ?? []) {
      if (alias.$?.["android:targetActivity"] === ".MainActivity") {
        alias["intent-filter"] = main["intent-filter"]
      }
    }
    return config
  })
}
