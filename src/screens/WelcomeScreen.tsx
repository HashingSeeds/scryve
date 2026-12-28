import { useState } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Pressable, View } from "react-native"
import { router } from "expo-router"
import { Trans } from "react-i18next"

import { Icon, type IconTypes } from "@/components/Icon"
import { ScryveMark } from "@/components/ScryveMark"
import { SegmentedControl } from "@/components/SegmentedControl"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { Switch } from "@/components/Toggle/Switch"
import { useAuthAccess } from "@/features/auth/AuthContext"
import { SystemGrid, SystemTile } from "@/features/game/GamePicker"
import type { LaunchDestination } from "@/features/game/localPersistence"
import type { PlaySystemId } from "@/features/game/playSystems"
import { VISIBLE_SYSTEM_IDS } from "@/features/game/systemVisibility"
import type { NewestDeck, WelcomeAnswers } from "@/features/game/welcomeSettings"
import {
  hasRulesSearch,
  RULES_SEARCH_MEGABYTES,
  rulesSearchSupported,
} from "@/features/rules/rulesSearchDownload"
import { LAUNCH_DESTINATION_TX } from "@/features/settings/settingsItems"
import type { WelcomeBackProps } from "@/features/welcome/WelcomeBack"
import type { TxKeyPath } from "@/i18n"
import { translate } from "@/i18n/translate"
import { MARK_SIZE, WelcomeButton, WelcomeFrame } from "@/screens/WelcomeFrame"
import { useAppTheme } from "@/theme/context"
import { textStart } from "@/theme/direction"
import type { Colors, ThemedStyle } from "@/theme/types"
import { useCloseOnBack } from "@/utils/useCloseOnBack"

// why: each way of using Scryve is the screen it opens to, so the answer is one setting.
const ROLES = [
  {
    opens: "play",
    icon: "board",
    accent: (colors) => colors.brandText,
    tx: "play:welcome.play",
    detailTx: "play:welcome.playDetail",
  },
  {
    opens: "decks",
    icon: "cards",
    accent: (colors) => colors.searchSections[2],
    tx: "play:welcome.sell",
    detailTx: "play:welcome.sellDetail",
  },
  {
    opens: "events",
    icon: "events",
    accent: (colors) => colors.searchSections[0],
    tx: "play:welcome.store",
    detailTx: "play:welcome.storeDetail",
  },
] as const satisfies readonly {
  opens: LaunchDestination
  icon: IconTypes
  accent: (colors: Colors) => string
  tx: TxKeyPath
  detailTx: TxKeyPath
}[]

const GAMES = [...VISIBLE_SYSTEM_IDS.map((system) => ({ system })), { system: undefined }]

const toggled = <T,>(items: readonly T[], item: T) =>
  items.includes(item) ? items.filter((each) => each !== item) : [...items, item]

export interface WelcomeScreenProps {
  onStart: (answers: WelcomeAnswers) => void
  onReturn: (newestDeck?: NewestDeck) => void
}

export function WelcomeScreen({ onStart, onReturn }: WelcomeScreenProps) {
  const auth = useAuthAccess()
  const [emptyAccount, setEmptyAccount] = useState<string>()
  const [roles, setRoles] = useState<readonly LaunchDestination[]>(["play"])
  const [games, setGames] = useState<readonly (PlaySystemId | undefined)[]>([])
  const [chosenOpen, setChosenOpen] = useState<LaunchDestination>()
  const [rulesSearch, setRulesSearch] = useState(true)
  const [step, setStep] = useState<"roles" | "games">("roles")
  useCloseOnBack(step === "games", () => setStep("roles"))

  if (auth.isSignedIn && auth.userId && emptyAccount !== auth.userId) {
    const { userId } = auth
    return (
      <LazyWelcomeBack
        ownerId={userId}
        onEmpty={() => setEmptyAccount(userId)}
        onContinue={onReturn}
      />
    )
  }

  const opens = ROLES.filter((role) => roles.includes(role.opens)).map((role) => role.opens)
  const launchDestination =
    chosenOpen && opens.includes(chosenOpen) ? chosenOpen : (opens[0] ?? "play")

  if (step === "games") {
    const offersRulesSearch = rulesSearchSupported && games.some(hasRulesSearch)
    return (
      <WelcomeFrame
        key="games"
        top={
          <View style={$topBar}>
            <TextAction testID="welcome-back" tx="common:back" onPress={() => setStep("roles")} />
            <TextAction
              testID="welcome-skip"
              tx="play:welcome.skip"
              onPress={() => onStart({ gamesInOrderPicked: [], launchDestination })}
            />
          </View>
        }
        headingTx="play:welcome.whichGames"
        footer={
          <>
            <Acceptance />
            <WelcomeButton
              testID="welcome-start"
              tx="play:welcome.start"
              disabled={games.length === 0}
              onPress={() =>
                onStart({
                  gamesInOrderPicked: games,
                  launchDestination,
                  ...(offersRulesSearch ? { rulesSearch } : {}),
                })
              }
            />
          </>
        }
      >
        <SystemGrid items={GAMES}>
          {({ system }) => (
            <SystemTile
              testID={`welcome-game-${system ?? "none"}`}
              system={system}
              selected={games.includes(system)}
              multiple
              onPress={() => setGames((current) => toggled(current, system))}
            />
          )}
        </SystemGrid>
        {offersRulesSearch ? (
          <Switch
            testID="welcome-rules-search"
            labelTx="play:rulesSearch.title"
            helperTx="play:rulesSearch.helper"
            helperTxOptions={{ megabytes: RULES_SEARCH_MEGABYTES }}
            value={rulesSearch}
            onValueChange={setRulesSearch}
          />
        ) : null}
        {opens.length > 1 ? (
          <OpensTo opens={opens} selected={launchDestination} onSelect={setChosenOpen} />
        ) : null}
      </WelcomeFrame>
    )
  }

  return (
    <WelcomeFrame
      key="roles"
      top={<ScryveMark size={MARK_SIZE} />}
      headingTx="play:welcome.heading"
      footer={
        <>
          <WelcomeButton
            testID="welcome-continue"
            tx="play:welcome.continue"
            disabled={roles.length === 0}
            onPress={() => setStep("games")}
          />
          {auth.configured && !auth.isSignedIn ? (
            <WelcomeButton
              testID="welcome-sign-in"
              tx="play:welcome.haveAccount"
              secondary
              onPress={() => auth.openAuth()}
            />
          ) : null}
        </>
      }
    >
      <Roles selected={roles} onToggle={(role) => setRoles((current) => toggled(current, role))} />
      <Text tx="play:welcome.pickAll" size="xs" tone="dim" />
    </WelcomeFrame>
  )
}

