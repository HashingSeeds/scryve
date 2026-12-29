import { useEffect, useMemo, useRef, useState } from "react"
import { StyleSheet, TouchableOpacity, View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"
import { Gesture, GestureDetector } from "react-native-gesture-handler"
import Animated, { type AnimatedStyle } from "react-native-reanimated"

import { ChoiceButton } from "@/components/ChoiceButton"
import { Icon } from "@/components/Icon"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { formatNumber, formatPercent, isolate, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import type { ThemedStyle } from "@/theme/types"

import type { DeckScanSlot } from "./deckScanSlot"
import type { CardCondition, CardFinish } from "../../../convex/lib/cardPricing"

export const CAMERA_BACKING = "rgba(0,0,0,0.62)"
export const CAMERA_WARN = "#DDA28E"
export const ON_CAMERA = "#FFFFFF"
export const ON_CAMERA_DIM = "rgba(255,255,255,0.72)"
export const ON_CAMERA_FILL = "rgba(255,255,255,0.14)"
export const CAMERA_HAIRLINE = "rgba(255,255,255,0.16)"
const SCAN_FINISHES: readonly CardFinish[] = ["nonfoil", "foil", "etched"]
const SCAN_CONDITIONS: readonly CardCondition[] = ["NM", "LP", "MP", "HP", "DMG"]
export const TORCH_LEVEL_STEPS = [0, 0.2, 0.5, 1] as const
const ZOOM_DIAL_TICKS = 21
const ZOOM_DIAL_COLLAPSE_MS = 900
const ZOOM_DRAG_DOUBLING_PX = 90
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
  "ph",
  "qya",
] as const

export function torchStepsFor(torchLevels: number): readonly number[] {
  return torchLevels > 1 ? TORCH_LEVEL_STEPS : [0, 1]
}

export function nextTorchLevel(current: number, torchLevels: number): number {
  const steps = torchStepsFor(torchLevels)
  const next = steps.find((step) => step > current + 0.01)
  return next ?? 0
}

export function clampZoom(
  value: number,
  minZoom: number,
  maxZoom: number,
  presets?: readonly number[],
) {
  const clamped = Math.min(maxZoom, Math.max(minZoom, value))
  const rounded = Math.round(clamped * 10) / 10
  if (presets) {
    const snap = presets.find((preset) => Math.abs(preset - rounded) <= 0.04)
    if (snap !== undefined) return snap
  }
  return rounded
}

function formatZoomValue(zoom: number, withUnit: boolean) {
  const rounded = Math.round(zoom * 10) / 10
  const digits = formatNumber(rounded, {
    minimumFractionDigits: Number.isInteger(rounded) ? 0 : 1,
    maximumFractionDigits: 1,
  })
  return isolate(withUnit ? `${digits}\u00d7` : digits)
}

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
  confidence?: "green" | "amber" | "red"
  dropdown?: boolean
  onConfirm?: () => void
  onPress?: () => void
}

