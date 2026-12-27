const { getSentryExpoConfig } = require("@sentry/react-native/metro")

const { createMetroOpenMiddleware } = require("./scripts/metro-open-middleware.cjs")

/** @type {import('expo/metro-config').MetroConfig} */
const config = getSentryExpoConfig(__dirname)

config.transformer.getTransformOptions = async () => ({
  transform: {
    // Inline requires are very useful for deferring loading of large dependencies/components.
    // For example, src/app/_layout.tsx conditionally loads Reactotron in development.
    // However, this comes with some gotchas.
    // Read more here: https://reactnative.dev/docs/optimizing-javascript-loading
    // And here: https://github.com/expo/expo/issues/27279#issuecomment-1971610698
    // why: dev uses Oxc (app.config.ts), whose inline requires emit `new require("x").Foo()` and crash Convex at load.
    inlineRequires: process.env.APP_VARIANT !== "development",
  },
})

config.resolver.sourceExts.push("cjs")
config.resolver.assetExts.push("vectors")

// why: obscenity's "import" export is an ESM shim Metro resolves to undefined on web.
const OBSCENITY_CJS_ENTRY = require.resolve("obscenity")
// why: Metro resolves some Sentry imports with "require" and others with "import", bundling both builds of @sentry/core and @sentry/conventions (about 1 MB on web).
const SENTRY_DUAL_BUILD = /^@sentry\/(core|conventions)(\/|$)/
const resolveRequest = config.resolver.resolveRequest
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "obscenity") return { type: "sourceFile", filePath: OBSCENITY_CJS_ENTRY }
  if (moduleName === "react-dom/client" && platform !== "web") return { type: "empty" }
  const resolve = resolveRequest ?? context.resolveRequest
  return SENTRY_DUAL_BUILD.test(moduleName)
    ? resolve({ ...context, isESMImport: true }, moduleName, platform)
    : resolve(context, moduleName, platform)
}

const defaultScheme = process.env.APP_VARIANT === "preview" ? "scryve-preview" : "scryve-dev"
const previousEnhanceMiddleware = config.server?.enhanceMiddleware
config.server = {
  ...config.server,
  enhanceMiddleware: (middleware, metroServer) => {
    const base = previousEnhanceMiddleware
      ? previousEnhanceMiddleware(middleware, metroServer)
      : middleware
    return createMetroOpenMiddleware({ defaultScheme })(base)
  },
}

module.exports = config
