import { Fragment, useState } from "react"
import { Pressable, type ViewStyle } from "react-native"
import {
  Column,
  DropdownMenu,
  DropdownMenuItem,
  HorizontalDivider,
  Host,
  RNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose"
import { padding, testID as testIDModifier } from "@expo/ui/jetpack-compose/modifiers"

import { isRTL } from "@/i18n"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"

import { type ActionMenuProps, groupMenuActions } from "./actionMenuTypes"

export type { ActionMenuAlign, ActionMenuProps, ActionSection, MenuAnchor } from "./actionMenuTypes"
export { anchoredMenuPlacement, groupMenuActions } from "./actionMenuTypes"

const CHECK_MARK = "✓"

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
  const [open, setOpen] = useState(false)
  const isDisabled = disabled || actions.length === 0
  const groups = groupMenuActions(actions)

  return (
    <Host
      matchContents
      colorScheme={theme.isDark ? "dark" : "light"}
      layoutDirection={isRTL ? "rightToLeft" : "leftToRight"}
      style={$host}
    >
      <DropdownMenu
        expanded={open}
        onDismissRequest={() => setOpen(false)}
        color={theme.colors.surface}
        cornerRadius={radius.lg}
        modifiers={menuTestID ? [testIDModifier(menuTestID)] : undefined}
      >
        <DropdownMenu.Trigger>
          <RNHostView matchContents>
            <Pressable
              testID={testID}
              accessibilityRole="button"
              accessibilityLabel={accessibilityLabel}
              accessibilityHint={accessibilityHint}
              accessibilityState={{ disabled: isDisabled, expanded: open }}
              disabled={isDisabled}
              style={style}
              onPress={() => setOpen(true)}
            >
              {children}
            </Pressable>
          </RNHostView>
        </DropdownMenu.Trigger>
        <DropdownMenu.Items>
          {header ? (
            <>
              <ComposeText
                color={theme.colors.textDim}
                style={$headerText}
                modifiers={[
                  padding(12, 8, 12, 6),
                  ...(headerTestID ? [testIDModifier(headerTestID)] : []),
                ]}
              >
                {header}
              </ComposeText>
              <HorizontalDivider color={theme.colors.separator} />
            </>
          ) : null}
          {groups.map((group, groupIndex) => (
            <Fragment key={`${group.title ?? "group"}-${groupIndex}`}>
              {groupIndex > 0 ? <HorizontalDivider color={theme.colors.separator} /> : null}
              {group.title ? (
                <ComposeText
                  color={theme.colors.textDim}
                  style={$sectionText}
                  modifiers={[padding(12, 8, 12, 4)]}
                >
                  {group.title}
                </ComposeText>
              ) : null}
              {group.actions.map(
                ({ id, label, onPress, destructive, detail, blocked, selected }) => {
                  const note = blocked ?? detail
                  const enabled = !blocked
                  const textColor =
                    destructive && enabled
                      ? theme.colors.error
                      : selected
                        ? theme.colors.tint
                        : theme.colors.text
                  return (
                    <DropdownMenuItem
                      key={id}
                      enabled={enabled}
                      elementColors={{
                        textColor,
                        disabledTextColor: theme.colors.textDim,
                        trailingIconColor: theme.colors.tint,
                      }}
                      modifiers={[testIDModifier(`deck-action-${id}`)]}
                      onClick={() => {
                        setOpen(false)
                        onPress()
                      }}
                    >
                      <DropdownMenuItem.Text>
                        {note ? (
                          <Column>
                            <ComposeText color={enabled ? textColor : theme.colors.textDim}>
                              {label}
                            </ComposeText>
                            <ComposeText color={theme.colors.textDim} style={$noteText}>
                              {note}
                            </ComposeText>
                          </Column>
                        ) : (
                          <ComposeText color={enabled ? textColor : theme.colors.textDim}>
                            {label}
                          </ComposeText>
                        )}
                      </DropdownMenuItem.Text>
                      {selected ? (
                        <DropdownMenuItem.TrailingIcon>
                          <ComposeText color={theme.colors.tint}>{CHECK_MARK}</ComposeText>
                        </DropdownMenuItem.TrailingIcon>
                      ) : null}
                    </DropdownMenuItem>
                  )
                },
              )}
            </Fragment>
          ))}
        </DropdownMenu.Items>
      </DropdownMenu>
    </Host>
  )
}

const $host: ViewStyle = { maxWidth: "100%" }
const $headerText = { typography: "labelMedium" } as const
const $sectionText = { typography: "labelSmall" } as const
const $noteText = { typography: "bodySmall" } as const
