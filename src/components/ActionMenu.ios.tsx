import { Fragment } from "react"
import { View, type ViewStyle } from "react-native"
import {
  Button,
  Group,
  Host,
  Image as SwiftImage,
  Menu,
  RNHostView,
  Section,
  Text as SwiftText,
} from "@expo/ui/swift-ui"
import {
  accessibilityAddTraits,
  accessibilityHint as accessibilityHintModifier,
  accessibilityIdentifier,
  accessibilityLabel as accessibilityLabelModifier,
  buttonStyle,
  contentShape,
  disabled as disabledModifier,
  menuIndicator,
  menuStyle,
  shapes,
} from "@expo/ui/swift-ui/modifiers"

import { isRTL } from "@/i18n"
import { useAppTheme } from "@/theme/context"

import { type ActionMenuProps, groupMenuActions } from "./actionMenuTypes"
import type { DeckAction } from "./DeckActionsSheet"

export type { ActionMenuAlign, ActionMenuProps, ActionSection, MenuAnchor } from "./actionMenuTypes"
export { anchoredMenuPlacement, groupMenuActions } from "./actionMenuTypes"

function renderMenuAction(action: DeckAction) {
  const note = action.blocked ?? action.detail
  const isDisabled = Boolean(action.blocked)
  const role = action.destructive && !isDisabled ? "destructive" : undefined
  const modifiers = [
    accessibilityIdentifier(`deck-action-${action.id}`),
    ...(isDisabled ? [disabledModifier(true)] : []),
    ...(note ? [accessibilityHintModifier(note)] : []),
    ...(action.selected ? [accessibilityAddTraits(["isSelected"])] : []),
  ]

  if (note) {
    const content = [
      <SwiftText key="label">{action.label}</SwiftText>,
      <SwiftText key="note">{note}</SwiftText>,
      ...(action.selected ? [<SwiftImage key="check" systemName="checkmark" />] : []),
    ]
    return (
      <Button
        key={action.id}
        testID={`deck-action-${action.id}`}
        role={role}
        onPress={action.onPress}
        modifiers={modifiers}
      >
        {content}
      </Button>
    )
  }

  return (
    <Button
      key={action.id}
      testID={`deck-action-${action.id}`}
      label={action.label}
      systemImage={action.selected ? "checkmark" : undefined}
      role={role}
      onPress={action.onPress}
      modifiers={modifiers}
    />
  )
}

export function ActionMenu({
  actions,
  header,
  headerTestID,
  children,
  accessibilityLabel,
  accessibilityHint,
  disabled = false,
  testID,
  menuTestID,
  style,
}: ActionMenuProps) {
  const { theme } = useAppTheme()
  const isDisabled = disabled || actions.length === 0
  const groups = groupMenuActions(actions)
  const useHeaderOnFirstGroup = Boolean(header) && groups.length > 0 && !groups[0].title

  return (
    <Host
      matchContents
      colorScheme={theme.isDark ? "dark" : "light"}
      layoutDirection={isRTL ? "rightToLeft" : "leftToRight"}
      style={$host}
    >
      <Menu
        testID={testID}
        label={
          <RNHostView matchContents>
            <View pointerEvents="none" collapsable={false} style={style}>
              {children}
            </View>
          </RNHostView>
        }
        modifiers={[
          menuStyle("button"),
          buttonStyle("plain"),
          menuIndicator("hidden"),
          contentShape(shapes.rectangle()),
          accessibilityLabelModifier(accessibilityLabel),
          ...(accessibilityHint ? [accessibilityHintModifier(accessibilityHint)] : []),
          ...(testID ? [accessibilityIdentifier(testID)] : []),
          ...(isDisabled ? [disabledModifier(true)] : []),
        ]}
      >
        <Group testID={menuTestID}>
          {header && !useHeaderOnFirstGroup ? (
            <Section
              title={header}
              testID={headerTestID}
              modifiers={headerTestID ? [accessibilityIdentifier(headerTestID)] : undefined}
            >
              <Fragment />
            </Section>
          ) : null}
          {groups.map((group, index) => {
            const sectionTitle = index === 0 && useHeaderOnFirstGroup ? header : group.title
            const sectionTestID = index === 0 && useHeaderOnFirstGroup ? headerTestID : undefined
            const needsSection = Boolean(sectionTitle) || groups.length > 1
            if (needsSection) {
              return (
                <Section
                  key={`${sectionTitle ?? "group"}-${index}`}
                  title={sectionTitle}
                  testID={sectionTestID}
                  modifiers={sectionTestID ? [accessibilityIdentifier(sectionTestID)] : undefined}
                >
                  {group.actions.map(renderMenuAction)}
                </Section>
              )
            }
            return <Fragment key={`group-${index}`}>{group.actions.map(renderMenuAction)}</Fragment>
          })}
        </Group>
      </Menu>
    </Host>
  )
}

const $host: ViewStyle = { maxWidth: "100%" }
