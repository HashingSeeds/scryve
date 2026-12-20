const metroConfig = require("./metro.config.js")

const SRC_SHARED_RULES_ENTRIES = [
  "appearance.ts",
  "cardPricing.ts",
  "cardRulings.ts",
  "catalogManifest.ts",
  "deckFingerprint.ts",
  "deckGames.ts",
  "deckRules.ts",
  "deckStatsLimits.ts",
  "deckVersions.ts",
  "events/commands.ts",
  "events/model.ts",
  "events/pairing.ts",
  "events/rules.ts",
  "events/standings.ts",
  "gameEngine.ts",
  "gameEngineMemory.ts",
  "gameLog.ts",
  "gameRecap.ts",
  "gameRules.ts",
  "gameWriteErrors.ts",
  "games/cards.ts",
  "games/deckSections.ts",
  "layouts.ts",
  "localCards.ts",
  "magicDataset.ts",
  "matchResults.ts",
  "modeDecks.ts",
  "mulligans.ts",
  "nameFilter.ts",
  "notifications.ts",
  "outReason.ts",
  "pagination.ts",
  "pastedDeckList.ts",
  "policy.ts",
  "rulesSources.ts",
  "seatPass.ts",
  "syncLimits.ts",
  "systems/index.ts",
  "table.ts",
  "tableModes.ts",
  "teamVariants.ts",
  "treachery.ts",
  "turns.ts",
  "twoHeadedGiant.ts",
  "usernameSuggestions.ts",
  "watchCode.ts",
]

const SHARED_RULES_SEAM_INTERNAL = [
  "events/pods.ts",
  "integrations.ts",
  "scryfall.ts",
  "systems/definitions.ts",
]

// Grandfathered modules that still import `convex/_generated/api` as a value while `src/` reads constants or helpers from them.
const SHARED_RULES_SEAM_GENERATED_API = ["notifications.ts", "scryfall.ts"]

const exactConvexLibPath = (files) =>
  `^convex/lib/(${files.map((file) => file.replace(/[./]/g, "\\$&")).join("|")})$`

const ALL_SHARED_RULES_SEAM = [...SRC_SHARED_RULES_ENTRIES, ...SHARED_RULES_SEAM_INTERNAL]
const PURE_SHARED_RULES_SEAM = ALL_SHARED_RULES_SEAM.filter(
  (file) => !SHARED_RULES_SEAM_GENERATED_API.includes(file),
)

const srcProductionPathNot = "\\.(spec|test)\\.(js|mjs|cjs|ts|tsx)$"
const srcAllowedConvexLib = exactConvexLibPath(SRC_SHARED_RULES_ENTRIES)
const allSharedRulesSeamPath = exactConvexLibPath(ALL_SHARED_RULES_SEAM)
const pureSharedRulesSeamPath = exactConvexLibPath(PURE_SHARED_RULES_SEAM)
const generatedApiSeamPath = exactConvexLibPath(SHARED_RULES_SEAM_GENERATED_API)
const ALLOWED_SEAM_PACKAGES = [
  "^node_modules/convex/dist/[^/]+/values/",
  "^node_modules/obscenity/",
]
const CONVEX_GENERATED_API = "^convex/_generated/api\\.(?:d\\.ts|js|ts)$"