/** why: lazy, because it reaches Clerk, which jest-expo can't parse when testing the board route. */
function LazyWelcomeBack(props: WelcomeBackProps) {
  const { WelcomeBack } =
    require("@/features/welcome/WelcomeBack") as typeof import("@/features/welcome/WelcomeBack")
  return <WelcomeBack {...props} />
}

function Roles({
  selected,
  onToggle,
}: {
  selected: readonly LaunchDestination[]
  onToggle: (role: LaunchDestination) => void
}) {
  const {
    themed,
    theme: { colors },
  } = useAppTheme()
  return (
    <View style={themed($roles)}>
      {ROLES.map(({ opens, icon, accent, tx, detailTx }) => {
        const checked = selected.includes(opens)
        const color = accent(colors)
        return (
          <Pressable
            key={opens}
            testID={`welcome-role-${opens}`}
            accessibilityRole="checkbox"
            accessibilityState={{ checked }}
            aria-checked={checked}
            style={({ pressed }) => [
              themed($role),
              checked && themed($roleChecked),
              pressed && themed($rolePressed),
            ]}
            onPress={() => onToggle(opens)}
          >
            <View style={[themed($roleIcon), { backgroundColor: `${color}20` }]}>
              <Icon icon={icon} size={20} color={color} />
            </View>
            <View style={$roleText}>
              <Text tx={tx} weight="semiBold" style={themed($start)} />
              <Text tx={detailTx} size="xs" tone="dim" style={themed($start)} />
            </View>
            <View style={[themed($check), checked && themed($checkOn)]}>
              {checked ? <Icon icon="check" size={14} color={colors.background} /> : null}
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

function OpensTo({
  opens,
  selected,
  onSelect,
}: {
  opens: readonly LaunchDestination[]
  selected: LaunchDestination
  onSelect: (destination: LaunchDestination) => void
}) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($roles)}>
      <Text tx="account:settings.openScryveTo" weight="medium" />
      <SegmentedControl
        testID="welcome-opens"
        accessibilityLabel={translate("account:settings.openScryveTo")}
        segments={opens.map((id) => ({ id, label: translate(LAUNCH_DESTINATION_TX[id]) }))}
        selectedId={selected}
        onSelect={(id) => {
          const destination = opens.find((each) => each === id)
          if (destination) onSelect(destination)
        }}
      />
    </View>
  )
}

function Acceptance() {
  const { themed } = useAppTheme()
  const link = (href: "/terms" | "/privacy") => (
    <Text
      size="xs"
      accessibilityRole="link"
      style={themed($link)}
      onPress={() => router.push(href)}
    />
  )
  return (
    <Text size="xs" tone="dim" style={$centered}>
      <Trans
        i18nKey="play:welcome.acceptance"
        components={{ terms: link("/terms"), privacy: link("/privacy") }}
      />
    </Text>
  )
}

const $topBar: ViewStyle = { flexDirection: "row", justifyContent: "space-between" }
const $roles: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $role: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  minHeight: 68,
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
const $roleChecked: ThemedStyle<ViewStyle> = ({ colors }) => ({ borderColor: colors.tint })
const $rolePressed: ThemedStyle<ViewStyle> = ({ colors }) => ({
  backgroundColor: colors.surfaceRaised,
})
const $roleIcon: ThemedStyle<ViewStyle> = ({ radius }) => ({
  width: 36,
  height: 36,
  borderRadius: radius.md,
  alignItems: "center",
  justifyContent: "center",
})
const $roleText: ViewStyle = { flex: 1, minWidth: 0 }
const $start: ThemedStyle<TextStyle> = () => ({ textAlign: textStart })
const $check: ThemedStyle<ViewStyle> = ({ colors }) => ({
  width: 22,
  height: 22,
  borderRadius: 11,
  borderWidth: 2,
  borderColor: colors.border,
  alignItems: "center",
  justifyContent: "center",
})
const $checkOn: ThemedStyle<ViewStyle> = ({ colors }) => ({
  borderColor: colors.tint,
  backgroundColor: colors.tint,
})
const $link: ThemedStyle<TextStyle> = ({ colors }) => ({
  color: colors.tint,
  textDecorationLine: "underline",
})
const $centered: TextStyle = { textAlign: "center" }
