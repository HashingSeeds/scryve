import { useEffect, useRef, useState, type ComponentRef } from "react"
import type { TextStyle, View as ViewRef, ViewStyle } from "react-native"
import {
  AccessibilityInfo,
  ActivityIndicator,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native"

import type { SeatDeck } from "@/features/decks/useSeatDeckCards"
import { formatCopies, formatList, formatSigned } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import { radius } from "@/theme/radius"
import { spacing } from "@/theme/spacing"
import type { ThemedStyle } from "@/theme/types"
import { accessibleForeground } from "@/utils/colorContrast"

import {
  isCardless,
  moveFocus,
  parseHp,
  pokemonName,
  rotatedLayerStyle,
  type MenuClearance,
} from "./pokemonCardLayout"
import { catalogRows, hitDetail, pokemonPrintingLabel } from "./pokemonCatalogHits"
import { PokemonKeypad, tallestKeypadHeight } from "./PokemonKeypad"
import { usePokemonCatalog, type PokemonSearchHit } from "./usePokemonCatalog"
import { usePokemonDeck } from "./usePokemonDeck"
import {
  pokemonPrizeValue,
  remainingHp,
  ROTATION_CONDITIONS,
  STACKED_CONDITIONS,
  type PokemonCard,
  type PokemonCondition,
  type PokemonInPlay,
  type PokemonSlot,
} from "../../../convex/lib/table"
import { BoardPressable } from "../BoardPressable"
import { mixColorsInLinearLight } from "../GameMenuButtonShape"
import { overlayTint } from "../LifeControls"
import type { LifeCardContentInsets, LifeCardContentRotation } from "../playerCardTypes"
import { Text } from "../Text"
import { TextField } from "../TextField"

export type PokemonSheetMode =
  { kind: "place"; slot: PokemonSlot } | { kind: "edit"; pokemon: PokemonInPlay; slot: PokemonSlot }

export interface PokemonSheetProps {
  seatNumber: number
  deck?: SeatDeck
  color: string
  rotation: LifeCardContentRotation
  cardWidth: number
  cardHeight: number
  insets: LifeCardContentInsets
  clearance: MenuClearance
  compact?: boolean
  damageStep: number
  mode: PokemonSheetMode
  onPlace: (card: PokemonCard) => boolean
  onUpdate: (pokemonId: string, card: PokemonCard) => boolean
  onDamage: (pokemonId: string, delta: number) => void
  onMakeActive: (pokemonId: string) => void
  onKnockOut: (pokemonId: string) => void
  onRemove: (pokemonId: string) => void
  onCondition: (pokemonId: string, condition: PokemonCondition, on: boolean) => void
  /** why: a nearby host from before Asleep, Confused and Paralyzed rejects them, so its guests see only Poisoned and Burned. */
  turnedConditions?: boolean
  onClose: () => void
}

const PRIZE_CHOICES = [1, 2, 3] as const
const KEYPAD_BESIDE_RATIO = 1.6
const HEADER_HEIGHT = 28
const FIELD_HEIGHT = 42
const FIELD_LENGTH = { query: 120, name: 100, hp: 3 } as const
type Field = keyof typeof FIELD_LENGTH
const MAX_RESULTS = 12
// why: three result rows, so a lookup on a phone's half seat still shows choices above the keypad.
const RESULTS_FLOOR = 128
const DAMAGE_STEPS = [-3, -1, 1, 3, 5, 10] as const

export function keypadBesideForm(
  layer: { width: number; height: number },
  contentHeight: number,
  compact = false,
) {
  const gap = compact ? spacing.xxs : spacing.xs
  const stackedHeight = HEADER_HEIGHT + gap + FIELD_HEIGHT + gap + tallestKeypadHeight(compact)
  const wide = layer.width > layer.height * KEYPAD_BESIDE_RATIO
  const tooShortToStack = layer.height > 0 && contentHeight < stackedHeight
  return wide || tooShortToStack
}

export function PokemonSheet({
  seatNumber,
  deck: seatDeck,
  color,
  rotation,
  cardWidth,
  cardHeight,
  insets,
  clearance,
  compact,
  damageStep,
  mode,
  onPlace,
  onUpdate,
  onDamage,
  onMakeActive,
  onKnockOut,
  onRemove,
  onCondition,
  turnedConditions = true,
  onClose,
}: PokemonSheetProps) {
  const { themed } = useAppTheme()
  // why: the system keyboard reads right side up only for a seat facing the window bottom, so native seats all use the in-seat keypad.
  const onKeypad = Platform.OS !== "web"
  const [typingInto, setTypingInto] = useState<Field>()
  const sheetColor = mixColorsInLinearLight(color, "#000000", 0.82)
  const ink = accessibleForeground(sheetColor)
  const inkStyle = { color: ink }
  const onInk = { color: sheetColor }
  const button = { backgroundColor: overlayTint(ink, 0.14) }
  const editing = mode.kind === "edit" ? mode.pokemon : undefined
  const cardless = editing !== undefined && isCardless(editing)
  const [draft, setDraft] = useState(() => ({
    cardId: editing?.cardId,
    name: editing?.name ?? "",
    hp: editing && !cardless ? String(editing.hp) : "",
    prizes: editing?.prizes ?? 1,
    prizesChosen: Boolean(editing) && !cardless,
  }))
  const [query, setQuery] = useState("")
  const [lookupOpen, setLookupOpen] = useState(mode.kind === "place" || cardless)
  const [picking, setPicking] = useState<string>()
  const [pickError, setPickError] = useState<string>()
  const [editError, setEditError] = useState<string>()
  // why: a lookup that resolves after the sheet was dismissed must not place anything. Set on mount as well, since Strict Mode and Fast Refresh run the cleanup and then mount again.
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const firstControl = useRef<ViewRef>(null)
  const searchField = useRef<ComponentRef<typeof TextField>>(null)
  useEffect(() => moveFocus(searchField.current ?? firstControl.current), [])
  const catalog = usePokemonCatalog(lookupOpen ? query : "")
  // why: a pick with no catalog HP (Trainer, failed lookup) is still a cardless Pokémon; its card sticks only once HP is typed, else it reads 999 HP.
  const keepsCardlessHp = cardless && !draft.hp.trim()
  const hp = keepsCardlessHp ? editing.hp : parseHp(draft.hp)
  const card: PokemonCard | undefined = hp
    ? {
        hp,
        prizes: draft.prizes,
        ...(draft.cardId && !keepsCardlessHp ? { cardId: draft.cardId } : {}),
        ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
      }
    : undefined
  const changed =
    !!editing &&
    (editing.cardId !== card?.cardId ||
      (editing.name ?? "") !== (card?.name ?? "") ||
      editing.hp !== card?.hp ||
      editing.prizes !== card?.prizes)
  const title = translate(`board:pokemonSheet.title.${mode.kind}.${mode.slot}`)

  // why: keypad taps can land before the next render, so edits build on the latest draft, not this render's.
  function setName(name: string | ((current: string) => string)) {
    setDraft((current) => {
      const next = typeof name === "string" ? name : name(current.name)
      return {
        ...current,
        name: next,
        cardId: undefined,
        prizes: current.prizesChosen ? current.prizes : pokemonPrizeValue(next),
      }
    })
  }

  function setHp(hp: string | ((current: string) => string)) {
    setEditError(undefined)
    setDraft((current) => ({ ...current, hp: typeof hp === "string" ? hp : hp(current.hp) }))
  }

  function focusField(field: Field) {
    if (onKeypad) setTypingInto(field)
  }

  function fieldValue(field: Field) {
    return { query, name: draft.name, hp: draft.hp }[field]
  }

  function caretAtEnd(value: string) {
    return onKeypad ? { start: value.length, end: value.length } : undefined
  }

  function editField(change: (value: string) => string) {
    const field = keypadField
    if (!field) return
    const edit = (value: string) => change(value).slice(0, FIELD_LENGTH[field])
    if (field === "query") setQuery(edit)
    else if (field === "name") setName(edit)
    else setHp(edit)
  }

  async function pickHit(hit: Pick<PokemonSearchHit, "cardId" | "name">) {
    setPicking(hit.cardId)
    setPickError(undefined)
    try {
      const picked = await catalog.pick(hit)
      if (!mounted.current) return
      const name = picked.name ?? hit.name
      if (picked.hp !== undefined) {
        const next = { cardId: picked.cardId, name, hp: picked.hp, prizes: picked.prizes }
        if (mode.kind === "place") return place(next)
        if (editing && cardless && next.hp > editing.damage && onUpdate(editing.id, next))
          return onClose()
      }
      setDraft({
        cardId: picked.cardId,
        name,
        hp: picked.hp === undefined ? "" : String(picked.hp),
        prizes: picked.prizes,
        prizesChosen: true,
      })
      setLookupOpen(false)
      setQuery("")
    } catch {
      if (!mounted.current) return
      // why: offline the catalog can't answer, but the row already names the card, so only HP is left to type.
      setDraft((current) => ({
        ...current,
        cardId: hit.cardId,
        name: hit.name,
        hp: "",
        prizes: pokemonPrizeValue(hit.name),
        prizesChosen: false,
      }))
      setLookupOpen(false)
      setQuery("")
      setPickError(translate("board:pokemonSheet.loadFailed"))
    } finally {
      if (mounted.current) setPicking(undefined)
    }
  }

  function typeItIn() {
    if (query.trim()) setName(query.trim().slice(0, FIELD_LENGTH.name))
    setLookupOpen(false)
    setQuery("")
  }

  function place(next: PokemonCard) {
    if (onPlace(next)) return
    setPickError(translate("board:pokemonSheet.placeFailed"))
    setDraft({
      cardId: next.cardId,
      name: next.name ?? "",
      hp: String(next.hp),
      prizes: next.prizes,
      prizesChosen: true,
    })
    setLookupOpen(false)
  }

  function finish() {
    if (editing && changed && card) {
      if (card.hp <= editing.damage)
        return refuseEdit(translate("board:pokemonSheet.hpAboveDamage"))
      if (!onUpdate(editing.id, card)) return refuseEdit(translate("board:pokemonSheet.saveFailed"))
    }
    onClose()
  }

  // why: focus stays on Save, so native speaks the note; web reads it through the alert role.
  function refuseEdit(message: string) {
    setEditError(message)
    if (Platform.OS !== "web") AccessibilityInfo.announceForAccessibility(message)
  }

  const hits = catalog.hits && catalogRows(catalog.hits)
  const deck = usePokemonDeck(seatDeck)
  const searchable = catalog.available || deck.length > 0
  const showSearch = lookupOpen && searchable
  const wanted = query.trim().toLowerCase()
  const deckHits = lookupOpen ? deck.filter(({ name }) => name.toLowerCase().includes(wanted)) : []
  const showResults = deckHits.length > 0 || (showSearch && catalog.searching)
  const inDeck = new Set(deckHits.map(({ cardId }) => cardId))
  const results = [
    ...deckHits.map(({ cardId, name, copies }) => ({
      cardId,
      name,
      detail: [pokemonPrintingLabel(cardId), formatCopies(copies)].filter(Boolean).join(" "),
    })),
    ...(hits ?? [])
      .filter(({ cardId }) => !inDeck.has(cardId))
      .map((hit) => ({ cardId: hit.cardId, name: hit.name, detail: hitDetail(hit) })),
  ]
  // why: a catalog pick closes the search field without a blur, so the keypad follows the field instead.
  const keypadField = typingInto === "query" && !showSearch ? undefined : typingInto
  const sideways = Math.abs(rotation) === 90
  const layer = sideways
    ? { width: cardHeight, height: cardWidth }
    : { width: cardWidth, height: cardHeight }
  const padding = {
    paddingTop: (compact ? 6 : 10) + insets.top + clearance.top,
    paddingBottom: (compact ? 6 : 10) + insets.bottom,
    paddingLeft: Math.max(compact ? 8 : 12, insets.left),
    paddingRight: Math.max(compact ? 8 : 12, insets.right),
  }
  const contentHeight = layer.height - padding.paddingTop - padding.paddingBottom
  const keypadBeside = keypadBesideForm(layer, contentHeight, compact)
  const compactKeypad =
    compact ||
    (!keypadBeside &&
      contentHeight <
        HEADER_HEIGHT + FIELD_HEIGHT + RESULTS_FLOOR + tallestKeypadHeight() + 3 * spacing.xs)
  // why: beside or below the keypad there's room only for the typed field and its answers.
  const searchFocus = keypadField === "query"
  const formFocus = keypadField !== undefined && keypadField !== "query"
  // why: a search pick places in one tap, so placing only shows the typed form when search can't help, and a reconnect must not hide a half-typed Pokémon behind search.
  const drafting =
    draft.name !== "" || draft.hp !== "" || typingInto === "name" || typingInto === "hp"
  const showForm = Boolean(editing) || !showSearch || drafting
  const typeInWithResults = searchFocus && !showForm
  const resultsShown = !formFocus && (showResults || typeInWithResults)
  const narrowForm = keypadBeside && keypadField !== undefined
  const stepLabel = (step: number) => formatSigned(step * damageStep)

  // why: beside the keypad, HP and Look up would squeeze Name to a sliver. This follows the seat shape, not the open keypad, so focusing HP never moves (and remounts) it.
  const hpAndLookup = (
    <>
      <TextField
        testID={`pokemon-hp-input-seat-${seatNumber}`}
        accessibilityLabel="HP"
        placeholder="HP"
        value={draft.hp}
        selection={caretAtEnd(draft.hp)}
        // why: React Native lets inputMode decide showSoftInputOnFocus, so "numeric" alone would raise the system pad.
        inputMode={onKeypad ? "none" : "numeric"}
        keyboardType="number-pad"
        maxLength={3}
        showSoftInputOnFocus={!onKeypad}
        onFocus={() => focusField("hp")}
        onBlur={() => setTypingInto(undefined)}
        onChangeText={setHp}
        containerStyle={$hpField}
        inputWrapperStyle={themed($fieldWrapper)}
        style={$hpInput}
      />
      {!showSearch && searchable ? (
        <BoardPressable
          testID={`pokemon-lookup-seat-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={translate("board:pokemonSheet.lookUpLabel")}
          onPress={() => {
            setQuery(draft.name)
            setLookupOpen(true)
          }}
          style={({ pressed }) => [
            themed($ghost),
            { borderColor: overlayTint(ink, 0.35) },
            pressed && button,
          ]}
        >
          <Text tx="board:pokemonSheet.lookUp" size="xxs" weight="medium" style={inkStyle} />
        </BoardPressable>
      ) : null}
    </>
  )
  const prizesLabel = <Text tx="board:pokemonSheet.prizes" size="xxs" style={[inkStyle, $dim]} />
  const placeButton =
    mode.kind === "place" ? (
      <BoardPressable
        testID={`pokemon-place-seat-${seatNumber}`}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: !card }}
        disabled={!card}
        onPress={() => card && place(card)}
        style={[
          themed($primary),
          !narrowForm && $grow,
          { backgroundColor: ink },
          !card && $disabled,
        ]}
      >
        <Text tx="board:pokemonSheet.place" size="xs" weight="bold" style={onInk} />
      </BoardPressable>
    ) : null

  const typeIn = (
    <BoardPressable
      testID={`pokemon-type-in-seat-${seatNumber}`}
      accessibilityRole="button"
      accessibilityLabel={translate("board:pokemonSheet.notListedLabel")}
      onPress={typeItIn}
      style={({ pressed }) => [
        themed($ghost),
        { borderColor: overlayTint(ink, 0.35) },
        pressed && button,
      ]}
    >
      <Text tx="board:pokemonSheet.notListed" size="xxs" weight="medium" style={inkStyle} />
    </BoardPressable>
  )

  return (
    <View
      testID={`pokemon-sheet-seat-${seatNumber}`}
      accessibilityViewIsModal
      aria-modal
      style={[
        StyleSheet.absoluteFill,
        rotatedLayerStyle(rotation, cardWidth, cardHeight),
        themed(compact ? $compactSheet : $sheet),
        { backgroundColor: sheetColor, ...padding },
      ]}
    >
      <View style={[themed($header), { marginLeft: clearance.left, marginRight: clearance.right }]}>
        <Text text={title} weight="bold" size="xs" style={inkStyle} />
        <BoardPressable
          ref={firstControl}
          testID={`pokemon-sheet-done-seat-${seatNumber}`}
          accessibilityRole="button"
          accessibilityLabel={
            editing && changed
              ? translate("board:pokemonSheet.saveAndClose")
              : editing
                ? translate("common:close")
                : translate("common:cancel")
          }
          hitSlop={8}
          onPress={finish}
          style={themed($headerAction)}
        >
          <Text
            tx={editing && changed ? "common:save" : editing ? "common:done" : "common:cancel"}
            weight="medium"
            size="xs"
            style={inkStyle}
          />
        </BoardPressable>
      </View>

      <View style={[themed(compact ? $compactStack : $stack), keypadBeside && $beside]}>
        <View style={[themed(compact ? $compactStack : $stack), $clip]}>
          {showSearch ? (
            <TextField
              ref={searchField}
              testID={`pokemon-search-seat-${seatNumber}`}
              accessibilityLabel={translate("board:pokemonSheet.searchLabel")}
              placeholder={translate("board:pokemonSheet.searchPlaceholder")}
              value={query}
              selection={caretAtEnd(query)}
              autoFocus
              autoCorrect={false}
              maxLength={120}
              returnKeyType="search"
              showSoftInputOnFocus={!onKeypad}
              onChangeText={setQuery}
              onFocus={() => focusField("query")}
              onBlur={() => setTypingInto(undefined)}
              inputWrapperStyle={themed($fieldWrapper)}
            />
          ) : null}

          {resultsShown ? (
            <ScrollView
              testID={`pokemon-results-seat-${seatNumber}`}
              keyboardShouldPersistTaps="handled"
              style={searchFocus ? $body : $results}
              contentContainerStyle={themed($resultsContent)}
            >
              {catalog.busy ? <ActivityIndicator color={ink} /> : null}
              {catalog.error ? <Text text={catalog.error} size="xxs" style={inkStyle} /> : null}
              {hits && results.length === 0 ? (
                <Text tx="board:pokemonSheet.noResults" size="xxs" style={[inkStyle, $dim]} />
              ) : null}
              {results.slice(0, MAX_RESULTS).map(({ detail, ...hit }) => {
                return (
                  <BoardPressable
                    key={hit.cardId}
                    testID={`pokemon-result-${hit.cardId}`}
                    accessibilityRole="button"
                    accessibilityLabel={formatList([hit.name, detail])}
                    accessibilityState={{ busy: picking === hit.cardId }}
                    disabled={picking !== undefined}
                    onPress={() => void pickHit(hit)}
                    style={({ pressed }) => [
                      themed($result),
                      keypadBeside && $resultStacked,
                      button,
                      pressed && $pressed,
                      picking === hit.cardId && $dim,
                    ]}
                  >
                    <Text
                      text={hit.name}
                      size="xs"
                      numberOfLines={1}
                      style={[!keypadBeside && $grow, inkStyle]}
                    />
                    {detail ? (
                      <Text text={detail} size="xxs" numberOfLines={1} style={[inkStyle, $dim]} />
                    ) : null}
                  </BoardPressable>
                )
              })}
              {typeInWithResults ? typeIn : null}
            </ScrollView>
          ) : null}

          {searchFocus ? null : (
            <ScrollView
              testID={`pokemon-sheet-body-seat-${seatNumber}`}
              keyboardShouldPersistTaps="handled"
              style={[$body, resultsShown && $bodyUnderResults]}
              contentContainerStyle={themed(compact ? $compactBodyContent : $bodyContent)}
            >
              {pickError ? <Text text={pickError} size="xxs" style={inkStyle} /> : null}

              {showForm ? (
                <>
                  <View style={themed($row)}>
                    <TextField
                      testID={`pokemon-name-input-seat-${seatNumber}`}
                      accessibilityLabel={translate("board:pokemonSheet.nameLabel")}
                      placeholder={translate("board:pokemonSheet.namePlaceholder")}
                      value={draft.name}
                      selection={caretAtEnd(draft.name)}
                      autoCorrect={false}
                      maxLength={100}
                      showSoftInputOnFocus={!onKeypad}
                      onChangeText={setName}
                      onFocus={() => focusField("name")}
                      onBlur={() => setTypingInto(undefined)}
                      containerStyle={$grow}
                      inputWrapperStyle={themed($fieldWrapper)}
                    />
                    {keypadBeside ? null : hpAndLookup}
                  </View>
                  {keypadBeside ? <View style={themed($row)}>{hpAndLookup}</View> : null}
                  {editError ? (
                    <Text
                      testID={`pokemon-edit-error-seat-${seatNumber}`}
                      accessibilityRole="alert"
                      text={editError}
                      size="xxs"
                      style={inkStyle}
                    />
                  ) : null}
                  {!catalog.available ? (
                    <Text
                      tx="board:pokemonSheet.catalogOffline"
                      size="xxs"
                      style={[inkStyle, $dim]}
                    />
                  ) : null}

                  {/* why: beside the keypad the form is a third of the seat, too narrow for the label, three choices and Place in one row. */}
                  {narrowForm ? prizesLabel : null}
                  <View style={themed($row)}>
                    {narrowForm ? null : prizesLabel}
                    {PRIZE_CHOICES.map((count) => {
                      const selected = draft.prizes === count
                      return (
                        <BoardPressable
                          key={count}
                          testID={`pokemon-prizes-${count}-seat-${seatNumber}`}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected }}
                          accessibilityLabel={translate("board:pokemonSheet.worth", { count })}
                          onPress={() =>
                            setDraft((current) => ({
                              ...current,
                              prizes: count,
                              prizesChosen: true,
                            }))
                          }
                          style={[
                            themed($prizeChoice),
                            button,
                            selected && { backgroundColor: ink },
                          ]}
                        >
                          <Text
                            text={count}
                            size="xs"
                            weight="bold"
                            style={selected ? onInk : inkStyle}
                          />
                        </BoardPressable>
                      )
                    })}
                    {narrowForm ? null : placeButton}
                  </View>
                  {narrowForm ? placeButton : null}
                </>
              ) : (
                typeIn
              )}

              {editing ? (
                <>
                  <View style={themed($damageReadout)}>
                    <Text
                      testID={`pokemon-sheet-damage-seat-${seatNumber}`}
                      text={editing.damage}
                      accessibilityLiveRegion="polite"
                      accessibilityLabel={
                        cardless
                          ? translate("board:pokemon.damageOn", {
                              name: pokemonName(editing),
                              damage: editing.damage,
                            })
                          : translate("board:pokemonSheet.damageLabel", {
                              name: pokemonName(editing),
                              damage: editing.damage,
                              remaining: remainingHp(editing),
                            })
                      }
                      style={[themed(compact ? $compactBig : $big), inkStyle]}
                    />
                    <Text
                      text={
                        cardless
                          ? translate("board:pokemon.damageCounted")
                          : translate("board:pokemonSheet.damageCaption", {
                              remaining: remainingHp(editing),
                            })
                      }
                      size="xxs"
                      style={[inkStyle, $dim]}
                    />
                  </View>
                  <View style={themed($row)}>
                    {DAMAGE_STEPS.map((step) => (
                      <BoardPressable
                        key={step}
                        testID={`pokemon-sheet-step-${step * damageStep}-seat-${seatNumber}`}
                        accessibilityRole="button"
                        accessibilityLabel={translate(
                          step > 0
                            ? "board:pokemonSheet.addDamage"
                            : "board:pokemonSheet.healDamage",
                          { amount: Math.abs(step * damageStep) },
                        )}
                        onPress={() => onDamage(editing.id, step * damageStep)}
                        style={({ pressed }) => [themed($step), button, pressed && $pressed]}
                      >
                        <Text
                          text={stepLabel(step)}
                          size={compact ? "xs" : "sm"}
                          weight="bold"
                          style={inkStyle}
                        />
                      </BoardPressable>
                    ))}
                  </View>
                  {mode.slot === "active"
                    ? (turnedConditions
                        ? [ROTATION_CONDITIONS, STACKED_CONDITIONS]
                        : [STACKED_CONDITIONS]
                      ).map((conditions) => (
                        <View key={conditions[0]} style={themed($row)}>
                          {conditions.map((condition) => {
                            const on = editing[condition] === true
                            return (
                              <BoardPressable
                                key={condition}
                                testID={`pokemon-sheet-${condition}-seat-${seatNumber}`}
                                accessibilityRole="checkbox"
                                accessibilityState={{ checked: on }}
                                onPress={() => onCondition(editing.id, condition, !on)}
                                style={[themed($action), button, on && { backgroundColor: ink }]}
                              >
                                <Text
                                  tx={`board:pokemon.condition.${condition}`}
                                  size="xxs"
                                  weight="medium"
                                  style={on ? onInk : inkStyle}
                                />
                              </BoardPressable>
                            )
                          })}
                        </View>
                      ))
                    : null}
                  <View style={themed($row)}>
                    {mode.slot === "bench" ? (
                      <BoardPressable
                        testID={`pokemon-sheet-active-seat-${seatNumber}`}
                        accessibilityRole="button"
                        accessibilityLabel={translate("board:pokemonSheet.makeActiveLabel", {
                          name: pokemonName(editing),
                        })}
                        onPress={() => onMakeActive(editing.id)}
                        style={[themed($action), button]}
                      >
                        <Text
                          tx="board:pokemon.switch.makeActive"
                          size="xxs"
                          weight="medium"
                          style={inkStyle}
                        />
                      </BoardPressable>
                    ) : null}
                    <BoardPressable
                      testID={`pokemon-sheet-ko-seat-${seatNumber}`}
                      accessibilityRole="button"
                      accessibilityLabel={translate("board:pokemonSheet.knockedOutLabel", {
                        name: pokemonName(editing),
                      })}
                      onPress={() => onKnockOut(editing.id)}
                      style={[themed($action), button]}
                    >
                      <Text
                        tx="board:pokemonSheet.knockedOut"
                        size="xxs"
                        weight="medium"
                        style={inkStyle}
                      />
                    </BoardPressable>
                    <BoardPressable
                      testID={`pokemon-sheet-remove-seat-${seatNumber}`}
                      accessibilityRole="button"
                      accessibilityLabel={translate("board:pokemonSheet.removeLabel", {
                        name: pokemonName(editing),
                      })}
                      onPress={() => onRemove(editing.id)}
                      style={[themed($action), button]}
                    >
                      <Text tx="common:remove" size="xxs" weight="medium" style={inkStyle} />
                    </BoardPressable>
                  </View>
                </>
              ) : null}
            </ScrollView>
          )}
        </View>
        {keypadField ? (
          <View style={keypadBeside ? $keypadBeside : undefined}>
            <PokemonKeypad
              seatNumber={seatNumber}
              ink={ink}
              digitsOnly={keypadField === "hp"}
              capitalize={fieldValue(keypadField) === ""}
              compact={compactKeypad}
              onType={(text) => editField((value) => value + text)}
              onDelete={() => editField((value) => value.slice(0, -1))}
              onDone={() => Keyboard.dismiss()}
            />
          </View>
        ) : null}
      </View>
    </View>
  )
}

const $grow: ViewStyle = { flex: 1, minWidth: 0 }
const $body: ViewStyle = { flex: 1 }
const $results: ViewStyle = { flexGrow: 0, flexShrink: 1, maxHeight: "50%" }
// why: a sideways seat is short, and without a floor the results squeeze the body to a sliver.
const $bodyUnderResults: ViewStyle = { minHeight: 56 }
// why: when the form outgrows the space above the keypad, it scrolls instead of showing through the translucent keys.
const $clip: ViewStyle = { overflow: "hidden" }
const $beside: ViewStyle = { flexDirection: "row" }
// why: beside the keypad the column is too narrow for name and printing on one line.
const $resultStacked: ViewStyle = {
  flexDirection: "column",
  alignItems: "flex-start",
  justifyContent: "center",
  gap: 0,
  paddingVertical: 2,
}
const $keypadBeside: ViewStyle = { flex: 2, justifyContent: "flex-end" }
const $dim: TextStyle = { opacity: 0.75 }
const $pressed: ViewStyle = { opacity: 0.7 }
const $disabled: ViewStyle = { opacity: 0.4 }
const $hpField: ViewStyle = { width: 60 }
// why: an input keeps its intrinsic width inside the row unless told it may shrink, which hid the typed HP.
const $hpInput: TextStyle = { textAlign: "center", minWidth: 0 }

const $sheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs, zIndex: 20 })
const $stack: ThemedStyle<ViewStyle> = ({ spacing }) => ({ flex: 1, minWidth: 0, gap: spacing.xs })
const $compactStack: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flex: 1,
  minWidth: 0,
  gap: spacing.xxs,
})
const $compactSheet: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs, zIndex: 20 })
const $header: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
  gap: spacing.xs,
  minHeight: HEADER_HEIGHT,
})
const $headerAction: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingHorizontal: spacing.xs,
  paddingVertical: spacing.xxs,
})
const $row: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xxs + 2,
})
const $fieldWrapper: ThemedStyle<ViewStyle> = () => ({ borderRadius: radius.lg })
const $ghost: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  minHeight: 40,
  borderRadius: radius.lg,
  borderWidth: 1.5,
  paddingHorizontal: spacing.xs,
  justifyContent: "center",
})
const $bodyContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xs })
const $compactBodyContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $resultsContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({ gap: spacing.xxs })
const $result: ThemedStyle<ViewStyle> = ({ spacing, radius }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.xs,
  minHeight: 40,
  borderRadius: radius.lg,
  paddingHorizontal: spacing.sm,
})
const $prizeChoice: ThemedStyle<ViewStyle> = () => ({
  width: 36,
  height: 36,
  borderRadius: radius.lg,
  alignItems: "center",
  justifyContent: "center",
})
const $primary: ThemedStyle<ViewStyle> = () => ({
  minHeight: 36,
  borderRadius: radius.lg,
  alignItems: "center",
  justifyContent: "center",
})
const $damageReadout: ThemedStyle<ViewStyle> = () => ({ alignItems: "center" })
const $big: ThemedStyle<TextStyle> = () => ({
  fontSize: 52,
  lineHeight: 56,
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
})
const $compactBig: ThemedStyle<TextStyle> = () => ({
  fontSize: 34,
  lineHeight: 38,
  fontWeight: "700",
  fontVariant: ["tabular-nums"],
})
const $step: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  minHeight: 44,
  borderRadius: radius.lg,
  alignItems: "center",
  justifyContent: "center",
})
const $action: ThemedStyle<ViewStyle> = () => ({
  flex: 1,
  minHeight: 40,
  borderRadius: radius.lg,
  alignItems: "center",
  justifyContent: "center",
})
