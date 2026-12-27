import { createContext, ReactElement, ReactNode, useContext, useState } from "react"
import {
  LayoutChangeEvent,
  Platform,
  StyleProp,
  TextStyle,
  TouchableOpacity,
  TouchableOpacityProps,
  useWindowDimensions,
  View,
  ViewStyle,
} from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { endEdge, startEdge } from "@/theme/direction"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { type BackRoute, fitBackLabel, useBackLabel } from "@/utils/useBackLabel"
import { ExtendedEdge, useSafeAreaInsetsStyle } from "@/utils/useSafeAreaInsetsStyle"

import { ActionMenu } from "./ActionMenu"
import type { DeckAction } from "./DeckActionsSheet"
import { Icon, IconTypes, PressableIcon } from "./Icon"
import { Text, TextProps } from "./Text"

export interface HeaderTitleMenu {
  actions: readonly DeckAction[]
  accessibilityLabel?: string
  testID?: string
  menuTestID?: string
}

export interface HeaderProps {
  /**
   * The layout of the title relative to the action components.
   * - `center` will force the title to always be centered relative to the header. If the title or the action buttons are too long, the title will be cut off.
   * - `flex` will attempt to center the title relative to the action buttons. If the action buttons are different widths, the title will be off-center relative to the header.
   */
  titleMode?: "center" | "flex"
  titleStyle?: StyleProp<TextStyle>
  titleContainerStyle?: StyleProp<ViewStyle>
  /**
   * Optional inner header wrapper style override.
   */
  style?: StyleProp<ViewStyle>
  containerStyle?: StyleProp<ViewStyle>
  backgroundColor?: string
  title?: TextProps["text"]
  titleTx?: TextProps["tx"]
  titleTxOptions?: TextProps["txOptions"]
  titleAccessory?: ReactNode
  titleTestID?: string
  titleAccessibilityLabel?: string
  onTitlePress?: () => void
  titleMenu?: HeaderTitleMenu
  leftIcon?: IconTypes
  leftIconColor?: string
  /**
   * Left action text to display if not using `leftTx`.
   * Can be used with `onLeftPress`. Overrides `leftIcon`.
   */
  leftText?: string
  /**
   * Left action text text which is looked up via i18n.
   * Can be used with `onLeftPress`. Overrides `leftIcon`.
   */
  leftTx?: TextProps["tx"]
  /**
   * Left action custom ReactElement if the built in action props don't suffice.
   * Overrides `leftIcon`, `leftTx` and `leftText`.
   */
  LeftActionComponent?: ReactElement
  leftTxOptions?: TextProps["txOptions"]
  onLeftPress?: TouchableOpacityProps["onPress"]
  onBack?: () => void
  rightIcon?: IconTypes
  rightIconColor?: string
  /**
   * Right action text to display if not using `rightTx`.
   * Can be used with `onRightPress`. Overrides `rightIcon`.
   */
  rightText?: string
  /**
   * Right action text text which is looked up via i18n.
   * Can be used with `onRightPress`. Overrides `rightIcon`.
   */
  rightTx?: TextProps["tx"]
  /**
   * Right action custom ReactElement if the built in action props don't suffice.
   * Overrides `rightIcon`, `rightTx` and `rightText`.
   */
  RightActionComponent?: ReactElement
  rightTxOptions?: TextProps["txOptions"]
  onRightPress?: TouchableOpacityProps["onPress"]
  safeAreaEdges?: ExtendedEdge[]
}

interface HeaderActionProps {
  onLayout: (event: LayoutChangeEvent) => void
  backgroundColor?: string
  icon?: IconTypes
  iconColor?: string
  text?: string
  tx?: TextProps["tx"]
  txOptions?: TextProps["txOptions"]
  onPress?: TouchableOpacityProps["onPress"]
  ActionComponent?: ReactElement
}

/** why: a Screen that already stepped its content in from a side rail says how far, so a Header drawn inside that content doesn't step in twice. */
export const SideGutterContext = createContext({ left: 0, right: 0 })

