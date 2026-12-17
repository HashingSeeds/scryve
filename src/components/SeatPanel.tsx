import { useRef, useState, type ComponentRef, type ReactNode } from "react"
import type { TextStyle, ViewStyle } from "react-native"
import { Pressable, ScrollView, View } from "react-native"
import Animated, { FadeIn, FadeInDown, FadeOut, FadeOutDown } from "react-native-reanimated"
import Svg, { Path } from "react-native-svg"

import { InviteCard } from "@/features/connected/InviteCard"
import { DeckOption } from "@/features/connected/LobbySeatList"
import { DeckCoverThumb } from "@/features/decks/DeckCoverThumb"
import type { AttachedDeck } from "@/features/game/attachedDeck"
import { MAX_PLAYER_NAME_LENGTH } from "@/features/game/domain"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import { BoardPressable } from "./BoardPressable"
import { Button } from "./Button"
import { ColorChoices } from "./ColorChoices"
import type { Rect } from "./CounterNamePanel"
import { Icon } from "./Icon"
import { seatCardRadius, type LifeCardContentRotation, type SeatNameSpot } from "./playerCardTypes"
import { FULL_KEY_SIZE, KEY_GAP, PokemonKeypad } from "./pokemon/PokemonKeypad"
import { TABLE_GLYPHS } from "./tableGlyphs"
import { Text } from "./Text"
import { TextAction } from "./TextAction"
import { TextField } from "./TextField"
import { Switch } from "./Toggle/Switch"

export interface SeatPanelContent {
  edit?: {
    name: string
    takenColors: ReadonlySet<string>
    onSave: (change: { name: string } | { color: string }) => string | undefined
  }
  /** why: set in commander games, where a seat whose deck this device can't read still plays partners. */
  partners?: {
    value: boolean
    disabled?: boolean
    onChange: (partners: boolean) => string | undefined
  }
  deck?: (
    | { kind: "setup"; name?: string; onPress: () => void }
    // why: a local match in progress still opens its deck, but its deck no longer changes.
    | { kind: "view" }
    | {
        kind: "pick"
        decks: readonly { id: string; name: string }[] | "loading"
        chosenId?: string
        onPick: (id?: string) => void
        onViewAll?: () => void
        onAddDeck?: () => void
      }
  ) & {
    open?: AttachedDeck & { onPress: () => void }
  }
  phone?:
    | { kind: "connect"; onConnect: () => void }
    | { kind: "invite"; qrPayload: string | null; manualCode: string; onWatch?: () => void }
    | { kind: "held"; name: string }
}

export const SEAT_PANEL_CLOSE_SIZE = 36
const CLOSE_RADIUS = 10
const SHEET_GAP = 12
const SHEET_MAX_SHARE = 0.85
const SHEET_MIN_WIDTH = 300
const QR_MIN = 96
const QR_MAX = 184
// why: what a step spends above the QR: the sheet's top padding, the back row, the code and the gaps between them.
const QR_STEP_CHROME = 150

// why: [cos, sin] of each content turn, exact so edges land on whole points.
const TURNS: Record<LifeCardContentRotation, readonly [number, number]> = {
  0: [1, 0],
  90: [0, 1],
  180: [-1, 0],
  [-90]: [0, -1],
}

function turn(rotation: LifeCardContentRotation, x: number, y: number, back = false) {
  const [cos, sine] = TURNS[rotation]
  const sin = back ? -sine : sine
  return { x: x * cos - y * sin, y: x * sin + y * cos }
}

/**
 * why: the panel turns with its seat, a board-sized box turned so the seat's player reads it. The sheet stands on the card's edge at the card's width (at least SHEET_MIN_WIDTH, kept inside the safe area) so it reads as that seat's, and Close lands on the seat's name so the tap that opened it closes it. `frame` is in board space; `close` and `sheet` are in the turned box.
 */
