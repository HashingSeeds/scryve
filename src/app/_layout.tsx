import "react-native-url-polyfill/auto"

import { useEffect, useMemo, useState } from "react"
import { LogBox, Platform, type ViewStyle } from "react-native"
import { AppMetrics, ObserveRoot } from "expo-observe"
import {
  DarkTheme,
  DefaultTheme,
  SplashScreen,
  Stack,
  ThemeProvider as NavigationThemeProvider,
  useNavigationContainerRef,
  type ErrorBoundaryProps,
} from "expo-router"
import { setOptions as setSplashScreenOptions } from "expo-splash-screen"
import * as Sentry from "@sentry/react-native"
import { GestureHandlerRootView } from "react-native-gesture-handler"
import { KeyboardProvider } from "react-native-keyboard-controller"
import { initialWindowMetrics, SafeAreaProvider } from "react-native-safe-area-context"

import { installDevNetworkFetch } from "@/devtools/devNetwork"
import { FrameProbe, frameProbeEnabled } from "@/devtools/FrameProbe"
import { logLaunchTimes } from "@/devtools/launchTimes"
import { installPerfObservers, recordWebColdStart } from "@/devtools/perfMetrics"
import { logRuntimeIdentity } from "@/devtools/runtimeIdentity"
import { AccountDeletionSessionGuard } from "@/features/auth/AccountDeletionSessionGuard"
import { CloudProviders } from "@/features/auth/AuthContext"
import { LocalGameClaimPrompt } from "@/features/game/LocalGameClaimPrompt"
import { LaunchFallback } from "@/features/launch/LaunchFallback"
import { useLaunchReadiness } from "@/features/launch/useLaunchReadiness"
import { AccountLegalAcceptance } from "@/features/legal/AccountLegalAcceptance"
import { PushDeviceSync } from "@/features/notifications/PushDeviceSync"
import { QuickActionsSync } from "@/features/quickActions/QuickActionsSync"
import { RulesSourcesSync } from "@/features/rules/RulesSourcesSync"
import { reloadApp } from "@/features/updates/appUpdate"
import { RestartCurtain } from "@/features/updates/RestartCurtain"
import { UpdateReadyToastWithForegroundChecks } from "@/features/updates/UpdateReadyToast"
import { appDirection } from "@/i18n"
import { applyAppDirection } from "@/i18n/applyAppDirection"
import { RootErrorFallback } from "@/screens/ErrorScreen/RootErrorFallback"
import { ThemeProvider, useAppTheme } from "@/theme/context"
import { initAnalytics } from "@/utils/analytics"
import { reportCrash } from "@/utils/crashReporting"
import { initObservability, navigationTracing } from "@/utils/observability"

initObservability()
applyAppDirection(reloadApp)

SplashScreen.preventAutoHideAsync()
setSplashScreenOptions({ duration: 0 })

if (__DEV__) {
  LogBox.ignoreLogs(["[CONVEX A(cards:search)]", "scryfall_rate_limited"])
  installDevNetworkFetch()
  // Load Reactotron configuration in development. We don't want to
  // include this in our production bundle, so we are using `if (__DEV__)`
  // to only execute this in development.
  require("@/devtools/ReactotronConfig")
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  // The fallback renders behind a splash screen that only the happy path hides,
  // so without this a root error is indistinguishable from a frozen launch.
  useEffect(() => {
    reportCrash(error)
    SplashScreen.hideAsync()
  }, [error])

  return <RootErrorFallback error={error} onRetry={retry} />
}

function Root() {
  const ready = useLaunchReadiness()
  const [postInteractive, setPostInteractive] = useState(false)
  const navigationRef = useNavigationContainerRef()

  useEffect(() => {
    navigationTracing.registerNavigationContainer(navigationRef)
  }, [navigationRef])

  useEffect(() => {
    if (!ready) return
    AppMetrics.markInteractive()
    setPostInteractive(true)
    initAnalytics()
    logLaunchTimes()
    logRuntimeIdentity()
    const stopPerfObservers = installPerfObservers()
    recordWebColdStart()
    return stopPerfObservers
  }, [ready])

  if (!ready) {
    return <LaunchFallback />
  }

  return (
    <GestureHandlerRootView style={$root} dir={appDirection}>
      <ThemeProvider>
        <CloudProviders>
          <SafeAreaProvider initialMetrics={initialWindowMetrics}>
            {/* why: preloading the iOS keyboard at boot blocks the main thread 3-4s on launch (SCRYVE-3A) while the initial board has no text inputs. */}
            <KeyboardProvider preload={false}>
              <AccountDeletionSessionGuard />
              <AccountLegalAcceptance />
              {postInteractive ? <PushDeviceSync /> : null}
              {postInteractive ? <QuickActionsSync /> : null}
              {postInteractive ? <RulesSourcesSync /> : null}
              <LocalGameClaimPrompt />
              <AppStack />
              {postInteractive ? <UpdateReadyToastWithForegroundChecks /> : null}
              <RestartCurtain />
              {frameProbeEnabled && <FrameProbe />}
            </KeyboardProvider>
          </SafeAreaProvider>
        </CloudProviders>
      </ThemeProvider>
    </GestureHandlerRootView>
  )
}

const $root: ViewStyle = { flex: 1 }

const BOARD_OPTIONS = { statusBarHidden: true, gestureEnabled: false }
const RULES_SHEET_OPTIONS =
  Platform.OS === "web"
    ? undefined
    : {
        presentation: "transparentModal" as const,
        animation: "none" as const,
        gestureEnabled: false,
        statusBarHidden: true,
        contentStyle: { backgroundColor: "transparent" },
      }

function AppStack() {
  const { theme, themeContext } = useAppTheme()
  // why: the native stack paints its container with the navigation theme's background, which shows through screen corners mid-swipe.
  const navigationTheme = useMemo(() => {
    const base = themeContext === "dark" ? DarkTheme : DefaultTheme
    return { ...base, colors: { ...base.colors, background: theme.colors.background } }
  }, [theme, themeContext])

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <Stack
        screenOptions={{
          headerShown: false,
          freezeOnBlur: true,
          // why: once a board sets statusBarHidden, react-native-screens styles every screen's bar itself, white unless told otherwise.
          statusBarStyle: themeContext === "dark" ? "light" : "dark",
        }}
      >
        <Stack.Screen name="index" options={BOARD_OPTIONS} />
        <Stack.Screen name="game/current" options={BOARD_OPTIONS} />
        <Stack.Screen name="connected/game/[gameId]" options={BOARD_OPTIONS} />
        <Stack.Screen name="rules" options={RULES_SHEET_OPTIONS} />
      </Stack>
    </NavigationThemeProvider>
  )
}

export default Sentry.wrap(ObserveRoot.wrap(Root))