export function Header(props: HeaderProps) {
  const {
    theme: { colors, spacing },
    themed,
  } = useAppTheme()
  const [actionWidths, setActionWidths] = useState({ left: 0, right: 0 })
  const [titleFit, setTitleFit] = useState({ row: 0, title: 0 })
  const {
    backgroundColor = colors.background,
    LeftActionComponent,
    leftIcon,
    leftIconColor,
    leftText,
    leftTx,
    leftTxOptions,
    onLeftPress,
    onBack,
    onRightPress,
    RightActionComponent,
    rightIcon,
    rightIconColor,
    rightText,
    rightTx,
    rightTxOptions,
    safeAreaEdges = ["top"],
    title,
    titleMode = "center",
    titleTx,
    titleTxOptions,
    titleAccessory,
    titleTestID,
    titleAccessibilityLabel,
    onTitlePress,
    titleMenu,
    titleContainerStyle: $titleContainerStyleOverride,
    style: $styleOverride,
    titleStyle: $titleStyleOverride,
    containerStyle: $containerStyleOverride,
  } = props

  const $containerInsets = useSafeAreaInsetsStyle(safeAreaEdges)
  // why: the iPhone Duo floats its status bar in a top corner and reports it only as a side inset, so the actions step in while the title stays centered on the screen. A Screen whose content already stepped in leaves only the rest.
  const sideInsets = useSafeAreaInsets()
  const sideGutter = useContext(SideGutterContext)
  const $actionInsets: ViewStyle = {
    paddingStart: Math.max(sideInsets[startEdge] - sideGutter[startEdge], 0),
    paddingEnd: Math.max(sideInsets[endEdge] - sideGutter[endEdge], 0),
  }
  const { fontScale } = useWindowDimensions()
  const shrinksTitle = fontScale <= CENTERED_TITLE_MAX_FONT_SCALE
  const centered = titleMode === "center" && shrinksTitle

  const titleContent = titleTx ? translate(titleTx, titleTxOptions) : title
  const centeredInset = Math.max(spacing.xxl, actionWidths.left, actionWidths.right)
  // why: web can't shrink a title to fit, so a title that fills its centered space gives up centering and takes the room beside the shorter action. Once moved, the same title stays off center, since its width never drops below the centered space.
  const measuresTitle = centered && Platform.OS === "web"
  const offCenter =
    measuresTitle && titleFit.row > 0 && titleFit.title >= titleFit.row - 2 * centeredInset - 1
  const measureAction = (side: "left" | "right") => (event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width)
    setActionWidths((widths) => (widths[side] === width ? widths : { ...widths, [side]: width }))
  }
  const measureTitle = (part: "row" | "title") => (event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width)
    setTitleFit((fit) => (fit[part] === width ? fit : { ...fit, [part]: width }))
  }
  const titleText = (
    <Text
      weight="medium"
      size="md"
      text={titleContent}
      onLayout={measuresTitle ? measureTitle("title") : undefined}
      numberOfLines={1}
      adjustsFontSizeToFit={shrinksTitle}
      minimumFontScale={TITLE_MIN_FONT_SCALE}
      maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
      style={[$title, $titleStyleOverride]}
    />
  )

  return (
    <View style={[$container, $containerInsets, { backgroundColor }, $containerStyleOverride]}>
      <View style={[$styles.row, $wrapper, $actionInsets, $styleOverride]}>
        <HeaderAction
          onLayout={measureAction("left")}
          tx={leftTx}
          text={leftText}
          icon={leftIcon}
          iconColor={leftIconColor}
          onPress={onLeftPress}
          txOptions={leftTxOptions}
          backgroundColor={backgroundColor}
          ActionComponent={LeftActionComponent ?? (onBack && <HeaderBack onPress={onBack} />)}
        />

        {!!titleContent && (
          <View
            testID={onTitlePress || titleMenu ? undefined : titleTestID}
            onLayout={measuresTitle ? measureTitle("row") : undefined}
            style={[
              titleAccessory || onTitlePress || titleMenu
                ? $titleWrapperAccessoryPointerEvents
                : $titleWrapperPointerEvents,
              !!titleAccessory && themed($titleWrapperRow),
              centered
                ? [
                    $titleWrapperCenter,
                    offCenter
                      ? { paddingStart: actionWidths.left, paddingEnd: actionWidths.right }
                      : { paddingHorizontal: centeredInset },
                  ]
                : $titleWrapperFlex,
              $titleContainerStyleOverride,
            ]}
          >
            {titleMenu ? (
              <ActionMenu
                actions={titleMenu.actions}
                align="center"
                accessibilityLabel={
                  titleMenu.accessibilityLabel ??
                  titleAccessibilityLabel ??
                  (typeof titleContent === "string" ? titleContent : "")
                }
                testID={titleMenu.testID ?? titleTestID}
                menuTestID={titleMenu.menuTestID}
                style={themed($titleButton)}
              >
                {titleText}
                {titleAccessory}
              </ActionMenu>
            ) : onTitlePress ? (
              <TouchableOpacity
                testID={titleTestID}
                accessibilityRole="button"
                accessibilityLabel={titleAccessibilityLabel}
                style={themed($titleButton)}
                onPress={onTitlePress}
              >
                {titleText}
                {titleAccessory}
              </TouchableOpacity>
            ) : (
              <>
                {titleText}
                {titleAccessory}
              </>
            )}
          </View>
        )}

        <HeaderAction
          onLayout={measureAction("right")}
          tx={rightTx}
          text={rightText}
          icon={rightIcon}
          iconColor={rightIconColor}
          onPress={onRightPress}
          txOptions={rightTxOptions}
          backgroundColor={backgroundColor}
          ActionComponent={RightActionComponent}
        />
      </View>
    </View>
  )
}