export function seatPanelLayout({
  area,
  safe,
  seat,
  rotation,
  name,
}: {
  area: Rect
  safe: Rect
  seat: Rect
  rotation: LifeCardContentRotation
  name: SeatNameSpot
}) {
  const sideways = Math.abs(rotation) === 90
  const width = sideways ? area.height : area.width
  const height = sideways ? area.width : area.height
  const content = sideways
    ? { width: seat.height, height: seat.width }
    : { width: seat.width, height: seat.height }
  const half = SEAT_PANEL_CLOSE_SIZE / 2
  const onBoard = turn(rotation, name.x + half - content.width / 2, name.y - content.height / 2)
  const center = { x: area.x + area.width / 2, y: area.y + area.height / 2 }
  const toFrame = (x: number, y: number) => {
    const point = turn(rotation, x - center.x, y - center.y, true)
    return { x: point.x + width / 2, y: point.y + height / 2 }
  }
  const middle = toFrame(seat.x + seat.width / 2 + onBoard.x, seat.y + seat.height / 2 + onBoard.y)
  const [a, b] = [toFrame(safe.x, safe.y), toFrame(safe.x + safe.width, safe.y + safe.height)]
  const [c, d] = [toFrame(seat.x, seat.y), toFrame(seat.x + seat.width, seat.y + seat.height)]
  const [lo, hi] = [Math.min(a.x, b.x), Math.max(a.x, b.x)]
  const edge = Math.max(c.y, d.y)
  let left = Math.max(Math.min(c.x, d.x), lo)
  let right = Math.min(Math.max(c.x, d.x), hi)
  const grow = Math.max(0, Math.min(SHEET_MIN_WIDTH, hi - lo) - (right - left)) / 2
  left -= grow
  right += grow
  const shift = Math.max(lo - left, 0) - Math.max(right - hi, 0)
  const close = { left: middle.x - half, top: middle.y - half }
  return {
    frame: {
      left: area.x + (area.width - width) / 2,
      top: area.y + (area.height - height) / 2,
      width,
      height,
    },
    close,
    sheet: {
      left: left + shift,
      width: right - left,
      bottom: height - edge,
      paddingBottom: edge - close.top + SHEET_GAP,
      maxHeight: height * SHEET_MAX_SHARE,
    },
  }
}

type Step = "deck" | "phone"

