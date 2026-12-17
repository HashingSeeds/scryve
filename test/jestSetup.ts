import { createElement, forwardRef, useImperativeHandle, type ReactNode } from "react"
import "react-native-url-polyfill/auto"
import "react-native-gesture-handler/jestSetup"
// eslint-disable-next-line no-restricted-imports
import * as ReactNative from "react-native"

import mockFile from "./mockFile"

jest.doMock("react-native", () => {
  return Object.setPrototypeOf(
    {
      AccessibilityInfo: {
        ...ReactNative.AccessibilityInfo,
        announceForAccessibility: jest.fn(),
        isReduceMotionEnabled: jest.fn(() => new Promise<boolean>(() => undefined)),
        addEventListener: jest.fn(() => ({ remove: jest.fn() })),
      },
      Image: Object.assign(
        function Image(props: ReactNative.ImageProps) {
          return createElement(ReactNative.Image, props)
        },
        ReactNative.Image,
        {
          resolveAssetSource: Object.assign(
            jest.fn((_source) => mockFile), // eslint-disable-line @typescript-eslint/no-unused-vars
            { setCustomSourceTransformer: jest.fn() },
          ),
          getSize: jest.fn(
            (
              uri: string, // eslint-disable-line @typescript-eslint/no-unused-vars
              success: (width: number, height: number) => void,
              failure?: (_error: any) => void, // eslint-disable-line @typescript-eslint/no-unused-vars
            ) => success(100, 100),
          ),
        },
      ),
      Pressable: Object.assign(
        forwardRef<
          {
            measureInWindow: (
              callback: (x: number, y: number, width: number, height: number) => void,
            ) => void
          },
          ReactNative.PressableProps
        >(function TestPressable(props, ref) {
          useImperativeHandle(ref, () => ({
            measureInWindow: (callback) => {
              if (
                (globalThis as { __SELECT_FIELD_DELAY_MEASURE__?: boolean })
                  .__SELECT_FIELD_DELAY_MEASURE__
              )
                setTimeout(() => callback(24, 200, 300, 56), 0)
              else callback(24, 200, 300, 56)
            },
          }))
          return createElement(ReactNative.Pressable, props)
        }),
        { displayName: "Pressable" },
      ),
    },
    ReactNative,
  )
})

// why: importing Nitro installs its native module, which Jest lacks. MMKV uses its in-memory mock under Jest and never reaches Nitro.
jest.mock("react-native-nitro-modules", () => ({ NitroModules: {} }))

// why: the native sheet has no Jest renderer; holdSheetDismissals() lets a test end its exit animation itself.
jest.mock("@expo/ui/swift-ui", () => {
  const { createElement, Fragment, useEffect, useRef } =
    jest.requireActual<typeof import("react")>("react")
  const pending: (() => void)[] = []
  let holding = false
  const passThrough = ({ children }: { children: ReactNode }) => children
  return {
    Host: passThrough,
    Group: passThrough,
    RNHostView: passThrough,
    Button: () => null,
    BottomSheet: function BottomSheet({
      isPresented,
      onDismiss,
      children,
    }: {
      isPresented: boolean
      onDismiss?: () => void
      children: ReactNode
    }) {
      const wasPresented = useRef(isPresented)
      useEffect(() => {
        if (wasPresented.current && !isPresented && onDismiss) {
          if (holding) pending.push(onDismiss)
          else onDismiss()
        }
        wasPresented.current = isPresented
      }, [isPresented, onDismiss])
      if (!isPresented) return null
      const { Pressable } = jest.requireActual<typeof import("react-native")>("react-native")
      return createElement(
        Fragment,
        null,
        children,
        createElement(Pressable, { testID: "sheet-swipe-down", onPress: onDismiss }),
      )
    },
    holdSheetDismissals: () => {
      holding = true
      pending.splice(0)
    },
    finishSheetDismissals: () => pending.splice(0).forEach((run) => run()),
    releaseSheetDismissals: () => {
      holding = false
      pending.splice(0)
    },
  }
})
jest.mock("@expo/ui/swift-ui/modifiers", () => ({
  buttonBorderShape: () => ({}),
  buttonStyle: () => ({}),
  controlSize: () => ({}),
  frame: () => ({}),
  interactiveDismissDisabled: () => ({}),
  labelStyle: () => ({}),
  presentationBackground: () => ({}),
  presentationDetents: () => ({}),
  presentationDragIndicator: () => ({}),
  tint: () => ({}),
}))

