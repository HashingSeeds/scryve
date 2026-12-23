import type { ReactNode } from "react"
import { useMemo, useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Pressable, ScrollView, View } from "react-native"
import Svg, { Circle, Path, Rect } from "react-native-svg"

import { ChoiceButton } from "@/components/ChoiceButton"
import { Icon } from "@/components/Icon"
import { Sheet } from "@/components/Sheet"
import { $sheetScroll, $sheetScrollContent } from "@/components/sheetStyles"
import { Text } from "@/components/Text"
import { useSheetPresence } from "@/components/useSheetPresence"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { textStart } from "@/theme/direction"
import type { Colors, ThemedStyle } from "@/theme/types"
import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import { gameTypeLabel, type GameTab, type GameType } from "./gameTypes"
import { playSystemShortLabel, type PlaySystemId } from "./playSystems"

export interface GamePickerProps {
  tabs: readonly GameTab[]
  recentTypes?: readonly GameType[]
  selectedId: string
  detail: (type: GameType) => string
  counterDetail: (type: GameType) => string
  onChoose: (type: GameType) => void
  /** why: host sheets swap their own body in place to avoid nested native bottom sheets on iOS and Android. */
  onOpenPicker?: () => void
  onPickerDismissed?: () => void
}

export interface GamePickerBodyProps {
  tabs: readonly GameTab[]
  recentTypes?: readonly GameType[]
  selectedId: string
  counterDetail: (type: GameType) => string
  onChoose: (type: GameType) => void
  onClose: () => void
}

const tabKey = (tab: { system?: PlaySystemId }) => tab.system ?? "none"

const SYSTEM_ACCENT: Record<PlaySystemId, (colors: Colors) => string> = {
  mtg: (colors) => colors.brandText,
  ygo: (colors) => colors.searchSections[4],
  pokemon: (colors) => colors.searchSections[0],
  lorcana: (colors) => colors.searchSections[2],
  fab: (colors) => colors.searchSections[5],
  riftbound: (colors) => colors.searchSections[1],
  onepiece: (colors) => colors.searchSections[6],
  gundam: (colors) => colors.searchSections[3],
}

function systemAccent(system: PlaySystemId | undefined, colors: Colors): string {
  return system ? SYSTEM_ACCENT[system](colors) : colors.textDim
}

const SYSTEM_GLYPH: Record<PlaySystemId, () => ReactNode> = {
  mtg: () => <Path d="M12 3 14.7 9.3 21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z" />,
  ygo: () => (
    <>
      <Path d="M4 6h16l-8 14Z" />
      <Circle cx={12} cy={11.5} r={2} />
    </>
  ),
  pokemon: () => (
    <>
      <Circle cx={12} cy={12} r={8.5} />
      <Circle cx={12} cy={12} r={2.5} />
      <Path d="M3.5 12h6m5 0h6" />
    </>
  ),
  lorcana: () => <Path d="M12 3.5c3.2 4.3 6 7.4 6 10.7a6 6 0 1 1-12 0c0-3.3 2.8-6.4 6-10.7Z" />,
  fab: () => (
    <>
      <Path d="M12 3.5 19 6.5v5.5c0 4.5-3 7.5-7 8.5-4-1-7-4-7-8.5V6.5Z" />
      <Path d="M12 7.5v9" />
    </>
  ),
  riftbound: () => (
    <>
      <Path d="M12 3 19 7v10l-7 4-7-4V7Z" />
      <Path d="m12 3 4 9-4 9-4-9Z" />
    </>
  ),
  onepiece: () => (
    <>
      <Circle cx={12} cy={12} r={5.5} />
      <Circle cx={12} cy={12} r={1.8} />
      <Path d="M12 3.5v3m0 11v3M3.5 12h3m11 0h3M6 6l2.1 2.1m7.8 7.8L18 18m0-12-2.1 2.1M8.1 15.9 6 18" />
    </>
  ),
  gundam: () => (
    <>
      <Path d="M12 3 18 8l-6 4-6-5Z" />
      <Path d="M12 12v9" />
    </>
  ),
}

function defaultGlyph() {
  return (
    <>
      <Rect x={4.5} y={4.5} width={6} height={6} rx={1.5} />
      <Rect x={13.5} y={4.5} width={6} height={6} rx={1.5} />
      <Rect x={4.5} y={13.5} width={6} height={6} rx={1.5} />
      <Rect x={13.5} y={13.5} width={6} height={6} rx={1.5} />
    </>
  )
}

function SystemGlyph({
  system,
  color,
  size,
}: {
  system: PlaySystemId | undefined
  color: string
  size: number
}) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...decorativeSvgProps({ accessible: false })}
    >
      {(system ? SYSTEM_GLYPH[system] : defaultGlyph)()}
    </Svg>
  )
}