export function SeatPanel({
  area,
  safe,
  seat,
  rotation,
  name,
  toPhone = false,
  seatNumber,
  playerName,
  color,
  content,
  onClose,
}: {
  area: Rect
  safe: Rect
  seat: Rect
  rotation: LifeCardContentRotation
  name: SeatNameSpot
  toPhone?: boolean
  seatNumber: number
  playerName: string
  color: string
  content: SeatPanelContent
  onClose: () => void
}) {
  const { themed, theme } = useAppTheme()
  const layout = seatPanelLayout({ area, safe, seat, rotation, name })
  const { edit, partners, deck, phone } = content
  const [step, setStep] = useState<Step | undefined>(toPhone && phone ? "phone" : undefined)
  const activeStep: Step | undefined =
    step === "phone" && !phone
      ? undefined
      : step === "deck" && deck?.kind !== "pick"
        ? undefined
        : step
  if (step !== activeStep) setStep(activeStep)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(playerName)
  const [error, setError] = useState<string>()
  const field = useRef<ComponentRef<typeof TextField>>(null)
  const ink = theme.colors.text
  const saveName = () => {
    if (!edit || draft.trim() === edit.name) return true
    const failed = edit.onSave({ name: draft })
    setError(failed)
    return !failed
  }
  const close = () => {
    if (!editing || saveName()) onClose()
  }
  const innerWidth = layout.sheet.width - 2 * theme.spacing.md
  const keysWidth = Math.min(10 * FULL_KEY_SIZE + 9 * KEY_GAP, innerWidth)
  const qrSize = Math.round(
    Math.max(
      QR_MIN,
      Math.min(
        QR_MAX,
        innerWidth - 2 * theme.spacing.xxs,
        layout.sheet.maxHeight - layout.sheet.paddingBottom - QR_STEP_CHROME,
      ),
    ),
  )
  const deckName =
    deck?.kind === "pick" && deck.decks !== "loading"
      ? deck.decks.find(({ id }) => id === deck.chosenId)?.name
      : undefined
  const stepTitle = activeStep === "deck" ? "board:seat.deck" : "board:seat.playOnPhone"
  const onPhone = phone?.kind === "held" && (
    <View testID={`seat-panel-phone-${seatNumber}`} style={themed($row)}>
      <Glyph id="check" size={18} color={ink} />
      <Text
        text={translate("board:seat.onPhone", { name: phone.name })}
        preset="formLabel"
        numberOfLines={1}
      />
    </View>
  )

  return (
    <View
      testID={`seat-panel-${seatNumber}`}
      pointerEvents="box-none"
      style={[$fill, { left: area.x, top: area.y, width: area.width, height: area.height }]}
    >
      <Animated.View entering={FadeIn.duration(160)} exiting={FadeOut.duration(160)} style={$fill}>
        <Pressable
          testID={`seat-panel-backdrop-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={translate("common:close")}
          onPress={close}
          style={[$fill, $backdrop]}
        />
      </Animated.View>
      <View
        pointerEvents="box-none"
        accessibilityViewIsModal
        style={[
          $turned,
          {
            left: layout.frame.left - area.x,
            top: layout.frame.top - area.y,
            width: layout.frame.width,
            height: layout.frame.height,
            transform: [{ rotate: `${rotation}deg` }],
          },
        ]}
      >
        <Animated.View
          entering={FadeInDown.duration(220)}
          exiting={FadeOutDown.duration(160)}
          style={[themed($sheet), layout.sheet]}
        >
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={themed($column)}>
            {activeStep ? (
              <>
                <View style={themed($nameRow)}>
                  <BoardPressable
                    testID={`seat-panel-back-${seatNumber}`}
                    accessibilityRole="button"
                    accessibilityLabel={playerName}
                    hitSlop={8}
                    onPress={() => setStep(undefined)}
                    style={$back}
                  >
                    <Icon icon="back" size={20} color={theme.colors.tint} />
                    <Text
                      text={playerName}
                      weight="medium"
                      numberOfLines={1}
                      style={[$shrink, { color: theme.colors.tint }]}
                    />
                  </BoardPressable>
                  <Text tx={stepTitle} preset="formLabel" style={$title} />
                </View>
                {activeStep === "deck" && deck?.kind === "pick" ? (
                  <View>
                    {deck.decks === "loading" ? (
                      <Text tx="play:newGame.loadingDecks" size="xs" tone="dim" />
                    ) : deck.decks.length === 0 ? (
                      deck.onAddDeck ? (
                        <TextAction
                          testID={`seat-panel-add-deck-${seatNumber}`}
                          tx="decks:shelf.addDeck"
                          style={$start}
                          onPress={deck.onAddDeck}
                        />
                      ) : null
                    ) : (
                      <>
                        <DeckOption
                          testID={`seat-panel-no-deck-${seatNumber}`}
                          name={translate("play:newGame.noDeck")}
                          selected={deck.chosenId === undefined}
                          onPress={() => deck.onPick()}
                        />
                        {deck.decks.map(({ id, name }) => (
                          <DeckOption
                            key={id}
                            testID={`seat-panel-deck-${seatNumber}-${id}`}
                            name={name}
                            selected={deck.chosenId === id}
                            onPress={() => deck.onPick(id)}
                          />
                        ))}
                        {deck.onViewAll ? (
                          <TextAction
                            testID={`seat-panel-view-all-decks-${seatNumber}`}
                            tx="connected:seats.viewAllDecks"
                            style={$start}
                            onPress={deck.onViewAll}
                          />
                        ) : null}
                      </>
                    )}
                  </View>
                ) : null}
                {activeStep === "phone" && phone?.kind === "held" ? onPhone : null}
                {activeStep === "phone" && phone?.kind === "connect" ? (
                  <Button
                    testID={`seat-panel-connect-${seatNumber}`}
                    tx="board:menu.connect"
                    onPress={phone.onConnect}
                  />
                ) : null}
                {activeStep === "phone" && phone?.kind === "invite" ? (
                  <View testID={`seat-panel-invite-${seatNumber}`}>
                    <InviteCard
                      qrPayload={phone.qrPayload}
                      manualCode={phone.manualCode}
                      qrSize={qrSize}
                    />
                  </View>
                ) : null}
              </>
            ) : (
              <>
                {edit ? (
                  <View style={themed($nameRow)}>
                    <View style={[$dot, { backgroundColor: color }]} />
                    <TextField
                      ref={field}
                      testID={`seat-panel-name-${seatNumber}`}
                      accessibilityLabel={translate("board:seat.name")}
                      value={draft}
                      maxLength={MAX_PLAYER_NAME_LENGTH}
                      autoCorrect={false}
                      showSoftInputOnFocus={false}
                      selection={{ start: draft.length, end: draft.length }}
                      onFocus={() => setEditing(true)}
                      onChangeText={setDraft}
                      status={error ? "error" : undefined}
                      helper={error}
                      containerStyle={$grow}
                      inputWrapperStyle={[themed($nameInput), { borderColor: theme.colors.border }]}
                    />
                  </View>
                ) : (
                  <View style={themed($nameRow)}>
                    <View style={[$dot, { backgroundColor: color }]} />
                    <Text text={playerName} preset="formLabel" numberOfLines={1} />
                  </View>
                )}
                {edit && editing ? (
                  <PokemonKeypad
                    seatNumber={seatNumber}
                    ink={accessibleForeground(theme.colors.surface)}
                    digitsOnly={false}
                    capitalize={draft === "" || draft.endsWith(" ")}
                    full={{ width: keysWidth }}
                    onType={(text) =>
                      setDraft((value) => (value + text).slice(0, MAX_PLAYER_NAME_LENGTH))
                    }
                    onDelete={() => setDraft((value) => value.slice(0, -1))}
                    onDone={() => {
                      if (!saveName()) return
                      field.current?.blur()
                      setEditing(false)
                    }}
                  />
                ) : (
                  <>
                    {edit ? (
                      <View style={themed($row)}>
                        <Text tx="board:seat.color" size="xs" tone="dim" style={$label} />
                        <View style={$grow}>
                          <ColorChoices
                            testID={`seat-panel-color-${seatNumber}`}
                            inline
                            value={color}
                            taken={edit.takenColors}
                            onChange={(next) => setError(edit.onSave({ color: next }))}
                          />
                        </View>
                      </View>
                    ) : null}
                    {partners ? (
                      <View style={themed($row)}>
                        <Text tx="board:seat.partners" size="xs" tone="dim" style={$grow} />
                        <Switch
                          testID={`seat-panel-partners-${seatNumber}`}
                          accessibilityLabel={translate("board:seat.partners")}
                          value={partners.value}
                          disabled={partners.disabled}
                          onValueChange={(next) => setError(partners.onChange(next))}
                        />
                      </View>
                    ) : null}
                    {deck?.open ? (
                      <OpenDeckRow
                        testID={`seat-panel-deck-${seatNumber}`}
                        deck={deck.open}
                        onChange={
                          deck.kind === "pick"
                            ? () => setStep("deck")
                            : deck.kind === "setup"
                              ? deck.onPress
                              : undefined
                        }
                      />
                    ) : deck?.kind === "pick" ? (
                      <NavRow
                        testID={`seat-panel-deck-${seatNumber}`}
                        label={translate("board:seat.deck")}
                        value={deckName ?? translate("play:newGame.noDeck")}
                        onPress={() => setStep("deck")}
                      />
                    ) : deck?.kind === "setup" ? (
                      <View style={themed($row)}>
                        <Text tx="board:seat.deck" size="xs" tone="dim" style={$label} />
                        <BoardPressable
                          testID={`seat-panel-deck-${seatNumber}`}
                          accessibilityRole="button"
                          onPress={deck.onPress}
                          style={({ pressed }) => [
                            themed($chip),
                            pressed && { backgroundColor: theme.colors.border },
                          ]}
                        >
                          <Text
                            text={deck.name ?? translate("play:newGame.noDeck")}
                            size="xs"
                            weight="medium"
                            numberOfLines={1}
                          />
                        </BoardPressable>
                      </View>
                    ) : null}
                    {phone?.kind === "held" ? (
                      onPhone
                    ) : phone ? (
                      <NavRow
                        testID={`seat-panel-phone-${seatNumber}`}
                        glyph={<Glyph id="phone" size={18} color={ink} />}
                        value={translate("board:seat.playOnPhone")}
                        onPress={() => setStep("phone")}
                      />
                    ) : null}
                    {phone?.kind === "invite" && phone.onWatch ? (
                      <NavRow
                        testID={`seat-panel-watch-${seatNumber}`}
                        glyph={<Icon icon="view" size={18} color={ink} />}
                        value={translate("connected:watch.title")}
                        onPress={phone.onWatch}
                      />
                    ) : null}
                  </>
                )}
              </>
            )}
          </ScrollView>
        </Animated.View>
        <BoardPressable
          testID={`seat-panel-close-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={translate("common:close")}
          hitSlop={8}
          onPress={close}
          style={({ pressed }) => [
            $close,
            { left: layout.close.left, top: layout.close.top, backgroundColor: color },
            pressed && { opacity: 0.72 },
          ]}
        >
          <Glyph id="close" size={17} color={accessibleForeground(color)} />
        </BoardPressable>
      </View>
    </View>
  )
}

function NavRow({
  testID,
  label,
  glyph,
  value,
  onPress,
}: {
  testID: string
  label?: string
  glyph?: ReactNode
  value: string
  onPress: () => void
}) {
  const { themed, theme } = useAppTheme()
  return (
    <BoardPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label ? `${label}, ${value}` : value}
      onPress={onPress}
      style={({ pressed }) => [themed($nav), pressed && { backgroundColor: theme.colors.border }]}
    >
      {glyph}
      {label ? <Text text={label} size="xs" tone="dim" style={$label} /> : null}
      <Text text={value} weight="medium" numberOfLines={1} style={$grow} />
      <Icon icon="caretRight" size={16} color={theme.colors.textDim} />
    </BoardPressable>
  )
}

