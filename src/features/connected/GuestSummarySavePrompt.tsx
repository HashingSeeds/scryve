import { useCallback, useEffect, useRef, useState } from "react"
import type { ViewStyle } from "react-native"
import { View } from "react-native"
import { useUser } from "@clerk/expo"
import { useConvexAuth, useMutation } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { Button } from "@/components/Button"
import { Text } from "@/components/Text"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { removeGuestSession } from "@/features/connected/guestSession"
import { connectedProfileName } from "@/features/connected/useConnectedProfile"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"

import { api } from "../../../convex/_generated/api"

export function GuestSummarySavePrompt({
  publicId,
  guestToken,
}: {
  publicId: string
  guestToken: string
}) {
  const { themed } = useAppTheme()
  const auth = useAuthAccess()
  const { isLoaded: isUserLoaded, user } = useUser()
  const { isAuthenticated } = useConvexAuth()
  const syncUser = useMutation(api.users.syncCurrent)
  const claimGuestSeat = useMutation(api.games.claimGuestSeat)
  const [status, setStatus] = useState<"prompt" | "saving" | "saved">("prompt")
  const [error, setError] = useState<string>()
  const attemptedRef = useRef(false)

  const claimNow = useCallback(() => {
    setStatus("saving")
    setError(undefined)
    void (async () => {
      await syncUser({
        displayName: connectedProfileName(user?.username),
        avatarUrl: user?.imageUrl,
        username: user?.username ?? "",
      })
      await claimGuestSeat({ publicId, guestToken })
      removeGuestSession(publicId)
      setStatus("saved")
    })().catch((cause) => {
      setStatus("prompt")
      setError(
        convexErrorMessage(
          cause,
          cause instanceof Error ? cause.message : translate("connected:join.failed"),
        ),
      )
    })
  }, [claimGuestSeat, guestToken, publicId, syncUser, user?.imageUrl, user?.username])

  useEffect(() => {
    if (!isAuthenticated || !isUserLoaded || attemptedRef.current) return
    attemptedRef.current = true
    claimNow()
  }, [claimNow, isAuthenticated, isUserLoaded])

  if (status === "saved") {
    return (
      <View testID="guest-summary-saved" style={themed($guestPrompt)}>
        <Text size="xs" weight="medium" tx="connected:guest.summarySaved" />
      </View>
    )
  }

  return (
    <View testID="guest-summary-prompt" style={themed($guestPrompt)}>
      <Text size="sm" weight="medium" tx="connected:guest.summaryTitle" />
      <Text size="xs" tone="dim" tx="connected:guest.summaryBody" />
      {error ? <AlertNote testID="guest-summary-error" text={error} /> : null}
      {!auth.isSignedIn ? (
        <Button
          testID="guest-summary-sign-in"
          tx="connected:guest.summarySignIn"
          preset="primary"
          disabled={status === "saving"}
          onPress={() => auth.openAuth()}
        />
      ) : error ? (
        <Button
          testID="guest-summary-retry"
          tx="common:tryAgain"
          preset="primary"
          disabled={status === "saving"}
          onPress={claimNow}
        />
      ) : null}
    </View>
  )
}

const $guestPrompt: ThemedStyle<ViewStyle> = ({ colors, radius, spacing }) => ({
  gap: spacing.xs,
  padding: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
  marginBottom: spacing.sm,
})