jest.mock("react-native-keyboard-controller", () => ({
  KeyboardAwareScrollView: jest.requireActual("react-native").ScrollView,
  KeyboardProvider: ({ children }: { children: ReactNode }) => children,
  KeyboardAvoidingView: jest.requireActual("react-native").View,
  useKeyboardState: <T>(select: (state: { isVisible: boolean; height: number }) => T) =>
    select({ isVisible: false, height: 0 }),
}))

jest.mock(
  "react-native-gesture-handler/lib/module/v3/detectors/useEnsureGestureHandlerRootView",
  () => ({
    useEnsureGestureHandlerRootView: () => undefined,
  }),
)

jest.mock("expo-hinge", () => ({
  isAvailable: () => false,
  getHinge: () => null,
  addHingeListener: () => ({ remove: () => undefined }),
}))

jest.mock("react-native-worklets", () => require("react-native-worklets/src/mock"))
jest.mock("react-native-reanimated", () => ({
  ...require("react-native-reanimated/mock"),
  // why: Reanimated's mock leaves this out.
  LayoutAnimationConfig: ({ children }: { children: ReactNode }) => children,
}))

// why: Legend List draws no rows until a device layout pass sizes it; deck tests find rows by label.
jest.mock("@legendapp/list/react-native", () => require("./support/legendListAsFlatList"))
jest.mock("@legendapp/list/section-list", () => ({
  SectionList: jest.requireActual<typeof import("react-native")>("react-native").SectionList,
}))

jest.mock("expo-notifications", () => ({
  ...jest.requireActual("expo-notifications"),
  setNotificationHandler: jest.fn(),
}))

jest.mock("react-native-safe-area-context", () => ({
  ...jest.requireActual("react-native-safe-area-context"),
  SafeAreaProvider: ({ children }: { children: ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))

jest.mock("expo-localization", () => {
  const calendars = [
    {
      calendar: "gregory",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      uses24hourClock: false,
      firstWeekday: 1,
    },
  ]
  return {
    ...jest.requireActual("expo-localization"),
    getLocales: () => [{ languageTag: "en-US", textDirection: "ltr" }],
    getCalendars: () => calendars,
  }
})

jest.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success", Warning: "warning", Error: "error" },
  impactAsync: jest.fn(() => Promise.resolve()),
  notificationAsync: jest.fn(() => Promise.resolve()),
  selectionAsync: jest.fn(() => Promise.resolve()),
}))

let mockCryptoUuidSequence = 0
jest.mock("expo-crypto", () => ({
  ...jest.requireActual("expo-crypto"),
  randomUUID: jest.fn(
    () => `00000000-0000-4000-8000-${String(++mockCryptoUuidSequence).padStart(12, "0")}`,
  ),
}))

jest.mock("expo-keep-awake", () => ({
  useKeepAwake: jest.fn(),
}))

jest.mock("expo-alternate-app-icons", () => ({
  supportsAlternateIcons: false,
  getAppIconName: () => null,
  setAlternateAppIcon: jest.fn(async (name: string | null) => name),
}))

jest.mock("expo-network", () => ({
  NetworkStateType: jest.requireActual("expo-network/build/Network.types").NetworkStateType,
  addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })),
  useNetworkState: jest.fn(() => ({})),
}))

jest.mock("@/features/decks/useMagicCards", () => ({
  useMagicCards: () => undefined,
  loadedMagicCards: () => undefined,
}))

declare global {
  let __TEST__: boolean
}

jest.mock("expo-screen-orientation", () => ({
  ...jest.requireActual("expo-screen-orientation"),
  getOrientationAsync: jest.fn(async () => 0),
  addOrientationChangeListener: jest.fn(() => ({ remove: jest.fn() })),
}))

// why: Jest runs on Node 24, so backing expo-sqlite with built-in node:sqlite tests real SQL, indexes, and transactions.
jest.mock("expo-sqlite", () => require("./support/mockExpoSqlite"))