function OpenDeckRow({
  testID,
  deck,
  onChange,
}: {
  testID: string
  deck: NonNullable<NonNullable<SeatPanelContent["deck"]>["open"]>
  onChange?: () => void
}) {
  const { themed } = useAppTheme()
  return (
    <View style={themed($nav)}>
      <BoardPressable
        testID={testID}
        accessibilityRole="button"
        onPress={deck.onPress}
        style={({ pressed }) => [themed($deckOpen), pressed && $pressed]}
      >
        <DeckCoverThumb
          game={deck.game}
          source={deck.cover?.source}
          cardId={deck.cover?.cardId}
          label={deck.name}
        />
        <View style={$grow}>
          <Text tx="board:seat.deck" size="xs" tone="dim" />
          <Text text={deck.name} weight="medium" numberOfLines={1} />
          {deck.meta ? <Text text={deck.meta} size="xs" tone="dim" numberOfLines={1} /> : null}
        </View>
      </BoardPressable>
      {onChange ? (
        <TextAction testID={`${testID}-change`} tx="board:seat.changeDeck" onPress={onChange} />
      ) : null}
    </View>
  )
}

function Glyph({ id, size, color }: { id: string; size: number; color: string }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <Path d={TABLE_GLYPHS[id]} />
    </Svg>
  )
}

