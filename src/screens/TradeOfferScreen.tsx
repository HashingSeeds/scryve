import { useCallback, useDeferredValue, useMemo, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Modal, ScrollView, TouchableOpacity, View } from "react-native"
import type { ImageStyle, ViewStyle } from "react-native"
import { useMutation } from "convex/react"
import QRCode from "react-native-qrcode-svg"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { CardImage } from "@/components/CardImage"
import { ChoiceButton } from "@/components/ChoiceButton"
import { Header, HeaderBack } from "@/components/Header"
import { List } from "@/components/List"
import { Screen } from "@/components/Screen"
import { SegmentedControl } from "@/components/SegmentedControl"
import { SelectBox } from "@/components/SelectBox"
import { Sheet } from "@/components/Sheet"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import type { CloudAccess } from "@/features/auth/CloudScreen"
import { listCardPrintings } from "@/features/collection/cardPricing"
import { useCatalogSync } from "@/features/collection/catalogSync"
import { useCollectionRevision } from "@/features/collection/collectionStore"
import {
  systemCommerceCapabilities,
  type CollectionGame,
} from "@/features/collection/systemCapabilities"
import { searchCardNames, type CardNameIndex } from "@/features/decks/cardNameMatch"
import { useCatalogNameIndex } from "@/features/decks/useCardNameIndex"
import { gameName } from "@/features/game/playSystems"
import { tradeUrl } from "@/features/trades/shareTrade"
import {
  chosenPlaces,
  finishLabel,
  loadTradeDraft,
  offeredCards,
  offeredWants,
  pricesInFinish,
  saveTradeDraft,
  tradePlaces,
  type TradeDraft,
} from "@/features/trades/tradeOffer"
import { readWants, writeWants, type WantLine } from "@/features/trades/tradeWants"
import { formatCopies, formatCurrency, formatDate, joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { convexErrorMessage } from "@/utils/convexError"
import { shareLink } from "@/utils/shareLink"

import { api } from "../../convex/_generated/api"
import type { CardFinish } from "../../convex/lib/cardPricing"
import { MAX_TRADE_OFFER_CARDS, MAX_TRADE_OFFER_WANTS } from "../../convex/lib/tradeOffers"

const SEARCH_RESULTS = 40
const ANY = "any"

type CardLine = Extract<WantLine, { kind: "card" }>

export function TradeOfferScreen({
  game,
  access,
  onBack,
}: {
  game: CollectionGame
  access: CloudAccess
  onBack: () => void
}) {
  const { themed, theme } = useAppTheme()
  const { printingsAndPrices: supported, wantsExample } = systemCommerceCapabilities(game)
  const publish = useMutation(api.tradeOffers.publish)
  const collection = useCollectionRevision()
  const catalog = useCatalogSync(game, supported)
  const nameIndex = useCatalogNameIndex("listPrintingNames", game, catalog.version, supported)
  const [draft, setDraft] = useState(() => loadTradeDraft(game))
  const latestDraft = useRef(draft)
  const [searching, setSearching] = useState<string>()
  const [editing, setEditing] = useState<number>()
  const [shared, setShared] = useState<{ url: string; expiresAt: number }>()
  const [sheetOpen, setSheetOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [copied, setCopied] = useState(false)

  const readLines = useCallback(
    (wants: string) => readWants(wants, (name) => listCardPrintings(game, { name })),
    [game],
  )
  const text = useDeferredValue(draft.text)
  const lines = useMemo(() => {
    void catalog.version
    return supported ? readLines(text) : []
  }, [catalog.version, readLines, supported, text])
  const places = useMemo(() => {
    void collection
    void catalog.version
    return tradePlaces(game)
  }, [catalog.version, collection, game])
  const chosen = chosenPlaces(places, draft)
  const wantCount = lines.filter(({ kind }) => kind === "card").length

  function change(next: Partial<TradeDraft>) {
    const changed = { ...latestDraft.current, ...next }
    latestDraft.current = changed
    setDraft(changed)
    saveTradeDraft(game, changed)
    setError(undefined)
  }

  function togglePlace(id: string) {
    const ids = chosenPlaces(places, latestDraft.current).map((place) => place.id)
    change({ places: ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id] })
  }

  const changeLines = (edit: (current: readonly WantLine[]) => readonly WantLine[]) =>
    change({ text: writeWants(edit(readLines(latestDraft.current.text))) })
  const changeWant = (index: number, want: Partial<CardLine["want"]>) =>
    changeLines((current) =>
      current.map((line, at) =>
        at === index && line.kind === "card" ? { ...line, want: { ...line.want, ...want } } : line,
      ),
    )

  const toggleSearched = (name: string, replacing: string | undefined) =>
    changeLines((current) => {
      const at = current.findIndex((line) => line.kind === "card" && line.want.name === name)
      if (at >= 0) return current.filter((_, index) => index !== at)
      const added: WantLine = { kind: "card", want: { name, quantity: 1 }, printings: [] }
      const missing = current.findIndex(
        (line) => line.kind === "unknown" && line.text === replacing,
      )
      return missing >= 0
        ? current.map((line, index) => (index === missing ? added : line))
        : [...current, added]
    })

  async function share() {
    if (lines.some(({ kind }) => kind === "unknown"))
      return setError(translate("decks:tradeOffer.unknownCards"))
    if (!access.ready) return access.request()
    setBusy(true)
    setError(undefined)
    setCopied(false)
    try {
      const { token, expiresAt } = await publish({
        game,
        wants: offeredWants(game, lines),
        cards: offeredCards(
          game,
          chosen.map(({ id }) => id),
        ),
      })
      const url = tradeUrl(token)
      if (!url) throw new Error(translate("decks:tradeOffer.shareFailed"))
      setShared({ url, expiresAt })
      setSheetOpen(true)
    } catch (cause) {
      setError(convexErrorMessage(cause, translate("decks:tradeOffer.shareFailed")))
    } finally {
      setBusy(false)
    }
  }

  async function sendLink() {
    if (!shared) return
    try {
      const sent = await shareLink(
        shared.url,
        translate("decks:tradeOffer.shareMessage", { url: shared.url }),
      )
      setCopied(sent === "copied")
    } catch {
      setSheetOpen(false)
      setError(translate("decks:tradeOffer.shareFailed"))
    }
  }

  const edited = editing === undefined ? undefined : lines[editing]
  const tooManyWants = lines.length > MAX_TRADE_OFFER_WANTS

  return (
    <Screen
      preset="fixed"
      safeAreaEdges={["bottom"]}
      backgroundColor={theme.colors.surface}
      contentContainerStyle={$screen}
    >
      <Header
        titleTx="decks:tradeOffer.newTitle"
        backgroundColor={theme.colors.surface}
        LeftActionComponent={<HeaderBack fallback="connected/decks/index" onPress={onBack} />}
      />
      {!supported ? (
        <Text
          size="sm"
          tone="dim"
          style={themed($column)}
          text={translate("decks:collection.tradeUnavailable", { game: gameName(game) })}
        />
      ) : (
        <>
          <ScrollView
            style={$fill}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={themed($column)}
          >
            <View style={$heading}>
              <Text preset="subheading" tx="decks:tradeOffer.lookingFor" />
              <TextAction
                testID="trade-search-cards"
                tx="decks:tradeOffer.searchCards"
                onPress={() => setSearching("")}
              />
            </View>
            <TextField
              testID="trade-wants-input"
              multiline
              value={draft.text}
              onChangeText={(next) => change({ text: next })}
              placeholder={wantsExample ?? translate("decks:collection.searchCatalogPlaceholder")}
              accessibilityLabel={translate("decks:tradeOffer.lookingFor")}
              autoCorrect={false}
            />
            {catalog.printingsSyncing && lines.some(({ kind }) => kind === "unknown") ? (
              <Text size="xs" tone="dim" tx="decks:tradeOffer.loadingCards" />
            ) : null}
            {lines.slice(0, MAX_TRADE_OFFER_WANTS).map((line, index) => (
              <WantRow
                key={`${index}:${line.kind === "card" ? line.want.name : line.text}`}
                game={game}
                line={line}
                disabled={text !== draft.text}
                onPress={() => (line.kind === "card" ? setEditing(index) : setSearching(line.text))}
              />
            ))}
            {tooManyWants ? (
              <AlertNote
                text={translate("decks:tradeOffer.tooManyWants", { count: MAX_TRADE_OFFER_WANTS })}
              />
            ) : null}

            <Text
              preset="subheading"
              tx="decks:tradeOffer.forTrade"
              style={themed($secondHeading)}
            />
            {places.length === 0 ? (
              <Text size="sm" tone="dim" tx="decks:tradeOffer.emptyCollection" />
            ) : null}
            {places.map((place) => {
              const selected = chosen.includes(place)
              return (
                <TouchableOpacity
                  key={place.id}
                  testID={`trade-place-${place.id || "unsorted"}`}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  style={themed($row)}
                  onPress={() => togglePlace(place.id)}
                >
                  <View style={$fill}>
                    <Text size="sm" weight="medium" numberOfLines={1} text={place.name} />
                    <Text
                      size="meta"
                      tone="dim"
                      text={joinParts([
                        translate("decks:tradeOffer.cards", { count: place.cards }),
                        place.cents > 0 ? formatCurrency(place.cents, "USD") : "",
                      ])}
                    />
                  </View>
                  <SelectBox selected={selected} />
                </TouchableOpacity>
              )
            })}
            {chosen.reduce((sum, { entries }) => sum + entries, 0) > MAX_TRADE_OFFER_CARDS ? (
              <AlertNote
                tone="info"
                text={translate("decks:tradeOffer.mostValuable", { count: MAX_TRADE_OFFER_CARDS })}
              />
            ) : null}
          </ScrollView>
          <BottomActionBar>
            {error ? <AlertNote text={error} /> : null}
            <Button
              testID="trade-share"
              preset="primary"
              tx="decks:tradeOffer.share"
              disabled={
                busy ||
                access.loading ||
                tooManyWants ||
                text !== draft.text ||
                (wantCount === 0 && chosen.length === 0)
              }
              onPress={() => void share()}
            />
          </BottomActionBar>
        </>
      )}

      {searching !== undefined ? (
        <CardSearchModal
          nameIndex={nameIndex}
          startsWith={searching}
          added={new Set(lines.flatMap((line) => (line.kind === "card" ? [line.want.name] : [])))}
          onToggle={(name) => toggleSearched(name, searching)}
          onClose={() => setSearching(undefined)}
        />
      ) : null}
      {editing !== undefined && edited?.kind === "card" ? (
        <WantModal
          game={game}
          line={edited}
          onChange={(want) => changeWant(editing, want)}
          onRemove={() => {
            setEditing(undefined)
            changeLines((current) => current.filter((_, index) => index !== editing))
          }}
          onClose={() => setEditing(undefined)}
        />
      ) : null}
      <Sheet visible={sheetOpen} testID="trade-share-sheet" onClose={() => setSheetOpen(false)}>
        {shared ? (
          <>
            <Text preset="subheading" tx="decks:tradeOffer.scanToOpen" style={$centered} />
            <View style={themed($qr)}>
              <QRCode value={shared.url} size={200} quietZone={8} ecl="M" />
            </View>
            <Text
              size="xs"
              tone="dim"
              style={$centered}
              text={translate("decks:tradeOffer.expires", {
                date: formatDate(shared.expiresAt, { month: "long", day: "numeric" }),
              })}
            />
            <Button
              testID="trade-send-link"
              preset="primary"
              tx={copied ? "decks:shared.linkCopied" : "decks:tradeOffer.sendLink"}
              onPress={() => void sendLink()}
            />
          </>
        ) : null}
      </Sheet>
    </Screen>
  )
}

function WantRow({
  game,
  line,
  disabled,
  onPress,
}: {
  game: string
  line: WantLine
  disabled: boolean
  onPress: () => void
}) {
  const { themed, theme } = useAppTheme()
  const card = line.kind === "card" ? line : undefined
  const printing = card
    ? (card.printings.find(({ setCode }) => setCode.toLowerCase() === card.want.setCode) ??
      card.printings[0])
    : undefined
  return (
    <TouchableOpacity
      testID="trade-want-row"
      disabled={disabled}
      accessibilityRole="button"
      style={themed($row)}
      onPress={onPress}
    >
      {card ? (
        <CardImage
          game={game}
          source={printing?.smallImageUrl ?? printing?.imageUrl}
          compact
          style={$thumb}
          accessibilityLabel={card.want.name}
        />
      ) : (
        <View style={[$thumb, { backgroundColor: theme.colors.field }]} />
      )}
      <View style={$fill}>
        <Text
          size="sm"
          weight="medium"
          numberOfLines={1}
          text={line.kind === "card" ? line.want.name : line.text}
        />
        <Text
          size="meta"
          style={{ color: card ? theme.colors.textDim : theme.colors.brandText }}
          numberOfLines={1}
          text={
            card
              ? joinParts([
                  card.want.quantity > 1 ? formatCopies(card.want.quantity) : "",
                  card.want.setCode?.toUpperCase() ?? translate("decks:tradeOffer.anyPrinting"),
                  finishLabel(card.want.finish) || translate("decks:tradeOffer.anyFinish"),
                ])
              : translate("decks:tradeOffer.searchForCard")
          }
        />
      </View>
    </TouchableOpacity>
  )
}

function FullModal({
  title,
  action,
  onClose,
  children,
}: {
  title: string
  action?: { label: string; onPress: () => void }
  onClose: () => void
  children: ReactNode
}) {
  const { theme } = useAppTheme()
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <Screen
        preset="fixed"
        safeAreaEdges={["bottom"]}
        backgroundColor={theme.colors.background}
        contentContainerStyle={$screen}
        header={{
          title,
          leftTx: "common:done",
          onLeftPress: onClose,
          rightText: action?.label,
          onRightPress: action?.onPress,
          backgroundColor: theme.colors.background,
        }}
      >
        {children}
      </Screen>
    </Modal>
  )
}

