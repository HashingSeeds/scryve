import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react"
import type { StyleProp, TextStyle, ViewStyle } from "react-native"
import { Platform, ScrollView, View } from "react-native"
import type { KeyboardAwareScrollViewRef } from "react-native-keyboard-controller"
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated"

import { ChoiceButton } from "@/components/ChoiceButton"
import { ListItem } from "@/components/ListItem"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { Switch } from "@/components/Toggle/Switch"
import { ValueField } from "@/components/ValueField"
import { OTHER_STORES_CHOICES, useOtherStores } from "@/features/collection/otherStores"
import { affiliateLinksEnabled, setAffiliateLinksEnabled } from "@/features/collection/storeLinks"
import { scanModelFiles } from "@/features/decks/scanModel"
import { downloadedShare } from "@/features/downloads/gameFiles"
import { downloadOnMobileData, useDownloadsOnMobileData } from "@/features/downloads/mobileData"
import { useDownloadedMegabytes } from "@/features/downloads/useDownloadedMegabytes"
import { MAX_PLAYERS, MIN_PLAYERS } from "@/features/game/domain"
import { GameTypeList } from "@/features/game/GameTypeList"
import { gameTypeDetail, gameTypeId, newGameTypes, type GameType } from "@/features/game/gameTypes"
import {
  LAUNCH_DESTINATIONS,
  type LocalSettings,
  type ThemePreference,
} from "@/features/game/localPersistence"
import { counterLabel, defaultStartingLife, playSystemRules } from "@/features/game/playSystems"
import { RENEWAL_REMINDER_DAYS, type PushKind } from "@/features/notifications/prefs"
import { rulesSearchFiles } from "@/features/rules/rulesSearchFiles"
import {
  defaultGameLabel,
  LAUNCH_DESTINATION_TX,
  type SettingsItemId,
  versionSummary,
} from "@/features/settings/settingsItems"
import { copyDebugInfo } from "@/features/updates/appInfo"
import { AppUpdateStatus } from "@/features/updates/AppUpdateStatus"
import { formatNumber } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { analyticsEnabled, analyticsConfigured, setAnalyticsEnabled } from "@/utils/analytics"

import { SettingsPage, SettingsRow } from "./SettingsPage"
import { startingValueRange } from "../../convex/lib/systems"

const THEMES: ThemePreference[] = ["system", "light", "dark"]

type CopyStatus = "idle" | "copied" | "failed"

const OpenedItem = createContext<{
  item?: SettingsItemId
  scrollTo?: (view: View) => void
}>({})

// why: the page is still sliding in for the first moments, so the highlight holds until the player can see it.
const HIGHLIGHT_HOLD_MS = 1100
const HIGHLIGHT_FADE_MS = 700

/** why: marks where a setting starts, so a search result can open Settings scrolled to it and lit for a moment. */
function SettingsAnchor({
  id,
  style,
  children,
}: {
  id: SettingsItemId
  style?: StyleProp<ViewStyle>
  children: ReactNode
}) {
  const { item, scrollTo } = useContext(OpenedItem)
  const opened = item === id
  const view = useRef<View>(null)
  return (
    <View
      ref={view}
      testID={`settings-item-${id}`}
      style={style}
      onLayout={opened && scrollTo ? () => view.current && scrollTo(view.current) : undefined}
    >
      {opened ? <SettingsHighlight /> : null}
      {children}
    </View>
  )
}

function SettingsHighlight() {
  const { themed } = useAppTheme()
  const opacity = useSharedValue(1)
  useEffect(() => {
    opacity.value = withDelay(
      HIGHLIGHT_HOLD_MS,
      withTiming(0, { duration: HIGHLIGHT_FADE_MS, reduceMotion: ReduceMotion.Never }),
      ReduceMotion.Never,
    )
  }, [opacity])
  const fade = useAnimatedStyle(() => ({ opacity: opacity.value }))
  return (
    <Animated.View
      testID="settings-highlight"
      pointerEvents="none"
      style={[themed($highlight), fade]}
    />
  )
}

export interface SettingsScreenProps {
  initialSettings: LocalSettings
  onBack: () => void
  onSettingsChange: (settings: LocalSettings) => void
  onOpenAbout: () => void
  onOpenAppIcon?: () => void
  onOpenBlockedPlayers?: () => void
  initialItem?: SettingsItemId
  notifications?: {
    feedbackReplies: boolean
    renewalReminders?: boolean
    onChange: (kind: PushKind, on: boolean) => void
  }
}

