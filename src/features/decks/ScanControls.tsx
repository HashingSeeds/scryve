import { StyleSheet, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { ChoiceButton } from "@/components/ChoiceButton"
import { Icon } from "@/components/Icon"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import type { DeckScanSlot } from "./deckScanSlot"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

export const CAMERA_BACKING = "rgba(0,0,0,0.62)"
export const CAMERA_WARN = "#DDA28E"
const ON_CAMERA = "#FFFFFF"
const ON_CAMERA_DIM = "rgba(255,255,255,0.72)"
const CAMERA_HAIRLINE = "rgba(255,255,255,0.16)"
const SCAN_FINISHES: readonly CardFinish[] = ["nonfoil", "foil", "etched"]
const SCAN_CONDITIONS: readonly CardCondition[] = ["NM", "LP", "MP", "HP", "DMG"]
export const SCAN_LANGUAGES = [
  "en",
  "ja",
  "fr",
  "de",
  "es",
  "it",
  "pt",
  "ko",
  "ru",
  "zhs",
  "zht",
] as const

export type ScanDeck = {
  sections: readonly { id: string; label: string }[]
  extras: readonly string[]
  extra: string | undefined
  onExtra: (section: string | undefined) => void
  moveExtra: (
    scanId: number,
    section: string | undefined,
  ) => DeckScanSlot | { error: string } | undefined
}

export type ScanBarItem = {
  key: string
  label: string
  accessibilityLabel?: string
  tone?: "dim" | "tint" | "warn"
  onPress?: () => void
}

export function LastCardBar({ items }: { items: readonly ScanBarItem[] }) {
  const { theme } = useAppTheme()
  return (
    <View style={$bar}>
      {items.map((item, index) => (
        <TouchableOpacity
          key={item.key}
          testID={`card-scan-bar-${item.key}`}
          accessibilityRole="button"
          accessibilityLabel={item.accessibilityLabel ?? item.label}
          disabled={!item.onPress}
          style={[$segment, index > 0 && $segmentDivider]}
          onPress={item.onPress}
        >
          <Text
            size="xs"
            weight="medium"
            numberOfLines={1}
            style={{
              color:
                item.tone === "tint"
                  ? theme.colors.tint
                  : item.tone === "warn"
                    ? CAMERA_WARN
                    : item.tone === "dim"
                      ? ON_CAMERA_DIM
                      : ON_CAMERA,
            }}
            text={item.label}
          />
        </TouchableOpacity>
      ))}
    </View>
  )
}

export function ScanRail({
  frame,
  torch,
  onTorch,
  onSettings,
}: {
  frame: { x: number; y: number }
  torch: boolean
  onTorch: () => void
  onSettings: () => void
}) {
  const { theme } = useAppTheme()
  return (
    <View style={[$rail, { top: frame.y, end: Math.max(0, (frame.x - RAIL_WIDTH) / 2) }]}>
      <TouchableOpacity
        testID="card-scan-torch"
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardScan.torch")}
        accessibilityState={{ selected: torch }}
        style={$railButton}
        onPress={onTorch}
      >
        <Icon icon="flash" size={22} color={torch ? theme.colors.tint : ON_CAMERA} />
      </TouchableOpacity>
      <TouchableOpacity
        testID="card-scan-settings"
        accessibilityRole="button"
        accessibilityLabel={translate("decks:cardScan.newScans")}
        style={$railButton}
        onPress={onSettings}
      >
        <Icon icon="settings" size={22} color={ON_CAMERA} />
      </TouchableOpacity>
    </View>
  )
}

export function NewScanDefaults({
  choosesCopy,
  deck,
  finish,
  condition,
  setLock,
  onFinish,
  onCondition,
  onSetLock,
}: {
  choosesCopy: boolean
  deck?: Pick<ScanDeck, "sections" | "extras" | "extra" | "onExtra">
  finish: CardFinish
  condition: CardCondition
  setLock: string
  onFinish: (finish: CardFinish) => void
  onCondition: (condition: CardCondition) => void
  onSetLock: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <>
      <Text preset="subheading" tx="decks:cardScan.newScans" />
      {choosesCopy ? (
        <>
          <View style={themed($choices)}>
            {SCAN_FINISHES.map((option) => (
              <ChoiceButton
                key={option}
                testID={`card-scan-finish-${option}`}
                compact
                tx={`decks:cardScan.finish.${option}`}
                selected={finish === option}
                onPress={() => onFinish(option)}
              />
            ))}
          </View>
          <View style={themed($choices)}>
            {SCAN_CONDITIONS.map((option) => (
              <ChoiceButton
                key={option}
                testID={`card-scan-condition-${option}`}
                compact
                tx={`decks:cardScan.condition.${option}`}
                selected={condition === option}
                onPress={() => onCondition(option)}
              />
            ))}
          </View>
        </>
      ) : null}
      {deck ? (
        <View style={themed($choices)}>
          <Text size="sm" tone="dim" style={$choiceLabel} tx="decks:cardScan.extras" />
          {[undefined, ...deck.extras].map((id) => (
            <ChoiceButton
              key={id ?? "box"}
              testID={`card-scan-extra-${id ?? "box"}`}
              compact
              text={
                id
                  ? deck.sections.find((section) => section.id === id)?.label
                  : translate("decks:cardScan.boxOnly")
              }
              selected={deck.extra === id}
              onPress={() => deck.onExtra(id)}
            />
          ))}
        </View>
      ) : null}
      <View style={themed($choices)}>
        <ChoiceButton
          testID="card-scan-set-lock"
          compact
          selected={Boolean(setLock)}
          text={
            setLock
              ? `${translate("decks:cardScan.setLock")}: ${setLock}`
              : translate("decks:cardScan.setLockAny")
          }
          onPress={onSetLock}
        />
      </View>
    </>
  )
}

export function ScanLanguageSheet({
  visible,
  language,
  onPick,
  onClose,
}: {
  visible: boolean
  language: string
  onPick: (language: string) => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <Sheet visible={visible} onClose={onClose} testID="card-scan-language-sheet">
      <View style={themed($scanSheet)}>
        <Text preset="subheading" tx="decks:cardScan.language" />
        <View style={themed($choices)}>
          {SCAN_LANGUAGES.map((code) => (
            <ChoiceButton
              key={code}
              testID={`card-scan-language-${code}`}
              compact
              text={code.toUpperCase()}
              selected={language === code}
              onPress={() => onPick(code)}
            />
          ))}
        </View>
      </View>
    </Sheet>
  )
}

const $bar: ViewStyle = {
  flexDirection: "row",
  minHeight: 44,
  borderTopWidth: StyleSheet.hairlineWidth,
  borderTopColor: CAMERA_HAIRLINE,
}
const $segment: ViewStyle = {
  flexGrow: 1,
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: 6,
}
const $segmentDivider: ViewStyle = {
  borderStartWidth: StyleSheet.hairlineWidth,
  borderStartColor: CAMERA_HAIRLINE,
}
const RAIL_WIDTH = 40
const $rail: ViewStyle = {
  position: "absolute",
  width: RAIL_WIDTH,
  borderRadius: radius.lg,
  backgroundColor: CAMERA_BACKING,
}
const $railButton: ViewStyle = { height: 48, alignItems: "center", justifyContent: "center" }
export const $scanSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  gap: spacing.xs,
})
const $choiceLabel: TextStyle = { marginEnd: 4 }