function CardSearchModal({
  nameIndex,
  startsWith,
  added,
  onToggle,
  onClose,
}: {
  nameIndex: CardNameIndex | undefined
  startsWith: string
  added: ReadonlySet<string>
  onToggle: (name: string) => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const [query, setQuery] = useState(startsWith)
  const typed = useDeferredValue(query)
  const names = useMemo(
    () =>
      nameIndex && typed.trim().length > 1
        ? searchCardNames(nameIndex, typed, SEARCH_RESULTS)
        : undefined,
    [nameIndex, typed],
  )
  return (
    <FullModal title={translate("decks:tradeOffer.searchCards")} onClose={onClose}>
      <View style={themed($column)}>
        <TextField
          testID="trade-card-search"
          value={query}
          onChangeText={setQuery}
          placeholderTx="decks:collection.searchCatalogPlaceholder"
          autoFocus
          autoCorrect={false}
          clearable
        />
      </View>
      <List
        style={$results}
        data={names ?? []}
        extraData={added}
        keyExtractor={(name) => name}
        estimatedItemSize={52}
        contentContainerStyle={themed($listContent)}
        ListEmptyComponent={
          names || !nameIndex ? (
            <Text
              tone="dim"
              tx={names ? "decks:cardSearch.noResults" : "decks:tradeOffer.loadingCards"}
            />
          ) : null
        }
        renderItem={({ item: name }) => {
          const selected = added.has(name)
          return (
            <TouchableOpacity
              testID={`trade-search-result-${name}`}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              style={themed($row)}
              onPress={() => onToggle(name)}
            >
              <Text size="sm" weight="medium" numberOfLines={1} style={$fill} text={name} />
              <SelectBox selected={selected} />
            </TouchableOpacity>
          )
        }}
      />
    </FullModal>
  )
}

function WantModal({
  game,
  line,
  onChange,
  onRemove,
  onClose,
}: {
  game: string
  line: CardLine
  onChange: (want: Partial<CardLine["want"]>) => void
  onRemove: () => void
  onClose: () => void
}) {
  const { themed } = useAppTheme()
  const { want, printings } = line
  const inSet = printings.filter(
    ({ setCode }) => !want.setCode || setCode.toLowerCase() === want.setCode,
  )
  const finishes = systemCommerceCapabilities(game).finishes.filter(
    (finish) =>
      finish === want.finish || inSet.some((printing) => printing.finishes.includes(finish)),
  )
  const inFinish = useMemo(
    () => printings.filter(({ finishes }) => !want.finish || finishes.includes(want.finish)),
    [printings, want.finish],
  )
  const sets = useMemo(() => {
    const prices = new Map(
      pricesInFinish(game, inFinish, want.finish).map(({ printing, cents }) => [
        printing.printingId,
        cents,
      ]),
    )
    const bySet = new Map<string, { code: string; name: string; cents?: number }>()
    for (const { printingId, setCode, setName } of inFinish) {
      const code = setCode.toLowerCase()
      const cents = prices.get(printingId)
      const seen = bySet.get(code)
      if (!seen) bySet.set(code, { code, name: setName ?? setCode.toUpperCase(), cents })
      else if (cents !== undefined) seen.cents = Math.min(seen.cents ?? cents, cents)
    }
    return [...bySet.values()]
  }, [game, inFinish, want.finish])
  return (
    <FullModal
      title={want.name}
      action={{ label: translate("common:remove"), onPress: onRemove }}
      onClose={onClose}
    >
      {finishes.length > 1 || want.finish ? (
        <View style={themed($column)}>
          <SegmentedControl
            testID="trade-want-finish"
            segments={[
              { id: ANY, label: translate("decks:tradeOffer.anyFinish") },
              ...finishes.map((finish) => ({ id: finish, label: finishLabel(finish) })),
            ]}
            selectedId={want.finish ?? ANY}
            onSelect={(id) => onChange({ finish: id === ANY ? undefined : (id as CardFinish) })}
          />
        </View>
      ) : null}
      <List
        style={$results}
        data={[undefined, ...sets]}
        extraData={want.setCode}
        keyExtractor={(set) => set?.code ?? ANY}
        estimatedItemSize={60}
        contentContainerStyle={themed($listContent)}
        renderItem={({ item: set }) => (
          <ChoiceButton
            accessibilityRole="radio"
            style={themed($choice)}
            selected={want.setCode === set?.code}
            text={set?.name ?? translate("decks:tradeOffer.anyPrinting")}
            detail={
              set
                ? joinParts([
                    set.code.toUpperCase(),
                    set.cents === undefined ? "" : formatCurrency(set.cents, "USD"),
                  ])
                : undefined
            }
            onPress={() => onChange({ setCode: set?.code })}
          />
        )}
      />
    </FullModal>
  )
}

const $screen: ViewStyle = { flex: 1, width: "100%", justifyContent: "flex-start" }
const $fill: ViewStyle = { flex: 1 }
const $results: ViewStyle = { flex: 1, minHeight: 0 }
const $column: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  width: "100%",
  maxWidth: 720,
  alignSelf: "center",
  paddingHorizontal: spacing.md,
  paddingBottom: spacing.md,
})
const $listContent: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.md,
})
const $heading: ViewStyle = {
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
}
const $secondHeading: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginTop: spacing.lg })
const $row: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  minHeight: 62,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $choice: ThemedStyle<ViewStyle> = ({ spacing }) => ({ marginBottom: spacing.xs })
const $thumb: ImageStyle & ViewStyle = { width: 32, height: 45 }
const $centered = { textAlign: "center" } as const
const $qr: ThemedStyle<ViewStyle> = ({ radius }) => ({
  alignSelf: "center",
  padding: 4,
  borderRadius: radius.xl,
  backgroundColor: "#FFFFFF",
})