export function LastCardBar({ items }: { items: readonly ScanBarItem[] }) {
  const { theme } = useAppTheme()
  if (items.length === 0) return null
  return (
    <View style={$bar}>
      {items.map((item) => {
        const color =
          item.tone === "tint"
            ? theme.colors.tint
            : item.tone === "warn"
              ? CAMERA_WARN
              : item.tone === "dim"
                ? ON_CAMERA_DIM
                : ON_CAMERA
        const isSet = item.key === "set"
        const isWhere = item.key === "where"
        return (
          <View
            key={item.key}
            testID={`card-scan-bar-${item.key}-segment`}
            style={[
              $segmentWrap,
              isSet ? $setSegment : $flexSegment,
              items.length > 2 && isWhere && $sectionRow,
            ]}
          >
            {item.onConfirm ? (
              <TouchableOpacity
                testID={`card-scan-bar-${item.key}-confirm`}
                accessibilityRole="button"
                accessibilityLabel={joinParts([
                  translate("common:save"),
                  item.accessibilityLabel ?? item.label,
                ])}
                style={$confirmTick}
                onPress={item.onConfirm}
              >
                <Icon icon="check" size={18} color={theme.colors.tint} />
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              testID={`card-scan-bar-${item.key}`}
              accessibilityRole="button"
              accessibilityLabel={item.accessibilityLabel ?? item.label}
              disabled={!item.onPress}
              style={[$segmentButton, isSet && $setSegmentButton]}
              onPress={item.onPress}
            >
              <Text
                size="xs"
                weight="medium"
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.8}
                style={[$segmentLabel, { color }]}
                text={item.label}
              />
              {item.dropdown ? <Icon icon="chevronDown" size={13} color={color} /> : null}
            </TouchableOpacity>
            {item.confidence === "amber" || item.confidence === "red" ? (
              <View
                pointerEvents="none"
                style={[$outline, item.confidence === "amber" ? $segmentAmber : $segmentRed]}
              />
            ) : null}
          </View>
        )
      })}
    </View>
  )
}

export function ScanRail({
  bottom,
  log,
  torchLevel,
  torchLevels,
  hasTorch = true,
  onTorch,
  zoom,
  zoomPresets,
  onZoom,
  language,
  onLanguage,
  onSearch,
  onSettings,
}: {
  bottom: number
  log?: {
    label: string
    accessibilityLabel: string
    active: boolean
    warn?: boolean
    pulseStyle?: AnimatedStyle<ViewStyle>
    onPress: () => void
  }
  torchLevel: number
  torchLevels: number
  hasTorch?: boolean
  onTorch: () => void
  zoom?: number
  zoomPresets?: readonly number[]
  onZoom?: (next: number) => void
  language?: { code: string; active: boolean; accessibilityLabel: string }
  onLanguage?: () => void
  onSearch: () => void
  onSettings?: () => void
}) {
  const { theme } = useAppTheme()
  const steps = torchStepsFor(torchLevels)
  const lit = torchLevel > 0.001
  const litStepIndex = lit
    ? Math.max(
        1,
        steps.findIndex((step) => step >= torchLevel - 0.01),
      )
    : 0
  const showZoom = zoom !== undefined && zoomPresets && zoomPresets.length > 1 && onZoom
  const zoomed = zoom !== undefined && Math.abs(zoom - 1) > 0.05
  function cycleZoom() {
    if (!showZoom) return
    const next = zoomPresets.find((preset) => preset > zoom + 0.05) ?? zoomPresets[0] ?? 1
    onZoom(next)
  }
  return (
    <View pointerEvents="box-none" style={[$railWrap, { bottom }]}>
      <View style={$rail}>
        {log ? (
          <>
            <TouchableOpacity
              testID="card-scan-review"
              accessibilityRole="button"
              accessibilityLabel={log.accessibilityLabel}
              style={$railLogButton}
              onPress={log.onPress}
            >
              <Animated.View style={[$railLogInner, log.pulseStyle]}>
                <Icon icon="list" size={16} color={log.warn ? CAMERA_WARN : theme.colors.tint} />
                <Text
                  size="xs"
                  weight="semiBold"
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.85}
                  style={[$railLogLabel, { color: log.active ? ON_CAMERA : ON_CAMERA_DIM }]}
                  text={log.label}
                />
              </Animated.View>
            </TouchableOpacity>
            <View style={$railDivider} />
          </>
        ) : null}
        {hasTorch ? (
          <TouchableOpacity
            testID="card-scan-torch"
            accessibilityRole="button"
            accessibilityLabel={translate("decks:cardScan.torch")}
            accessibilityValue={lit ? { text: formatPercent(torchLevel) } : undefined}
            accessibilityState={{ selected: lit }}
            style={$railButton}
            onPress={onTorch}
          >
            <Icon icon="flash" size={22} color={lit ? theme.colors.tint : ON_CAMERA} />
            {steps.length > 2 && lit ? (
              <View style={$torchDots} pointerEvents="none">
                {steps.slice(1).map((step, index) => (
                  <View
                    key={step}
                    style={[
                      $torchDot,
                      index < litStepIndex ? { backgroundColor: theme.colors.tint } : $torchDotDim,
                    ]}
                  />
                ))}
              </View>
            ) : null}
          </TouchableOpacity>
        ) : null}
        {showZoom ? (
          <TouchableOpacity
            testID="card-scan-zoom-rail"
            accessibilityRole="button"
            accessibilityLabel={formatZoomValue(zoom, true)}
            accessibilityState={{ selected: zoomed }}
            style={$railButton}
            onPress={cycleZoom}
          >
            <Text
              size="xs"
              weight="semiBold"
              style={{ color: zoomed ? theme.colors.tint : ON_CAMERA }}
              text={formatZoomValue(zoom, true)}
            />
          </TouchableOpacity>
        ) : null}
        {language && onLanguage ? (
          <TouchableOpacity
            testID="card-scan-catalog-language"
            accessibilityRole="button"
            accessibilityLabel={language.accessibilityLabel}
            accessibilityState={{ selected: language.active }}
            style={$railButton}
            onPress={onLanguage}
          >
            <Text
              size="xs"
              weight="semiBold"
              style={{ color: language.active ? theme.colors.tint : ON_CAMERA }}
              text={language.code}
            />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          testID="card-scan-search"
          accessibilityRole="button"
          accessibilityLabel={translate("decks:cardScan.addCardTitle")}
          style={$railButton}
          onPress={onSearch}
        >
          <Icon icon="search" size={22} color={ON_CAMERA} />
        </TouchableOpacity>
        {onSettings ? (
          <TouchableOpacity
            testID="card-scan-settings"
            accessibilityRole="button"
            accessibilityLabel={translate("decks:cardScan.newScans")}
            style={$railButton}
            onPress={onSettings}
          >
            <Icon icon="settings" size={22} color={ON_CAMERA} />
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  )
}

export function ScanZoomControl({
  top,
  zoom,
  minZoom,
  maxZoom,
  presets,
  onZoom,
}: {
  top: number
  zoom: number
  minZoom: number
  maxZoom: number
  presets: readonly number[]
  onZoom: (next: number) => void
}) {
  const { theme } = useAppTheme()
  const [dialOpen, setDialOpen] = useState(false)
  const collapseTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const dragStartZoom = useRef(zoom)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const onZoomRef = useRef(onZoom)
  onZoomRef.current = onZoom

  useEffect(() => () => clearTimeout(collapseTimer.current), [])

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-6, 6])
        .failOffsetY([-18, 18])
        .runOnJS(true)
        .onStart(() => {
          clearTimeout(collapseTimer.current)
          dragStartZoom.current = zoomRef.current
          setDialOpen(true)
        })
        .onUpdate((event) => {
          const scaled =
            dragStartZoom.current * Math.pow(2, event.translationX / ZOOM_DRAG_DOUBLING_PX)
          onZoomRef.current(clampZoom(scaled, minZoom, maxZoom, presets))
        })
        .onFinalize(() => {
          clearTimeout(collapseTimer.current)
          collapseTimer.current = setTimeout(() => setDialOpen(false), ZOOM_DIAL_COLLAPSE_MS)
        }),
    [maxZoom, minZoom, presets],
  )

  const activePreset = useMemo(() => {
    let best = presets[0] ?? 1
    let bestDiff = Infinity
    for (const preset of presets) {
      const diff = Math.abs(Math.log(Math.max(zoom, 0.1) / Math.max(preset, 0.1)))
      if (diff < bestDiff) {
        bestDiff = diff
        best = preset
      }
    }
    return best
  }, [presets, zoom])

  const logMin = Math.log(Math.max(minZoom, 0.1))
  const logSpan = Math.max(0.01, Math.log(Math.max(maxZoom, 0.2)) - logMin)
  const progress = Math.min(1, Math.max(0, (Math.log(Math.max(zoom, 0.1)) - logMin) / logSpan))

  return (
    <View testID="card-scan-zoom" style={[$zoomWrap, { top }]} pointerEvents="box-none">
      <GestureDetector gesture={pan}>
        <View style={$zoomStack} onStartShouldSetResponder={() => true}>
          {dialOpen ? (
            <>
              <View style={$zoomBadge}>
                <Text
                  size="xs"
                  weight="semiBold"
                  style={{ color: theme.colors.tint }}
                  text={formatZoomValue(zoom, true)}
                />
              </View>
              <View style={$zoomDial} testID="card-scan-zoom-dial">
                <View style={$zoomTicks}>
                  {Array.from({ length: ZOOM_DIAL_TICKS }, (_, index) => {
                    const major = index % 5 === 0
                    const position = index / (ZOOM_DIAL_TICKS - 1)
                    const active = Math.abs(position - progress) < 0.06
                    return (
                      <View
                        key={index}
                        style={[
                          $zoomTick,
                          major ? $zoomTickMajor : $zoomTickMinor,
                          active ? { backgroundColor: theme.colors.tint } : undefined,
                        ]}
                      />
                    )
                  })}
                </View>
                <View
                  pointerEvents="none"
                  style={[
                    $zoomNeedle,
                    {
                      backgroundColor: theme.colors.tint,
                      start: `${Math.round(progress * 100)}%`,
                    },
                  ]}
                />
              </View>
            </>
          ) : (
            <View style={$zoomPill}>
              {presets.map((preset) => {
                const isActive = preset === activePreset
                const label = isActive
                  ? formatZoomValue(zoom, true)
                  : formatZoomValue(preset, false)
                return (
                  <TouchableOpacity
                    key={preset}
                    testID={`card-scan-zoom-${preset}`}
                    accessibilityRole="button"
                    accessibilityLabel={formatZoomValue(preset, true)}
                    accessibilityState={{ selected: isActive }}
                    style={[$zoomChip, isActive && $zoomChipActive]}
                    onPress={() => onZoom(preset)}
                  >
                    <Text
                      size="xs"
                      weight={isActive ? "semiBold" : "medium"}
                      style={{ color: isActive ? theme.colors.tint : ON_CAMERA }}
                      text={label}
                    />
                  </TouchableOpacity>
                )
              })}
            </View>
          )}
        </View>
      </GestureDetector>
    </View>
  )
}

export function NewScanDefaults({
  choosesCopy,
  deck,
  finishes = SCAN_FINISHES,
  finish,
  condition,
  setLock,
  lookingFor,
  showPrices,
  onFinish,
  onCondition,
  onSetLock,
  onShowPrices,
}: {
  choosesCopy: boolean
  deck?: Pick<ScanDeck, "sections" | "extras" | "extra" | "onExtra">
  finishes?: readonly CardFinish[]
  finish: CardFinish
  condition: CardCondition
  setLock: string
  lookingFor?: { picked: number; onOpen: () => void }
  showPrices: boolean
  onFinish: (finish: CardFinish) => void
  onCondition: (condition: CardCondition) => void
  onSetLock: () => void
  onShowPrices?: (next: boolean) => void
}) {
  const { themed } = useAppTheme()
  return (
    <>
      <Text preset="subheading" tx="decks:cardScan.newScans" />
      {choosesCopy ? (
        <>
          <View style={themed($choices)}>
            {finishes.map((option) => (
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
        {lookingFor?.picked ? null : (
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
        )}
        {onShowPrices ? (
          <ChoiceButton
            testID="card-scan-show-prices"
            compact
            selected={showPrices}
            tx="decks:cardScan.showPrices"
            onPress={() => onShowPrices(!showPrices)}
          />
        ) : null}
        {lookingFor ? (
          <ChoiceButton
            testID="card-scan-looking-for"
            compact
            selected={lookingFor.picked > 0}
            text={
              lookingFor.picked
                ? translate("decks:cardScan.lookingForCount", { count: lookingFor.picked })
                : translate("decks:cardScan.lookFor")
            }
            onPress={lookingFor.onOpen}
          />
        ) : null}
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
  flexWrap: "wrap",
  gap: 6,
  paddingTop: 4,
}
const $segmentWrap: ViewStyle = {
  flexDirection: "row",
  minHeight: 40,
  borderRadius: radius.sm,
  overflow: "hidden",
  backgroundColor: "rgba(255,255,255,0.10)",
}
const $flexSegment: ViewStyle = { flex: 1, minWidth: 86 }
const $setSegment: ViewStyle = { flexShrink: 0, minWidth: 64 }
const $sectionRow: ViewStyle = { flexBasis: "100%" }
const BUTTON_PAD = 8
const $segmentButton: ViewStyle = {
  flex: 1,
  minWidth: 0,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: 3,
  paddingHorizontal: BUTTON_PAD,
}
const $setSegmentButton: ViewStyle = {
  flex: 0,
  paddingHorizontal: 9,
}
const $segmentLabel: TextStyle = { flexShrink: 1, textAlign: "center" }
const TICK_WIDTH = 34
const $confirmTick: ViewStyle = {
  width: TICK_WIDTH,
  borderEndColor: CAMERA_HAIRLINE,
  borderEndWidth: 1,
  backgroundColor: ON_CAMERA_FILL,
  alignItems: "center",
  justifyContent: "center",
}
const $outline: ViewStyle = {
  ...StyleSheet.absoluteFill,
  borderRadius: radius.sm,
}
const $segmentAmber: ViewStyle = {
  borderWidth: 1.5,
  borderStyle: "dashed",
  borderColor: CAMERA_WARN,
}
const $segmentRed: ViewStyle = {
  borderWidth: 2,
  borderColor: "#FF5C5C",
}
const $railWrap: ViewStyle = {
  position: "absolute",
  start: 0,
  end: 0,
  paddingHorizontal: 12,
  alignItems: "center",
}
const $rail: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  maxWidth: "100%",
  paddingHorizontal: 6,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
const $railLogButton: ViewStyle = {
  height: 44,
  paddingHorizontal: 12,
  flexShrink: 1,
  alignItems: "center",
  justifyContent: "center",
}
const $railLogInner: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
}
const $railLogLabel: TextStyle = {
  fontVariant: ["tabular-nums"],
  flexShrink: 1,
}
const $railDivider: ViewStyle = {
  width: 1,
  height: 22,
  marginHorizontal: 3,
  backgroundColor: CAMERA_HAIRLINE,
}
const $railButton: ViewStyle = {
  minWidth: 44,
  height: 44,
  paddingHorizontal: 8,
  alignItems: "center",
  justifyContent: "center",
  gap: 3,
}
const $torchDots: ViewStyle = { flexDirection: "row", gap: 3 }
const $torchDot: ViewStyle = { width: 4, height: 4, borderRadius: 2 }
const $torchDotDim: ViewStyle = { backgroundColor: CAMERA_HAIRLINE }
const $zoomWrap: ViewStyle = {
  position: "absolute",
  start: 0,
  end: 0,
  alignItems: "center",
}
const $zoomStack: ViewStyle = { alignItems: "center", gap: 6 }
const $zoomPill: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  gap: 2,
  padding: 4,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
const $zoomChip: ViewStyle = {
  minWidth: 36,
  height: 36,
  paddingHorizontal: 6,
  borderRadius: radius.full,
  alignItems: "center",
  justifyContent: "center",
}
const $zoomChipActive: ViewStyle = { backgroundColor: "rgba(0,0,0,0.45)" }
const $zoomBadge: ViewStyle = {
  position: "absolute",
  bottom: 50,
  paddingHorizontal: 10,
  paddingVertical: 3,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
}
const $zoomDial: ViewStyle = {
  width: 220,
  height: 44,
  paddingHorizontal: 14,
  borderRadius: radius.full,
  backgroundColor: CAMERA_BACKING,
  justifyContent: "center",
  overflow: "hidden",
}
const $zoomTicks: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
}
const $zoomTick: ViewStyle = { width: 1.5, borderRadius: 1, backgroundColor: ON_CAMERA_DIM }
const $zoomTickMajor: ViewStyle = { height: 16 }
const $zoomTickMinor: ViewStyle = { height: 9, opacity: 0.55 }
const $zoomNeedle: ViewStyle = {
  position: "absolute",
  top: 8,
  bottom: 8,
  width: 2,
  marginStart: -1,
  borderRadius: 1,
}
export const $scanSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $choices: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  gap: spacing.xs,
})
const $choiceLabel: TextStyle = { marginEnd: 4 }
