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
    withAndroidBackupRules(expoConfig),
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