/** why: Header's own `leftIcon`/`rightIcon` carry no accessibility label, and every icon-only header action needs one; pass this as `LeftActionComponent`/`RightActionComponent`. */
export function HeaderIcon({
  icon,
  label,
  onPress,
  disabled,
  testID,
}: {
  icon: IconTypes
  label: string
  onPress?: () => void
  disabled?: boolean
  testID?: string
}) {
  const { themed, theme } = useAppTheme()
  return (
    <PressableIcon
      testID={testID}
      icon={icon}
      size={24}
      color={theme.colors.tint}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={onPress}
      containerStyle={[themed($actionIconContainer), disabled && $disabledIcon]}
    />
  )
}

export function HeaderMenuIcon({
  icon,
  label,
  actions,
  header,
  headerTestID,
  disabled,
  testID,
  menuTestID,
  badge,
}: {
  icon: IconTypes
  label: string
  actions: readonly DeckAction[]
  header?: string
  headerTestID?: string
  disabled?: boolean
  testID?: string
  menuTestID?: string
  badge?: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  return (
    <ActionMenu
      actions={actions}
      header={header}
      headerTestID={headerTestID}
      accessibilityLabel={label}
      disabled={disabled}
      testID={testID}
      menuTestID={menuTestID}
      style={[themed($menuIconContainer), disabled && $disabledIcon]}
    >
      <Icon icon={icon} size={24} color={theme.colors.tint} />
      {badge}
    </ActionMenu>
  )
}

export interface HeaderBackProps {
  onPress?: () => void
  label?: string
  /** why: match the caller's `goBack` fallback, or a deep link names a screen back won't reach. */
  fallback?: BackRoute
  /** why: Android headers normally show an icon-only arrow; opt in when an in-screen back step sits beside a second exit. */
  showLabelOnAndroid?: boolean
  testID?: string
}

export function HeaderBack({
  onPress,
  label,
  fallback,
  showLabelOnAndroid = false,
  testID,
}: HeaderBackProps) {
  const { themed, theme } = useAppTheme()
  const destination = useBackLabel(fallback)
  const disabled = !onPress
  if (Platform.OS === "android" && !showLabelOnAndroid) {
    return (
      <PressableIcon
        testID={testID}
        icon="arrowBack"
        size={24}
        color={theme.colors.tint}
        accessibilityRole="button"
        accessibilityLabel={translate("common:back")}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        containerStyle={[themed($materialBack), disabled && $disabledIcon]}
      />
    )
  }
  const text = label === undefined ? destination : fitBackLabel(label)
  return (
    <TouchableOpacity
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ disabled }}
      activeOpacity={0.8}
      disabled={disabled}
      onPress={onPress}
      style={[themed($backAction), disabled && $disabledIcon]}
    >
      <Icon
        icon={Platform.OS === "android" ? "arrowBack" : "back"}
        size={24}
        color={theme.colors.tint}
      />
      <Text
        weight="medium"
        size="md"
        text={text}
        numberOfLines={1}
        maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
        style={themed($actionText)}
      />
    </TouchableOpacity>
  )
}