function SystemEmblem({
  system,
  size = "md",
}: {
  system: PlaySystemId | undefined
  size?: "sm" | "md"
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const accent = systemAccent(system, colors)
  const boxStyle = size === "sm" ? $emblemSm : $emblemMd
  const iconSize = size === "sm" ? 16 : 18
  return (
    <View style={[themed($emblem), boxStyle, { backgroundColor: `${accent}20` }]}>
      <SystemGlyph system={system} color={accent} size={iconSize} />
    </View>
  )
}

function selectedEntry(tabs: readonly GameTab[], selectedId: string) {
  for (const tab of tabs) {
    const type = tab.types.find((candidate) => candidate.id === selectedId)
    if (type) return { tab, type }
  }
  const firstTab = tabs[0]
  return firstTab?.types[0] ? { tab: firstTab, type: firstTab.types[0] } : undefined
}

function pairRows<T>(items: readonly T[]): readonly (readonly [T, T | undefined])[] {
  const rows: [T, T | undefined][] = []
  for (let index = 0; index < items.length; index += 2) {
    rows.push([items[index], items[index + 1]])
  }
  return rows
}

export function GamePicker({
  tabs,
  recentTypes,
  selectedId,
  detail,
  counterDetail,
  onChoose,
  onOpenPicker,
  onPickerDismissed,
}: GamePickerProps) {
  const { themed } = useAppTheme()
  const [sheetOpen, setSheetOpen] = useState(false)
  const presence = useSheetPresence(sheetOpen ? true : undefined)
  const current = selectedEntry(tabs, selectedId)
  const totalTypes = useMemo(() => tabs.reduce((sum, tab) => sum + tab.types.length, 0), [tabs])
  const canChange = totalTypes > 1

  if (!current) return null

  const singleFormat = current.tab.types.length === 1
  const title = singleFormat
    ? playSystemShortLabel(current.type.system)
    : gameTypeLabel(current.type)
  const subtitle = singleFormat ? counterDetail(current.type) : detail(current.type)

  function open() {
    if (!canChange) return
    if (onOpenPicker) onOpenPicker()
    else setSheetOpen(true)
  }

  return (
    <>
      <Pressable
        testID="game-picker-trigger"
        disabled={!canChange}
        accessibilityRole={canChange ? "button" : undefined}
        accessibilityState={canChange ? { disabled: false } : { disabled: true }}
        accessibilityLabel={joinParts([
          translate("play:newGame.gameLabel"),
          title,
          subtitle,
          canChange ? translate("play:newGame.changeGame") : undefined,
        ])}
        style={({ pressed }) => [themed($trigger), pressed && canChange && themed($triggerPressed)]}
        onPress={open}
      >
        <SystemEmblem system={current.type.system} size="md" />
        <View style={$triggerMeta}>
          <Text
            testID="game-picker-title"
            text={title}
            weight="semiBold"
            numberOfLines={1}
            style={themed($triggerTitle)}
          />
          <Text
            testID="game-picker-subtitle"
            text={subtitle}
            size="xs"
            tone="dim"
            numberOfLines={1}
            style={themed($triggerSubtitle)}
          />
        </View>
        {canChange ? (
          <View style={themed($changePill)}>
            <Text
              tx="play:newGame.changeGame"
              size="xs"
              weight="semiBold"
              style={themed($changePillText)}
            />
          </View>
        ) : null}
      </Pressable>

      {!onOpenPicker && presence.shown ? (
        <Sheet
          visible={presence.visible}
          onClose={() => setSheetOpen(false)}
          onDismissed={() => {
            presence.onDismissed()
            onPickerDismissed?.()
          }}
          testID="game-picker-sheet"
        >
          <GamePickerBody
            tabs={tabs}
            recentTypes={recentTypes}
            selectedId={selectedId}
            counterDetail={counterDetail}
            onClose={() => setSheetOpen(false)}
            onChoose={(type) => {
              setSheetOpen(false)
              onChoose(type)
            }}
          />
        </Sheet>
      ) : null}
    </>
  )
}

export function GamePickerBody({
  tabs,
  recentTypes = [],
  selectedId,
  counterDetail,
  onChoose,
  onClose,
}: GamePickerBodyProps) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const [browsingKey, setBrowsingKey] = useState<string>()
  const selectedTab = tabs.find((tab) => tab.types.some((type) => type.id === selectedId))
  const browsingTab = browsingKey ? tabs.find((tab) => tabKey(tab) === browsingKey) : undefined
  const showRecents =
    recentTypes.length > 0 && (recentTypes.length > 1 || recentTypes[0]?.id !== selectedId)

  if (browsingTab) {
    const systemTitle = playSystemShortLabel(browsingTab.system)
    return (
      <View testID="game-picker-formats" style={$pickerRoot}>
        <View style={themed($headerRow)}>
          <View style={$headerSideStart}>
            <Pressable
              testID="game-picker-back"
              accessibilityRole="button"
              accessibilityLabel={translate("play:newGame.gamesBack")}
              style={({ pressed }) => [themed($backButton), pressed && themed($pressedSubtle)]}
              onPress={() => setBrowsingKey(undefined)}
            >
              <Icon icon="back" size={16} color={colors.brandText} />
              <Text
                tx="play:newGame.gamesBack"
                size="xs"
                weight="semiBold"
                style={themed($actionLinkText)}
              />
            </Pressable>
          </View>
          <Text
            text={systemTitle}
            preset="subheading"
            accessibilityRole="header"
            numberOfLines={1}
            style={themed($headerCenterTitle)}
          />
          <View style={$headerSideEnd}>
            <Pressable
              testID="game-picker-close"
              accessibilityRole="button"
              style={({ pressed }) => [themed($closeButton), pressed && themed($pressedSubtle)]}
              onPress={onClose}
            >
              <Text tx="common:close" size="xs" weight="semiBold" style={themed($closeText)} />
            </Pressable>
          </View>
        </View>
        <ScrollView
          style={themed($sheetScroll)}
          contentContainerStyle={themed([$sheetScrollContent, $formatList])}
          keyboardShouldPersistTaps="handled"
        >
          {browsingTab.types.map((type) => (
            <ChoiceButton
              key={type.id}
              testID={`game-type-${type.id}`}
              text={gameTypeLabel(type)}
              detail={counterDetail(type)}
              detailShrinks
              selected={type.id === selectedId}
              onPress={() => onChoose(type)}
            />
          ))}
        </ScrollView>
      </View>
    )
  }

  return (
    <View testID="game-picker-games" style={$pickerRoot}>
      <View style={themed($headerRow)}>
        <Text
          tx="play:newGame.chooseGame"
          preset="subheading"
          accessibilityRole="header"
          style={$headerTitle}
        />
        <Pressable
          testID="game-picker-close"
          accessibilityRole="button"
          style={({ pressed }) => [themed($closeButton), pressed && themed($pressedSubtle)]}
          onPress={onClose}
        >
          <Text tx="common:close" size="xs" weight="semiBold" style={themed($closeText)} />
        </Pressable>
      </View>
      <ScrollView
        style={themed($sheetScroll)}
        contentContainerStyle={themed([$sheetScrollContent, $gridContent])}
        keyboardShouldPersistTaps="handled"
      >
        {showRecents ? (
          <View style={themed($group)}>
            <Text
              tx="play:newGame.recentSetups"
              size="xs"
              weight="medium"
              tone="dim"
              style={themed($groupHeading)}
            />
            <View style={themed($recentWrap)}>
              {recentTypes.map((type) => {
                const selected = type.id === selectedId
                const accent = systemAccent(type.system, colors)
                const tab = tabs.find((candidate) => tabKey(candidate) === tabKey(type))
                const label =
                  tab && tab.types.length === 1
                    ? playSystemShortLabel(type.system)
                    : joinParts([playSystemShortLabel(type.system), gameTypeLabel(type)])
                return (
                  <Pressable
                    key={type.id}
                    testID={`game-recent-${type.id}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    style={({ pressed }) => [
                      themed($recentChip),
                      selected && themed($recentChipSelected),
                      pressed && themed($pressedSubtle),
                    ]}
                    onPress={() => onChoose(type)}
                  >
                    <View style={[$recentDot, { backgroundColor: accent }]} />
                    <Text
                      text={label}
                      size="xs"
                      weight="medium"
                      numberOfLines={1}
                      style={themed($recentChipText)}
                    />
                  </Pressable>
                )
              })}
            </View>
          </View>
        ) : null}

        <View style={themed($group)}>
          {showRecents ? (
            <Text
              tx="play:newGame.allGames"
              size="xs"
              weight="medium"
              tone="dim"
              style={themed($groupHeading)}
            />
          ) : null}
          <SystemGrid items={tabs}>
            {(tab) => (
              <SystemTile
                testID={`game-tab-${tabKey(tab)}`}
                system={tab.system}
                subtitle={
                  tab.types.length === 1 && tab.types[0]
                    ? counterDetail(tab.types[0])
                    : translate("play:newGame.formatCount", { count: tab.types.length })
                }
                selected={tab === selectedTab}
                onPress={() => {
                  if (tab.types.length === 1 && tab.types[0]) onChoose(tab.types[0])
                  else setBrowsingKey(tabKey(tab))
                }}
              />
            )}
          </SystemGrid>
        </View>
      </ScrollView>
    </View>
  )
}

export function SystemGrid<T extends { system?: PlaySystemId }>({
  items,
  children,
}: {
  items: readonly T[]
  children: (item: T) => ReactNode
}) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($grid)}>
      {pairRows(items).map(([first, second]) => (
        <View key={tabKey(first)} style={themed($gridRow)}>
          {children(first)}
          {second ? children(second) : <View style={[themed($tile), $gridSpacer]} />}
        </View>
      ))}
    </View>
  )
}

export function SystemTile({
  testID,
  system,
  subtitle,
  selected,
  multiple = false,
  onPress,
}: {
  testID: string
  system: PlaySystemId | undefined
  subtitle?: string
  selected: boolean
  /** why: a tile that toggles reads as a checkbox and shows a check, so several can be on at once. */
  multiple?: boolean
  onPress: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const name = playSystemShortLabel(system)

  return (
    <Pressable
      testID={testID}
      accessibilityRole={multiple ? "checkbox" : "button"}
      accessibilityState={multiple ? { checked: selected } : { selected }}
      aria-checked={multiple ? selected : undefined}
      accessibilityLabel={joinParts([name, subtitle])}
      style={({ pressed }) => [
        themed($tile),
        selected && themed($tileSelected),
        pressed && themed($tilePressed),
      ]}
      onPress={onPress}
    >
      <SystemEmblem system={system} size="sm" />
      <View style={$tileMeta}>
        <Text text={name} size="sm" weight="semiBold" numberOfLines={1} style={themed($tileName)} />
        {subtitle ? (
          <Text
            text={subtitle}
            size="xs"
            tone="dim"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={TILE_TEXT_MIN_SCALE}
            style={themed($tileSubtitle)}
          />
        ) : null}
      </View>
      {multiple && selected ? <Icon icon="check" size={16} color={colors.tint} /> : null}
    </Pressable>
  )
}

const $pickerRoot: ViewStyle = { flexShrink: 1 }

const $trigger: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  minHeight: 58,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.xl,
  borderWidth: 1.5,
  borderColor: colors.border,
  backgroundColor: colors.field,
})
const $triggerPressed: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.surfaceRaised,
  borderColor: colors.tint,
})
const $triggerMeta: ViewStyle = { flex: 1, minWidth: 0 }
const $triggerTitle: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $triggerSubtitle: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $changePill: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  paddingVertical: spacing.xxs,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  backgroundColor: colors.surfaceRaised,
})
const $changePillText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })

const $emblem: ThemedStyle<ViewStyle> = ({ radius }) => ({
  borderRadius: radius.md,
  alignItems: "center",
  justifyContent: "center",
  flexShrink: 0,
})
const $emblemMd: ViewStyle = { width: 36, height: 36 }
const $emblemSm: ViewStyle = { width: 32, height: 32 }

const $headerRow: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
  paddingBottom: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
  marginBottom: spacing.xs,
})
const $headerTitle: TextStyle = { flex: 1 }
const $headerCenterTitle: ThemedStyle<TextStyle> = () => ({
  flex: 1,
  textAlign: "center",
})
const $headerSideStart: ViewStyle = { minWidth: 72, alignItems: "flex-start" }
const $headerSideEnd: ViewStyle = { minWidth: 72, alignItems: "flex-end" }
const $backButton: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs,
  paddingHorizontal: spacing.xs,
  marginStart: -spacing.xs,
  borderRadius: radius.md,
})
const $closeButton: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 44,
  alignItems: "center",
  justifyContent: "center",
  paddingHorizontal: spacing.xs,
  marginEnd: -spacing.xs,
  borderRadius: radius.md,
})
const $actionLinkText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.brandText })
const $closeText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.textDim })
const $pressedSubtle: ThemedStyle<ViewStyle> = () => ({ opacity: 0.7 })

const $gridContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.md,
  paddingTop: spacing.xs,
})
const $formatList: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.xs,
})
const $group: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $groupHeading: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $recentWrap: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  flexWrap: "wrap",
  gap: spacing.xs,
})
const $recentChip: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  minHeight: 44,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.lg,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: colors.field,
  maxWidth: "100%",
})
const $recentChipSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
})
const $recentChipText: ThemedStyle<TextStyle> = () => ({ flexShrink: 1 })
const $recentDot: ViewStyle = { width: 8, height: 8, borderRadius: 4, flexShrink: 0 }

const TILE_TEXT_MIN_SCALE = 0.85
const $grid: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $gridRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})
const $gridSpacer: ViewStyle = { opacity: 0 }
const $tile: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  flexGrow: 1,
  flexShrink: 1,
  width: 0,
  minWidth: 0,
  minHeight: 58,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingVertical: spacing.xs,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.lg,
  borderWidth: 1.5,
  borderColor: colors.border,
  backgroundColor: colors.field,
})
const $tileSelected: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
})
const $tilePressed: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.surfaceRaised,
})
const $tileMeta: ViewStyle = { flex: 1, minWidth: 0 }
const $tileName: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $tileSubtitle: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