const platforms = ["ios", "android", "web", "native"]
const extensions = [
  ".d.ts",
  ...metroConfig.resolver.sourceExts.flatMap((pExt) =>
    platforms.map((platform) => `.${platform}.${pExt}`).concat(`.${pExt}`),
  ),
]

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment:
        "This dependency is part of a circular relationship. You might want to revise " +
        "your solution (i.e. use dependency inversion, make sure the modules have a single responsibility) ",
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: "no-orphans",
      comment:
        "This is an orphan module - it's likely not used (anymore?). Either use it or " +
        "remove it. If it's logical this module is an orphan (i.e. it's a config file), " +
        "add an exception for it in your dependency-cruiser configuration. By default " +
        "this rule does not scrutinize dot-files (e.g. .eslintrc.js), TypeScript declaration " +
        "files (.d.ts), tsconfig.json and some of the babel and webpack configs.",
      severity: "error",
      from: {
        orphan: true,
        pathNot: [
          "(^|/)\\.[^/]+\\.(js|cjs|mjs|ts|json)$",
          "\\.d\\.ts$",
          "(^|/)tsconfig\\.json$",
          "(^|/)(babel|webpack)\\.config\\.(js|cjs|mjs|ts|json)$",
          "features/auth/resourceCache\\.ts$", // Platform fallback selected by Metro
          "src/app/\\+native-intent\\.tsx$", // Expo Router native-intent entry point
          "src/i18n/en/storefront\\.ts$", // Store and paywall copy, read only by scripts/i18n.cjs and scripts/store.cjs
          "src/i18n/en/permissions\\.ts$", // iOS permission reasons, read only by app.config.ts and scripts/i18n.cjs
          "convex/lib/catalogManifest\\.ts$", // Read only by the image mirror Worker until the app reads the manifest
        ],
      },
      to: {},
    },
    {
      name: "no-deprecated-core",
      comment:
        "A module depends on a node core module that has been deprecated. Find an alternative - these are " +
        "bound to exist - node doesn't deprecate lightly.",
      severity: "warn",
      from: {},
      to: {
        dependencyTypes: ["core"],
        path: ["^(punycode)$", "^(domain)$", "^(constants)$", "^(sys)$"],
      },
    },
    {
      name: "not-to-deprecated",
      comment:
        "This module uses a (version of an) npm module that has been deprecated. Either upgrade to a later " +
        "version of that module, or find an alternative. Deprecated modules are a security risk.",
      severity: "warn",
      from: {},
      to: {
        dependencyTypes: ["deprecated"],
      },
    },
    {
      name: "no-non-package-json",
      severity: "error",
      comment:
        "This module depends on an npm package that isn't in the 'dependencies' section of your package.json. " +
        "That's problematic as the package either (1) won't be available on live (2) will be " +
        "available on live with an non-guaranteed version. Fix it by adding the package to the dependencies " +
        "in your package.json.",
      from: {},
      to: {
        dependencyTypes: ["npm-no-pkg", "npm-unknown"],
      },
    },
    {
      name: "not-to-unresolvable",
      comment:
        "This module depends on a module that cannot be found ('resolved to disk'). If it's an npm " +
        "module: add it to your package.json. In all other cases you likely already know what to do.",
      severity: "error",
      from: {},
      to: {
        couldNotResolve: true,
      },
    },
    {
      name: "no-duplicate-dep-types",
      comment:
        "Likely this module depends on an external ('npm') package that occurs more than once " +
        "in your package.json i.e. bot as a devDependencies and in dependencies. This will cause " +
        "maintenance problems later on.",
      severity: "warn",
      from: {},
      to: {
        moreThanOneDependencyType: true,
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "not-to-spec",
      comment:
        "This module depends on a spec (test) file. The sole responsibility of a spec file is to test code. " +
        "If there's something in a spec that's of use to other modules, it doesn't have that single " +
        "responsibility anymore. Factor it out into (e.g.) a separate utility/ helper or a mock.",
      severity: "error",
      from: {
        pathNot: "\\.(spec|test)\\.(js|mjs|cjs|ts|tsx)$",
      },
      to: {
        path: "\\.(spec|test)\\.(js|mjs|cjs|ts|tsx)$",
      },
    },
    {
      name: "not-to-dev-dep",
      severity: "error",
      comment:
        "This module depends on an npm package from the 'devDependencies' section of your " +
        "package.json. It looks like something that ships to production, though. To prevent problems " +
        "with npm packages that aren't there on production declare it (only!) in the 'dependencies'" +
        "section of your package.json. If this module is development only - add it to the " +
        "from.pathNot re of the not-to-dev-dep rule in the dependency-cruiser configuration",
      from: {
        path: "^src",
        pathNot: "\\.(spec|test)\\.(js|mjs|cjs|ts|tsx)$",
      },
      to: {
        dependencyTypes: ["npm-dev"],
        pathNot: ["node_modules/@types/"],
        exoticRequireNot: [
          "react-native/Libraries/Utilities/codegenNativeComponent",
          "react-native/Libraries/Utilities/codegenNativeCommands",
        ],
      },
    },
    {
      name: "optional-deps-used",
      severity: "info",
      comment:
        "This module depends on an npm package that is declared as an optional dependency " +
        "in your package.json. As this makes sense in limited situations only, it's flagged here. " +
        "If you're using an optional dependency here by design - add an exception to your" +
        "dependency-cruiser configuration.",
      from: {},
      to: {
        dependencyTypes: ["npm-optional"],
      },
    },
    {
      name: "peer-deps-used",
      comment:
        "This module depends on an npm package that is declared as a peer dependency " +
        "in your package.json. This makes sense if your package is e.g. a plugin, but in " +
        "other cases - maybe not so much. If the use of a peer dependency is intentional " +
        "add an exception to your dependency-cruiser configuration.",
      severity: "warn",
      from: {},
      to: {
        dependencyTypes: ["npm-peer"],
      },
    },
    {
      name: "no-tests-in-router-root",
      comment:
        "Expo Router publishes every module under src/app as a navigable route, so a test file " +
        "left there ships to users. Keep tests next to the code they cover, outside src/app.",
      severity: "error",
      from: {
        path: "^src/app/.+\\.(spec|test)\\.(js|mjs|cjs|ts|tsx)$",
      },
      to: {},
    },
    {
      name: "src-shared-rules-seam-imports-only",
      severity: "error",
      comment:
        "Production src/ code may take runtime imports only from the declared shared-rules seam " +
        "under convex/lib/ (see SRC_SHARED_RULES_ENTRIES in .dependency-cruiser.js). Type-only " +
        "imports remain allowed.",
      from: {
        path: "^src",
        pathNot: srcProductionPathNot,
      },
      to: {
        path: "^convex/lib/",
        pathNot: srcAllowedConvexLib,
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "shared-rules-seam-no-server-runtime",
      severity: "error",
      comment:
        "Pure shared-rules modules under convex/lib/ may take runtime dependencies only on other " +
        "declared seam modules, convex/values, or obscenity. Convex server/react SDKs, generated " +
        "API/server modules, and unlisted server-only convex/lib helpers are forbidden.",
      from: {
        path: pureSharedRulesSeamPath,
      },
      to: {
        pathNot: [allSharedRulesSeamPath, ...ALLOWED_SEAM_PACKAGES],
        dependencyTypesNot: ["type-only"],
      },
    },
    {
      name: "shared-rules-seam-grandfathered-api-only",
      severity: "error",
      comment:
        "Grandfathered seam modules (notifications.ts, scryfall.ts) may keep their existing " +
        "convex/_generated/api import, but must not pull in convex/server, convex/react, " +
        "convex/_generated/server, or unlisted server-only convex/lib helpers.",
      from: {
        path: generatedApiSeamPath,
      },
      to: {
        pathNot: [allSharedRulesSeamPath, ...ALLOWED_SEAM_PACKAGES, CONVEX_GENERATED_API],
        dependencyTypesNot: ["type-only"],
      },
    },
  ],
  options: {
    doNotFollow: {
      path: "node_modules|^convex/_generated",
    },
    tsPreCompilationDeps: true,
    tsConfig: {
      fileName: "tsconfig.json",
    },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "require", "node", "default"],
      // React Native / Metro bundler support for platform-specific extensions
      // See: https://reactnative.dev/docs/platform-specific-code
      // See: https://github.com/sverweij/dependency-cruiser/issues/511
      extensions,
    },
    reporterOptions: {
      dot: {
        collapsePattern: "node_modules/(@[^/]+/[^/]+|[^/]+)",
      },
      archi: {
        collapsePattern: "^(src|test)/[^/]+",
      },
      text: {
        highlightFocused: true,
      },
    },
  },
}