function HeaderAction({ onLayout, ...props }: HeaderActionProps) {
  return (
    <View onLayout={onLayout} style={$actionSlot}>
      <HeaderActionContent {...props} />
    </View>
  )
}

function HeaderActionContent(props: Omit<HeaderActionProps, "onLayout">) {
  const { backgroundColor, icon, text, tx, txOptions, onPress, ActionComponent, iconColor } = props
  const { themed } = useAppTheme()

  const content = tx ? translate(tx, txOptions) : text

  if (ActionComponent) return ActionComponent

  if (content) {
    return (
      <TouchableOpacity
        style={themed([$actionTextContainer, { backgroundColor }])}
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole="button"
        accessibilityLabel={content}
        accessibilityState={{ disabled: !onPress }}
        activeOpacity={0.8}
      >
        <Text
          weight="medium"
          size="md"
          text={content}
          numberOfLines={1}
          maxFontSizeMultiplier={HEADER_MAX_FONT_SCALE}
          style={themed($actionText)}
        />
      </TouchableOpacity>
    )
  }

  if (icon) {
    return (
      <PressableIcon
        size={24}
        icon={icon}
        color={iconColor}
        onPress={onPress}
        containerStyle={themed([$actionIconContainer, { backgroundColor }])}
      />
    )
  }

  return <View style={[$actionFillerContainer, { backgroundColor }]} />
}

const $disabledIcon: ViewStyle = { opacity: 0.4 }

const HEADER_MAX_FONT_SCALE = 1.5
const CENTERED_TITLE_MAX_FONT_SCALE = 1.3
const TITLE_MIN_FONT_SCALE = 0.75

export const HEADER_HEIGHT = 56

const $wrapper: ViewStyle = {
  height: HEADER_HEIGHT,
  alignItems: "center",
  justifyContent: "space-between",
}

const $actionSlot: ViewStyle = {
  height: "100%",
  justifyContent: "center",
  zIndex: 2,
}

const $container: ViewStyle = {
  width: "100%",
}

const $title: TextStyle = {
  textAlign: "center",
}

const $actionTextContainer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 0,
  alignItems: "center",
  justifyContent: "center",
  height: "100%",
  paddingHorizontal: spacing.md,
  zIndex: 2,
})

const $actionText: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.tint,
})

const $backAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  height: "100%",
  paddingStart: spacing.sm,
  paddingEnd: spacing.md,
  gap: spacing.xxxs,
  zIndex: 2,
})

const $materialBack: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: 48,
  height: 48,
  marginStart: spacing.xxs,
  alignItems: "center",
  justifyContent: "center",
  zIndex: 2,
})

const $actionIconContainer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 0,
  alignItems: "center",
  justifyContent: "center",
  height: "100%",
  paddingHorizontal: spacing.md,
  zIndex: 2,
})

const $menuIconContainer: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  alignItems: "center",
  justifyContent: "center",
  height: 56,
  minWidth: 44,
  paddingHorizontal: spacing.md,
})

const $actionFillerContainer: ViewStyle = {
  width: 16,
}

const $titleWrapperPointerEvents: ViewStyle = {
  pointerEvents: "none",
}

const $titleWrapperAccessoryPointerEvents: ViewStyle = {
  pointerEvents: "box-none",
}

const $titleWrapperRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  gap: spacing.xs,
})

const $titleButton: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexShrink: 1,
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
  gap: spacing.xxs,
  minWidth: 44,
  minHeight: 44,
})

const $titleWrapperCenter: ViewStyle = {
  alignItems: "center",
  justifyContent: "center",
  height: "100%",
  position: "absolute",
  start: 0,
  end: 0,
  zIndex: 1,
}

const $titleWrapperFlex: ViewStyle = {
  justifyContent: "center",
  flexGrow: 1,
  flexShrink: 1,
}
