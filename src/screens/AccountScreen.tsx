import type { ReactNode } from "react"
import type { ImageStyle, TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"
import { Image } from "expo-image"

import { Button } from "@/components/Button"
import { Header } from "@/components/Header"
import { ListItem } from "@/components/ListItem"
import { Text } from "@/components/Text"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"

export interface AccountScreenProps {
  name?: string
  username?: string
  email?: string
  avatarUrl?: string
  isSigningOut?: boolean
  error?: string
  accountControls?: ReactNode
  onBack?: () => void
  onChangeUsername?: () => void
  onManageProfile: () => void
  onOpenTerms: () => void
  onOpenPrivacy: () => void
  onOpenGameContentNotices: () => void
  onSignOut: () => void
}

export function AccountScreen({
  name,
  username,
  email,
  avatarUrl,
  isSigningOut,
  error,
  accountControls,
  onBack,
  onChangeUsername,
  onManageProfile,
  onOpenTerms,
  onOpenPrivacy,
  onOpenGameContentNotices,
  onSignOut,
}: AccountScreenProps) {
  const { themed } = useAppTheme()
  const primaryLabel = name || email || translate("account:profile.signedIn")
  const profileLabel = translate("account:profile.profileAndSecurity")
  const profileHint = translate("account:profile.profileHint")
  const usernameLabel = translate("account:profile.username")
  const usernameHint = translate("account:profile.usernameHint")
  const usernameDetail = username ? `@${username}` : translate("account:profile.chooseUsername")

  return (
    <View style={$fill}>
      <Header titleTx="account:profile.title" onBack={onBack} />
      <ScrollView contentContainerStyle={themed($content)}>
        <View style={themed($identity)}>
          <Avatar name={name} email={email} avatarUrl={avatarUrl} />
          <View style={$identityText}>
            <Text text={primaryLabel} preset="subheading" numberOfLines={1} />
            {email && email !== primaryLabel ? (
              <Text text={email} size="xs" tone="dim" numberOfLines={1} />
            ) : null}
          </View>
        </View>

        <View style={themed($section)}>
          <Text tx="account:profile.yourAccount" preset="formLabel" accessibilityRole="header" />
          {onChangeUsername ? (
            <ListItem
              testID="change-username-item"
              accessibilityLabel={joinParts([usernameLabel, usernameDetail])}
              accessibilityHint={usernameHint}
              rightIcon="caretRight"
              topSeparator
              onPress={onChangeUsername}
            >
              <Text tx="account:profile.username" />
              {"\n"}
              <Text text={usernameDetail} size="xxs" tone="dim" />
            </ListItem>
          ) : null}
          <ListItem
            testID="manage-profile-item"
            accessibilityLabel={profileLabel}
            accessibilityHint={profileHint}
            rightIcon="caretRight"
            topSeparator
            bottomSeparator={!accountControls}
            onPress={onManageProfile}
          >
            <Text tx="account:profile.profileAndSecurity" />
            {"\n"}
            <Text tx="account:profile.profileDetails" size="xxs" tone="dim" />
          </ListItem>
          {accountControls}
        </View>

        <View style={themed($section)}>
          <Text tx="account:legal.heading" preset="subheading" accessibilityRole="header" />
          <View>
            <ListItem tx="account:legal.termsOfUse" rightIcon="caretRight" onPress={onOpenTerms} />
            <ListItem
              tx="account:legal.privacyPolicy"
              rightIcon="caretRight"
              topSeparator
              onPress={onOpenPrivacy}
            />
            <ListItem
              tx="account:legal.gameContent"
              rightIcon="caretRight"
              topSeparator
              onPress={onOpenGameContentNotices}
            />
          </View>
          <Text tx="account:profile.independence" size="xxs" tone="dim" />
        </View>

        <View style={themed($signOut)}>
          {error ? (
            <Text accessibilityRole="alert" text={error} size="xs" style={themed($error)} />
          ) : null}
          <Button
            testID="sign-out-button"
            tx={isSigningOut ? "account:profile.signingOut" : "account:profile.signOut"}
            disabled={isSigningOut}
            style={themed($signOutButton)}
            textStyle={themed($signOutText)}
            onPress={onSignOut}
          />
          <Text tx="account:localGamesStay" size="xxs" tone="dim" />
        </View>
      </ScrollView>
    </View>
  )
}

function Avatar({
  name,
  email,
  avatarUrl,
}: Pick<AccountScreenProps, "name" | "email" | "avatarUrl">) {
  const { themed } = useAppTheme()
  if (avatarUrl)
    return (
      <Image
        accessibilityIgnoresInvertColors
        source={{ uri: avatarUrl }}
        style={themed($avatar)}
        contentFit="cover"
      />
    )
  return (
    <View style={[themed($avatar), themed($avatarFallback)]}>
      <Text text={initial(name || email)} preset="subheading" style={themed($avatarInitial)} />
    </View>
  )
}

function initial(label?: string) {
  return label?.trim().charAt(0).toUpperCase() || "?"
}

const AVATAR_SIZE = 64

const $fill: ViewStyle = { flex: 1 }
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 580,
  alignSelf: "center",
  gap: spacing.xl,
  paddingHorizontal: spacing.md,
  paddingTop: spacing.lg,
  paddingBottom: spacing.xl,
})
const $identity: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.md,
  paddingTop: spacing.sm,
  paddingBottom: spacing.xl,
  borderBottomWidth: 1,
  borderColor: colors.separator,
})
const $identityText: ViewStyle = { flex: 1 }
const $avatar: ThemedStyle<ImageStyle> = ({ colors }) => ({
  width: AVATAR_SIZE,
  height: AVATAR_SIZE,
  borderRadius: AVATAR_SIZE / 2,
  backgroundColor: colors.palette.neutral300,
})
const $avatarFallback: ThemedStyle<ViewStyle> = ({ colors }) => ({
  alignItems: "center",
  justifyContent: "center",
  backgroundColor: colors.tintInactive,
})
const $avatarInitial: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.text })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })
const $signOut: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.sm,
  paddingTop: spacing.lg,
})
const $signOutButton: ThemedStyle<ViewStyle> = ({ colors, radius }) => ({
  minHeight: 50,
  borderRadius: radius.xl,
  borderColor: colors.error,
  backgroundColor: colors.transparent,
})
const $signOutText: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
const $error: ThemedStyle<TextStyle> = ({ colors }) => ({ color: colors.error })