export function SettingsScreen({
  initialSettings,
  onBack,
  onSettingsChange,
  onOpenAbout,
  onOpenAppIcon,
  onOpenBlockedPlayers,
  initialItem,
  notifications,
}: SettingsScreenProps) {
  const {
    themed,
    theme: { spacing },
  } = useAppTheme()
  const scroll = useRef<KeyboardAwareScrollViewRef>(null)
  const [scrolledTo, setScrolledTo] = useState(!initialItem)
  const scrollTo = (view: View) => {
    const content = scroll.current?.getInnerViewRef()
    if (!content) return
    setScrolledTo(true)
    view.measureLayout(content, (_x, y) =>
      scroll.current?.scrollTo({ y: Math.max(0, y - spacing.md), animated: false }),
    )
  }
  const [settings, setSettings] = useState(initialSettings)
  const [choosingGame, setChoosingGame] = useState(false)
  const [copyStatus, setCopyStatus] = useState<CopyStatus>("idle")
  const [sharing, setSharing] = useState(analyticsEnabled)
  const [storeLinks, setStoreLinks] = useState(affiliateLinksEnabled)
  const otherStores = useOtherStores()
  const mobileData = useDownloadsOnMobileData()
  const downloadedMegabytes = useDownloadedMegabytes()
  const downloads = [rulesSearchFiles.useDownload(), scanModelFiles.useDownload()].flatMap(
    (download) => (download.step === "downloading" ? [download] : []),
  )
  const [analyticsError, setAnalyticsError] = useState("")
  const update = (changes: Partial<LocalSettings>) => {
    const next = { ...settings, ...changes }
    setSettings(next)
    onSettingsChange(next)
  }
  const selectGameType = ({ system, format }: GameType) => {
    setChoosingGame(false)
    const { defaultSystem: _system, defaultFormat: _format, ...rest } = settings
    const next: LocalSettings = {
      ...rest,
      ...(system ? { defaultSystem: system } : {}),
      ...(format ? { defaultFormat: format } : {}),
      ...(system === settings.defaultSystem
        ? followDefaultLife({ defaultFormat: format })
        : {
            defaultStartingLife: defaultStartingLife(system, format, settings.defaultPlayerCount),
          }),
    }
    setSettings(next)
    onSettingsChange(next)
  }
  const followDefaultLife = (
    changes: Partial<Pick<LocalSettings, "defaultFormat" | "defaultPlayerCount">>,
  ) => {
    const { defaultSystem, defaultFormat, defaultPlayerCount } = { ...settings, ...changes }
    const previous = defaultStartingLife(
      settings.defaultSystem,
      settings.defaultFormat,
      settings.defaultPlayerCount,
    )
    return settings.defaultStartingLife === previous
      ? {
          defaultStartingLife: defaultStartingLife(
            defaultSystem,
            defaultFormat,
            defaultPlayerCount,
          ),
        }
      : {}
  }
  const gameTypes = newGameTypes({
    chosen: { system: settings.defaultSystem, format: settings.defaultFormat },
    connected: false,
  })
  const selectedGameTypeId = settings.defaultSystem
    ? settings.defaultFormat && gameTypeId(settings.defaultSystem, settings.defaultFormat)
    : gameTypeId(undefined)
  const counter = playSystemRules(settings.defaultSystem).counter
  return (
    <SettingsPage
      titleTx="account:settings.title"
      onBack={onBack}
      scrollTestID="settings-scroll"
      scrollRef={scroll}
    >
      <OpenedItem.Provider
        value={{ item: initialItem, scrollTo: scrolledTo ? undefined : scrollTo }}
      >
        <AppUpdateStatus />
        <Text tx="account:settings.localDefaults" preset="subheading" accessibilityRole="header" />
        <SettingsAnchor id="game">
          <SettingsRow
            testID="default-game"
            tx="account:settings.game"
            value={defaultGameLabel(settings)}
            topSeparator
            onPress={() => setChoosingGame(true)}
          />
        </SettingsAnchor>
        <View style={themed($valueGrid)}>
          <SettingsAnchor id="players" style={themed($playerValue)}>
            <ValueField
              testID="default-player-count"
              label={translate("account:settings.players")}
              value={settings.defaultPlayerCount}
              min={MIN_PLAYERS}
              max={MAX_PLAYERS}
              onChange={(defaultPlayerCount) =>
                update({ defaultPlayerCount, ...followDefaultLife({ defaultPlayerCount }) })
              }
            />
          </SettingsAnchor>
          <SettingsAnchor id="startingLife" style={themed($counterValue)}>
            <ValueField
              testID="default-starting-life"
              label={counterLabel(settings.defaultSystem)}
              value={settings.defaultStartingLife}
              min={startingValueRange(settings.defaultSystem).min}
              max={counter.maxStartingValue}
              step={counter.tapStep}
              longStep={counter.longPressStep ?? 10}
              onChange={(defaultStartingLife) => update({ defaultStartingLife })}
            />
          </SettingsAnchor>
        </View>
        <Text tx="account:settings.general" preset="subheading" accessibilityRole="header" />
        <SettingsAnchor id="openTo" style={themed($choices)}>
          <Text tx="account:settings.openScryveTo" style={themed($label)} />
          <View style={themed($row)}>
            {LAUNCH_DESTINATIONS.map((destination) => (
              <ChoiceButton
                key={destination}
                compact
                testID={`launch-destination-${destination}`}
                tx={LAUNCH_DESTINATION_TX[destination]}
                selected={settings.launchDestination === destination}
                style={themed($choice)}
                onPress={() => update({ launchDestination: destination })}
              />
            ))}
          </View>
        </SettingsAnchor>
        {Platform.OS === "web" ? null : (
          <SettingsAnchor id="haptics">
            <Switch
              testID="haptics-switch"
              labelTx="account:settings.haptics.label"
              value={settings.hapticsEnabled}
              onValueChange={(value) => update({ hapticsEnabled: value })}
            />
          </SettingsAnchor>
        )}
        <SettingsAnchor id="turns">
          <Switch
            testID="turns-switch"
            labelTx="account:settings.turns.label"
            helperTx="account:settings.turns.helper"
            value={settings.turnTab === true}
            onValueChange={(value) => update({ turnTab: value || undefined })}
          />
        </SettingsAnchor>
        {rulesSearchFiles.supported ? (
          <SettingsAnchor id="mobileData">
            <Switch
              testID="mobile-data-switch"
              labelTx="account:settings.mobileData.label"
              helperTx="account:settings.mobileData.helper"
              helperTxOptions={{ megabytes: formatNumber(downloadedMegabytes) }}
              value={mobileData}
              onValueChange={downloadOnMobileData}
            />
            {downloads.length > 0 ? (
              <Text
                testID="game-files-progress"
                preset="formHelper"
                tx="account:settings.mobileData.downloading"
                txOptions={{
                  share: downloadedShare({
                    done: downloads.reduce((sum, { done }) => sum + done, 0),
                    total: downloads.reduce((sum, { total }) => sum + total, 0),
                  }),
                }}
              />
            ) : null}
          </SettingsAnchor>
        ) : null}
        <Text tx="account:settings.appearance" preset="subheading" accessibilityRole="header" />
        <SettingsAnchor id="theme" style={themed($choices)}>
          <Text tx="account:settings.theme.heading" style={themed($label)} />
          <View style={themed($row)}>
            {THEMES.map((theme) => (
              <ChoiceButton
                key={theme}
                compact
                tx={`account:settings.theme.${theme}`}
                selected={settings.themePreference === theme}
                style={themed($choice)}
                onPress={() => update({ themePreference: theme })}
              />
            ))}
          </View>
        </SettingsAnchor>
        {onOpenAppIcon ? (
          <SettingsAnchor id="appIcon">
            <SettingsRow
              testID="settings-app-icon"
              tx="account:settings.appIcon.heading"
              topSeparator
              onPress={onOpenAppIcon}
            />
          </SettingsAnchor>
        ) : null}
        <Text tx="account:settings.prices" preset="subheading" accessibilityRole="header" />
        <SettingsAnchor id="otherStores" style={themed($choices)}>
          <Text tx="account:settings.otherStores.label" style={themed($label)} />
          <Text tx="account:settings.otherStores.helper" size="xs" />
          <View style={themed($row)}>
            {OTHER_STORES_CHOICES.map((choice) => (
              <ChoiceButton
                key={choice}
                compact
                testID={`other-stores-${choice}`}
                tx={`decks:collection.otherStoresChoice.${choice}`}
                selected={otherStores.choice === choice}
                style={themed($choice)}
                onPress={() => otherStores.choose(choice)}
              />
            ))}
          </View>
        </SettingsAnchor>
        {notifications ? (
          <>
            <Text
              tx="account:settings.notifications.heading"
              preset="subheading"
              accessibilityRole="header"
            />
            <SettingsAnchor id="feedbackReplies">
              <Switch
                testID="notify-feedback-switch"
                labelTx="account:settings.notifications.feedbackReplies"
                helperTx="account:settings.notifications.feedbackRepliesHelper"
                value={notifications.feedbackReplies}
                onValueChange={(on) => notifications.onChange("feedbackReplies", on)}
              />
            </SettingsAnchor>
            {notifications.renewalReminders !== undefined ? (
              <SettingsAnchor id="renewalReminders">
                <Switch
                  testID="notify-renewal-switch"
                  labelTx="account:settings.notifications.renewalReminders"
                  helperTx="account:settings.notifications.renewalRemindersHelper"
                  helperTxOptions={{ count: RENEWAL_REMINDER_DAYS }}
                  value={notifications.renewalReminders}
                  onValueChange={(on) => notifications.onChange("renewalReminders", on)}
                />
              </SettingsAnchor>
            ) : null}
          </>
        ) : null}
        <Text
          tx="account:settings.privacy.heading"
          preset="subheading"
          accessibilityRole="header"
        />
        <SettingsAnchor id="shareUsage">
          <Switch
            testID="analytics-switch"
            disabled={!analyticsConfigured() && !sharing}
            labelTx="account:shareUsage"
            helperTx="account:settings.privacy.shareUsageHelper"
            value={sharing}
            onValueChange={(value) => {
              const saved = setAnalyticsEnabled(value)
              setSharing(analyticsEnabled())
              setAnalyticsError(saved ? "" : translate("account:settings.privacy.saveFailed"))
            }}
          />
        </SettingsAnchor>
        {!analyticsConfigured() ? (
          <Text size="xs" tx="account:settings.privacy.unavailable" />
        ) : null}
        {analyticsError ? <Text accessibilityRole="alert" size="xs" text={analyticsError} /> : null}
        <SettingsAnchor id="storeLinks">
          <Switch
            testID="store-links-switch"
            labelTx="account:settings.privacy.storeLinks"
            helperTx="account:settings.privacy.storeLinksHelper"
            value={storeLinks}
            onValueChange={(value) => {
              setAffiliateLinksEnabled(value)
              setStoreLinks(value)
            }}
          />
        </SettingsAnchor>
        {onOpenBlockedPlayers ? (
          <SettingsAnchor id="blockedPlayers">
            <SettingsRow
              testID="settings-blocked-players"
              tx="connected:blockedPlayers.title"
              topSeparator
              onPress={onOpenBlockedPlayers}
            />
          </SettingsAnchor>
        ) : null}
        <Text tx="account:settings.about" preset="subheading" accessibilityRole="header" />
        <View>
          <SettingsAnchor id="version">
            <SettingsRow
              testID="settings-about"
              tx="account:settings.version"
              value={versionSummary()}
              topSeparator
              onPress={onOpenAbout}
            />
          </SettingsAnchor>
          <ListItem
            testID="copy-debug-info-button"
            tx={
              copyStatus === "copied" ? "account:settings.copied" : "account:settings.copyDebugInfo"
            }
            bottomSeparator
            onPress={async () => setCopyStatus((await copyDebugInfo()) ? "copied" : "failed")}
          />
          {copyStatus === "failed" ? (
            <Text tx="account:settings.copyFailed" size="sm" accessibilityLiveRegion="polite" />
          ) : null}
        </View>
        <SettingsAnchor id="syncStats">
          <Switch
            testID="sync-stats-switch"
            labelTx="account:settings.syncStats.label"
            helperTx="account:settings.syncStats.helper"
            value={settings.syncStats ?? false}
            onValueChange={(value) => update({ syncStats: value })}
          />
        </SettingsAnchor>
        <Sheet
          visible={choosingGame}
          onClose={() => setChoosingGame(false)}
          testID="default-game-dialog"
        >
          <ScrollView
            style={themed($sheetScroll)}
            contentContainerStyle={themed([$sheetScrollContent, $gameChoices])}
          >
            <Text tx="account:settings.chooseGame" preset="subheading" accessibilityRole="header" />
            <GameTypeList
              types={gameTypes}
              selectedId={selectedGameTypeId}
              detail={(type) => gameTypeDetail(type, settings.defaultPlayerCount)}
              onChoose={selectGameType}
            />
          </ScrollView>
        </Sheet>
      </OpenedItem.Provider>
    </SettingsPage>
  )
}

const $highlight: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  position: "absolute",
  top: -spacing.xs,
  bottom: -spacing.xs,
  start: -spacing.xs,
  end: -spacing.xs,
  borderRadius: radius.md,
  backgroundColor: colors.palette.neutral300,
})
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.md })
const $valueGrid: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $playerValue: ThemedStyle<ViewStyle> = () => ({ flex: 1 })
const $counterValue: ThemedStyle<ViewStyle> = () => ({ flex: 1.45 })
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $choice: ThemedStyle<ViewStyle> = () => ({ flexGrow: 1, minWidth: 56 })
const $label: ThemedStyle<TextStyle> = () => ({ fontWeight: "600" })
const $gameChoices: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
