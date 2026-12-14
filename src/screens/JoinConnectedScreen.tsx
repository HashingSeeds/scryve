import { useEffect, useRef, useState, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { ScrollView, View } from "react-native"
import { useUser } from "@clerk/expo"
import { useMutation } from "convex/react"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { useCollapsingTitle } from "@/components/CollapsingTitle"
import { Header } from "@/components/Header"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { usePendingAuthAction } from "@/features/auth/usePendingAuthAction"
import { onlineOnlyNotice } from "@/features/connected/connectedCopy"
import { INVITE_CODE_LENGTH, normalizeManualCode } from "@/features/connected/inviteLinks"
import { connectedProfileName } from "@/features/connected/useConnectedProfile"
import { useConvexOnline } from "@/features/connected/useConvexOnline"
import { MAX_PLAYERS } from "@/features/game/domain"
import { useFinishCurrentGame } from "@/features/game/FinishCurrentGame"
import { LocalGameRepository } from "@/features/game/localPersistence"
import {
  formatName,
  PLAY_SYSTEM_IDS,
  playSystemFormats,
  storedPlaySystem,
} from "@/features/game/playSystems"
import { lanPlayAvailable } from "@/features/lan/lanAvailability"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { $styles } from "@/theme/styles"
import type { ThemedStyle } from "@/theme/types"
import { captureAnalytics } from "@/utils/analytics"
import { convexErrorCode, convexErrorMessage } from "@/utils/convexError"
import { emitTelemetry } from "@/utils/telemetry"

import { InviteScannerScreen } from "./InviteScannerScreen"
import { api } from "../../convex/_generated/api"
import { PLAYER_COLOR_CHOICES } from "../../convex/lib/appearance"
import { CLIENT_VARIANTS } from "../../convex/lib/tableModes"

// why: the server refuses games in a system this build cannot play, rather than letting it render as another one.
const PLAYABLE_SYSTEMS = [...PLAY_SYSTEM_IDS]

const MANUAL_CODE_EXAMPLE = "ABC123"

type InvitePreview = {
  key: string
  system?: string
  format: string
  playerCount: number
}

function previewGameLabel(preview: Pick<InvitePreview, "system" | "format">) {
  const system = storedPlaySystem(preview.system)
  if (!system) return undefined
  if (!playSystemFormats(system).some((candidate) => candidate.id === preview.format))
    return undefined
  return formatName(system, preview.format)
}

function previewSummary(preview: InvitePreview) {
  return joinParts([
    previewGameLabel(preview),
    translate("connected:seatCount", { count: preview.playerCount }),
  ])
}

function signInReasonForPreview(preview: InvitePreview) {
  const gameLabel = previewGameLabel(preview)
  return gameLabel
    ? translate("connected:join.signInReasonGame", { game: gameLabel })
    : translate("connected:join.signInReason")
}

function joinErrorText(cause: unknown) {
  return convexErrorMessage(
    cause,
    cause instanceof Error ? cause.message : translate("connected:join.failed"),
  )
}

export function JoinConnectedScreen({
  inviteToken,
  access,
  onJoined,
  onScan,
  initialCode = "",
  initialSeat,
  onBack,
  embedded = false,
  onCodeChange,
  nearby,
}: {
  embedded?: boolean
  nearby?: ReactNode
  onCodeChange?: (code: string) => void
  inviteToken?: string
  access?: CloudAccess
  onJoined: (publicId: string) => void
  onScan?: () => void
  initialCode?: string
  /** why: a seat panel's QR names its seat, so Join claims it without the picker. */
  initialSeat?: number
  onBack?: () => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  const { titleVisible, onScroll } = useCollapsingTitle()
  const { user } = useUser()
  const isWebSocketConnected = useConvexOnline()
  const syncUser = useMutation(api.users.syncCurrent)
  const claimSeat = useMutation(api.games.claimSeat)
  const claimableSeats = useMutation(api.games.claimableSeats)
  const lookupInvite = useMutation(api.games.lookupInvite)
  const deviceId = useState(() => new LocalGameRepository().getDeviceId())[0]
  const { finishCurrentThen, sheet } = useFinishCurrentGame({ ownerId: access?.ownerId })
  const [code, setCode] = useState(initialCode)
  const [scanning, setScanning] = useState(false)
  const [scannedToken, setScannedToken] = useState<string>()
  const [invitedSeat, setInvitedSeat] = useState(initialSeat)
  const token = scannedToken ?? inviteToken
  const pendingSeatRef = useRef<number | undefined>(undefined)
  const lookupSeqRef = useRef(0)
  const checkingRef = useRef(false)
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [checking, setChecking] = useState(false)
  const [openSeats, setOpenSeats] = useState<number[]>()
  const [preview, setPreview] = useState<InvitePreview>()
  const profileName = connectedProfileName(user?.username)
  const normalizedCode = token ? undefined : (normalizeManualCode(code) ?? undefined)
  const currentInviteKey = token ?? normalizedCode
  const validInput = Boolean(currentInviteKey)
  const activePreview =
    preview && currentInviteKey && preview.key === currentInviteKey ? preview : undefined
  const picking = (openSeats?.length ?? 0) > 1
  const title = translate(token ? "connected:join.invitedTitle" : "connected:join.codeTitle")
  const pendingJoin = usePendingAuthAction({
    ready: Boolean(access?.ready) && validInput,
    stepActive: access?.kind === "username" ? Boolean(access.active) : false,
    onNextStep: access?.kind === "username" ? () => access.request() : undefined,
    onContinue: () => {
      if (!isWebSocketConnected) {
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "offline",
        })
        setError(onlineOnlyNotice("join"))
        return
      }
      void joinNow(pendingSeatRef.current)
    },
  })
  function cancelPreAuthLookup() {
    lookupSeqRef.current += 1
    checkingRef.current = false
    setChecking(false)
  }
  function changeCode(value: string) {
    cancelPreAuthLookup()
    pendingJoin.cancel()
    setCode(value)
    setError(undefined)
    setPreview(undefined)
    setOpenSeats(undefined)
    setInvitedSeat(undefined)
    onCodeChange?.(value)
  }
  function chooseToken(value?: string) {
    cancelPreAuthLookup()
    pendingJoin.cancel()
    setScannedToken(value)
    setError(undefined)
    setPreview(undefined)
    setOpenSeats(undefined)
    setInvitedSeat(undefined)
  }

  function join(seat?: number) {
    if (checkingRef.current) return
    captureAnalytics("connection_attempt", { action: "join", stage: "started" })
    if (access && !access.ready) {
      if (access.signedIn === false) {
        void checkCodeBeforeSignIn(seat)
        return
      }
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "access" })
      pendingSeatRef.current = seat
      pendingJoin.start(() => access.request(translate("connected:join.signInReason")), {
        skipNextStep: access.kind === "username",
      })
      return
    }
    if (!isWebSocketConnected) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "offline" })
      setError(onlineOnlyNotice("join"))
      return
    }
    void joinNow(seat)
  }

  async function checkCodeBeforeSignIn(seat?: number) {
    if (!access || checkingRef.current) return
    const startedAt = Date.now()
    if (!isWebSocketConnected) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "offline" })
      setError(onlineOnlyNotice("join"))
      return
    }
    if (!currentInviteKey) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "input" })
      setError(
        token
          ? translate("connected:join.invalidCode")
          : translate("connected:join.invalidManualCode", { length: INVITE_CODE_LENGTH }),
      )
      return
    }
    if (activePreview) {
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "access" })
      pendingSeatRef.current = seat
      pendingJoin.start(() => access.request(signInReasonForPreview(activePreview)))
      return
    }
    const seq = ++lookupSeqRef.current
    checkingRef.current = true
    try {
      setChecking(true)
      setError(undefined)
      const result = await lookupInvite({
        token,
        manualCode: normalizedCode,
        deviceId,
        systems: PLAYABLE_SYSTEMS,
        variants: [...CLIENT_VARIANTS],
        maxSeats: MAX_PLAYERS,
      })
      if (!mountedRef.current || lookupSeqRef.current !== seq) return
      if (!result.found) {
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "request",
        })
        if ("updateRequired" in result && result.updateRequired) {
          setError(translate("errors:updateRequired"))
          return
        }
        setError(
          translate(
            normalizedCode && lanPlayAvailable()
              ? "connected:join.noGameOnWifi"
              : "connected:join.invalidInvite",
          ),
        )
        return
      }
      const matched: InvitePreview = {
        key: currentInviteKey,
        ...(result.system ? { system: result.system } : {}),
        format: result.format,
        playerCount: result.playerCount,
      }
      setPreview(matched)
      captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "access" })
      pendingSeatRef.current = seat
      pendingJoin.start(() => access.request(signInReasonForPreview(matched)))
    } catch (cause) {
      if (!mountedRef.current || lookupSeqRef.current !== seq) return
      if (convexErrorCode(cause) === "rate_limited") {
        captureAnalytics("connection_attempt", {
          action: "join",
          stage: "failed",
          reason: "access",
        })
        pendingSeatRef.current = seat
        pendingJoin.start(() => access.request(translate("connected:join.signInReason")))
        return
      }
      joinFailed(cause, "request", startedAt)
    } finally {
      if (mountedRef.current && lookupSeqRef.current === seq) {
        checkingRef.current = false
        setChecking(false)
      }
    }
  }

  // why: the invite and seat are settled before the Finish current game question, so a player never ends their local game for a lobby they can't join.
  async function joinNow(seat?: number) {
    const startedAt = Date.now()
    const found = await lookUpSeat(seat, startedAt)
    if (found) finishCurrentThen(() => void claim(found.manualCode, seat, startedAt))
  }

  async function lookUpSeat(seat: number | undefined, startedAt: number) {
    let failureReason: "profile" | "request" = "profile"
    try {
      setBusy(true)
      setError(undefined)
      if (!validInput) {
        captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "input" })
        setError(translate("connected:join.invalidCode"))
        return undefined
      }
      await syncUser({
        displayName: profileName,
        avatarUrl: user?.imageUrl,
        username: user?.username ?? "",
      })
      const manualCode = token ? undefined : (normalizeManualCode(code) ?? undefined)
      if (!token && !manualCode) {
        captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason: "input" })
        setError(translate("connected:join.invalidManualCode", { length: INVITE_CODE_LENGTH }))
        return undefined
      }
      failureReason = "request"
      const lookup = await claimableSeats({
        token,
        manualCode,
        systems: PLAYABLE_SYSTEMS,
        variants: [...CLIENT_VARIANTS],
        maxSeats: MAX_PLAYERS,
        deviceId,
      })
      // why: nearby and online codes share one shape, so a code no online game has may be a nearby game on another Wi-Fi.
      if ("invalid" in lookup)
        throw new Error(
          translate(
            manualCode && lanPlayAvailable()
              ? "connected:join.noGameOnWifi"
              : "connected:join.invalidInvite",
          ),
        )
      const seats = lookup.seats
      if (seats.length > 1 && seat === undefined) {
        setOpenSeats(seats)
        return undefined
      }
      if (seat !== undefined && !seats.includes(seat)) {
        setOpenSeats(seats.length > 1 ? seats : undefined)
        setInvitedSeat(undefined)
        setError(translate("connected:join.seatTaken"))
        return undefined
      }
      return { manualCode }
    } catch (cause) {
      joinFailed(cause, failureReason, startedAt)
      return undefined
    } finally {
      setBusy(false)
    }
  }

  async function claim(
    manualCode: string | undefined,
    seat: number | undefined,
    startedAt: number,
  ) {
    let requestSucceeded = false
    try {
      setBusy(true)
      setError(undefined)
      const result = await claimSeat({
        token,
        manualCode,
        ...(seat === undefined ? {} : { seat }),
        displayName: profileName,
        color: PLAYER_COLOR_CHOICES[0],
        deviceId,
        systems: PLAYABLE_SYSTEMS,
        variants: [...CLIENT_VARIANTS],
        editsAnySeat: true,
        maxSeats: MAX_PLAYERS,
      })
      if (!result) throw new Error(translate("connected:join.invalidInvite"))
      requestSucceeded = true
      emitTelemetry("join.completed", { durationMs: Date.now() - startedAt, outcome: "success" })
      captureAnalytics("connection_attempt", { action: "join", stage: "succeeded" })
      onJoined(result.publicId)
    } catch (cause) {
      if (requestSucceeded) setError(joinErrorText(cause))
      else joinFailed(cause, "request", startedAt)
    } finally {
      setBusy(false)
    }
  }

  function joinFailed(cause: unknown, reason: "profile" | "request", startedAt: number) {
    captureAnalytics("connection_attempt", { action: "join", stage: "failed", reason })
    emitTelemetry("join.failed", { durationMs: Date.now() - startedAt, outcome: "rejected" })
    setError(joinErrorText(cause))
  }

  const joinOfflineNotice = onlineOnlyNotice("join")

  if (scanning)
    return (
      <InviteScannerScreen
        embedded={embedded}
        onCancel={() => setScanning(false)}
        onInvite={(invite) => {
          setError(undefined)
          if (invite.kind === "token") {
            chooseToken(invite.token)
            setInvitedSeat(invite.seat)
          } else if (invite.kind === "code") {
            chooseToken(undefined)
            changeCode(invite.code)
            setInvitedSeat(invite.seat)
          } else {
            setError(translate("connected:scanner.untrusted"))
          }
          setScanning(false)
        }}
      />
    )

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={embedded ? colors.surface : undefined}
      contentContainerStyle={themed($screen)}
    >
      {!embedded ? <Header title={titleVisible ? title : ""} onBack={onBack} /> : null}
      <ScrollView
        style={$styles.flex1}
        contentContainerStyle={[themed($content), embedded && themed($embeddedContent)]}
        onScroll={onScroll}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
      >
        {token ? null : nearby}
        <View style={themed($hero)}>
          <Text
            preset={embedded ? "subheading" : "heading"}
            accessibilityRole="header"
            text={title}
          />
          <Text
            size="sm"
            tone="dim"
            tx={token ? "connected:join.invitedBody" : "connected:join.codeBody"}
            txOptions={{ length: INVITE_CODE_LENGTH }}
          />
        </View>
        {!token ? (
          <View style={themed($section)}>
            <TextField
              testID="manual-code-input"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={7}
              labelTx="connected:invite.code"
              placeholder={MANUAL_CODE_EXAMPLE}
              value={code}
              onChangeText={changeCode}
              style={themed($codeInput)}
            />
            {access && !access.loading && access.signedIn === false ? (
              <Text
                testID="join-signed-out-hint"
                size="xs"
                tone="dim"
                tx="connected:join.signedOutHint"
              />
            ) : null}
            {onScan || embedded ? (
              <Button
                testID="scan-invite-button"
                tx="connected:join.scan"
                style={themed($secondaryAction)}
                onPress={() => {
                  cancelPreAuthLookup()
                  pendingJoin.cancel()
                  if (onScan) onScan()
                  else setScanning(true)
                }}
              />
            ) : null}
          </View>
        ) : null}
        {scannedToken ? (
          <Button tx="connected:join.differentInvitation" onPress={() => chooseToken(undefined)} />
        ) : null}
        {user?.username ? (
          <View style={themed($section)}>
            <Text
              testID="join-username"
              weight="medium"
              tx="connected:join.joiningAs"
              txOptions={{ username: user.username }}
            />
          </View>
        ) : null}
        {picking ? (
          <View style={themed($section)}>
            <Text weight="medium" tx="connected:join.pickSeat" />
            <Text size="xs" tone="dim" tx="connected:join.pickSeatBody" />
            {openSeats?.map((seat) => (
              <Button
                key={seat}
                testID={`claim-seat-${seat}-button`}
                tx="connected:seatNumber"
                txOptions={{ seat }}
                disabled={busy}
                onPress={() => join(seat)}
              />
            ))}
          </View>
        ) : null}
        {activePreview && access?.signedIn === false ? (
          <View testID="join-game-preview" style={themed($previewCard)}>
            <Text size="xs" weight="medium" tx="connected:join.previewFound" />
            <Text size="sm" tone="dim" text={previewSummary(activePreview)} />
          </View>
        ) : null}
        {access?.message ? <Text size="xs" text={access.message} /> : null}
        {error ? <AlertNote testID="join-error" text={error} /> : null}
        {!isWebSocketConnected && error !== joinOfflineNotice ? (
          <AlertNote text={joinOfflineNotice} />
        ) : null}
      </ScrollView>
      <BottomActionBar style={embedded ? themed($embeddedFooter) : undefined}>
        <View style={embedded ? themed($embeddedActions) : undefined}>
          <Button
            testID="claim-seat-button"
            disabled={
              busy ||
              checking ||
              picking ||
              Boolean(access?.loading) ||
              (!access && !isWebSocketConnected) ||
              !validInput
            }
            text={
              checking
                ? translate("connected:join.checkingCode")
                : busy
                  ? translate("connected:join.joining")
                  : access && !access.ready && !access.loading
                    ? (access.actionLabel ?? translate("connected:join.join"))
                    : translate("connected:join.join")
            }
            preset="primary"
            style={embedded ? undefined : themed($primaryAction)}
            onPress={() => join(invitedSeat)}
          />
          {embedded ? <View style={$footerSpace} /> : null}
        </View>
      </BottomActionBar>
      {sheet}
    </Screen>
  )
}

const $screen: ThemedStyle<ViewStyle> = () => ({ flex: 1 })
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexGrow: 1,
  gap: spacing.lg,
  paddingVertical: spacing.lg,
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.xl,
})
const $hero: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $section: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $previewCard: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  gap: spacing.xxs,
  padding: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.separator,
  backgroundColor: colors.surface,
})
const $codeInput: ThemedStyle<TextStyle> = () => ({ letterSpacing: 4 })
const $primaryAction: ThemedStyle<ViewStyle> = () => ({ minHeight: 52 })
const $secondaryAction: ThemedStyle<ViewStyle> = () => ({ minHeight: 48 })

const $embeddedContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingTop: 0,
  gap: spacing.md,
})
const $embeddedFooter: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  backgroundColor: colors.surface,
  paddingHorizontal: spacing.md,
  paddingTop: spacing.sm,
})
const $footerSpace: ViewStyle = { height: 44 }

const $embeddedActions: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720 - spacing.md * 2,
  alignSelf: "center",
  gap: spacing.xs,
})