const $fill: ViewStyle = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }
const $backdrop: ViewStyle = { backgroundColor: "rgba(0,0,0,0.6)" }
const $turned: ViewStyle = { position: "absolute" }
const $grow: ViewStyle = { flex: 1 }
const $dot: ViewStyle = { width: 16, height: 16, borderRadius: 8 }
const $label: TextStyle = { width: 48 }
const $start: ViewStyle = { alignSelf: "flex-start" }
const $back: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  minHeight: 36,
  maxWidth: "60%",
}
const $shrink: TextStyle = { flexShrink: 1 }
const $title: TextStyle = { flex: 1, textAlign: "right" }

const $sheet: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  position: "absolute",
  padding: spacing.md,
  backgroundColor: colors.surface,
  borderWidth: 1,
  borderColor: colors.border,
  borderRadius: seatCardRadius(),
})

const $column: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.sm })

const $nameRow: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
})

const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
})

const $nav: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 44,
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  backgroundColor: colors.background,
})

const $deckOpen: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  paddingVertical: spacing.xs,
})

const $pressed: ViewStyle = { opacity: 0.72 }

const $nameInput: ThemedStyle<ViewStyle> = () => ({
  backgroundColor: "transparent",
  borderBottomWidth: 1.5,
  borderLeftWidth: 0,
  borderRadius: 0,
  borderRightWidth: 0,
  borderTopWidth: 0,
  minHeight: 0,
  height: FULL_KEY_SIZE,
})

const $chip: ThemedStyle<ViewStyle> = ({ colors, spacing, radius }) => ({
  minHeight: 36,
  justifyContent: "center",
  paddingHorizontal: spacing.sm,
  borderRadius: radius.md,
  borderWidth: 1,
  borderColor: colors.border,
  flexShrink: 1,
})

const $close: ViewStyle = {
  position: "absolute",
  width: SEAT_PANEL_CLOSE_SIZE,
  height: SEAT_PANEL_CLOSE_SIZE,
  borderRadius: CLOSE_RADIUS,
  alignItems: "center",
  justifyContent: "center",
}
