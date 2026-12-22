import { useMemo, useState, type ReactNode } from "react"
import { View } from "react-native"
import type { TextStyle, ViewStyle } from "react-native"

import { AlertNote } from "@/components/AlertNote"
import { BottomActionBar } from "@/components/BottomActionBar"
import { Button } from "@/components/Button"
import { Header, HeaderBack } from "@/components/Header"
import { List } from "@/components/List"
import { SectionHeader } from "@/components/NumberLane"
import { Text } from "@/components/Text"
import { TextAction } from "@/components/TextAction"
import { TextField } from "@/components/TextField"
import { LocalGameRepository } from "@/features/game/localPersistence"
import { formatName, localizedDeckSections } from "@/features/game/playSystems"
import { type TxKeyPath } from "@/i18n"
import { joinParts } from "@/i18n/format"
import { translate } from "@/i18n/translate"
import { useAppTheme } from "@/theme/context"
import type { ThemedStyle } from "@/theme/types"
import { typography } from "@/theme/typography"

import { firstUnambiguousCardName } from "./cardNameMatch"
import { CardSearchScreen } from "./CardSearchScreen"
import { DeckAnalysisSheet, useDeckAnalysis } from "./DeckAnalysisPanel"
import { buildSections } from "./deckBuild"
import { DeckBuildTools } from "./DeckBuildTools"
import { DeckCardListSkeleton, DeckCardRow, DeckCardSectionHeader } from "./DeckCardRow"
import { printingKey, totalQuantity, type DeckCard } from "./deckCards"
import { cardCountLabel, deckNameWarning } from "./deckCopy"
import { canChooseCommander, isCommanderPick } from "./deckDraft"
import { DeckIssues, useDeckIssues } from "./DeckIssues"
import type { GuestDeckPayload } from "./guestDeck"
import { lineCardName, type ImportProblem } from "./importLines"
import { SaveDestination, type SaveDestinationState } from "./SaveDestination"
import { useCardNameIndex } from "./useCardNameIndex"

type Card = GuestDeckPayload["cards"][number]

type ImportRow =
  | { kind: "header"; key: string; board: string; label: string; quantity: number }
  | {
      kind: "card"
      key: string
      board: string
      label: string
      index: number
      card: DeckCard
    }

const IMPORT_ROW_HEIGHT = 68

export function ImportBuild({
  name,
  onNameChange,
  game,
  format,
  cards,
  editable,
  source,
  details,
  progress,
  problems,
  onApplyGuess,
  onRemoveProblem,
  onReplaceProblem,
  onRemoveAllProblems,
  error,
  commanderWarnings,
  undo,
  destination,
  saveTx,
  saveDisabled,
  saving,
  onSave,
  onBack,
  onFocus,
  onAdd,
  onRemove,
  onReplace,
  imageFor,
  children,
}: {
  name: string
  onNameChange: (name: string) => void
  game: string
  format: string
  cards?: DeckCard[]
  editable: boolean
  source?: string
  details?: ReactNode
  progress?: ReactNode
  problems: readonly ImportProblem[]
  onApplyGuess: (problem: ImportProblem, card: string) => Promise<string | undefined>
  onRemoveProblem: (problem: ImportProblem) => void
  onReplaceProblem: (problem: ImportProblem, card: Card) => string | undefined
  onRemoveAllProblems: () => void
  error?: string
  commanderWarnings: string[]
  undo?: { name: string; restore: () => void }
  destination: SaveDestinationState
  saveTx: TxKeyPath
  saveDisabled: boolean
  saving: boolean
  onSave: () => void
  onBack: () => void
  onFocus: (card: DeckCard, sectionLabel: string) => void
  onAdd: (card: Card) => string | undefined
  onRemove: (card: Card) => void
  onReplace?: (previous: Card, next: Card) => string | undefined
  imageFor?: (card: DeckCard) => string | undefined
  children?: ReactNode
}) {
  const { themed, theme } = useAppTheme()
  const [search, setSearch] = useState<{ commander?: boolean; fixing?: ImportProblem }>()
  const [analysisOpen, setAnalysisOpen] = useState(false)
  const [using, setUsing] = useState<string>()
  const [useError, setUseError] = useState<string>()
  const [deviceId] = useState(() => new LocalGameRepository().getDeviceId())
  const shown = cards ?? []
  const analysis = useDeckAnalysis(game, format, editable ? shown : [])
  const issues = useDeckIssues(game, format, editable ? shown : [])
  const [listFinal, setListFinal] = useState(false)
  const waitDetails = Boolean(analysis?.groupByType && analysis.detailsPending)
  if (!listFinal && cards && editable && !waitDetails) setListFinal(true)
  const nameIndex = useCardNameIndex(
    game,
    deviceId,
    problems.some((problem) => problem.kind === "unmatched"),
  )
  const guesses = useMemo(
    () =>
      new Map(
        problems.flatMap((problem) => {
          const guess =
            nameIndex && problem.kind === "unmatched"
              ? firstUnambiguousCardName(nameIndex, [lineCardName(problem.line)])
              : undefined
          return guess ? [[problem.line, guess.name] as const] : []
        }),
      ),
    [nameIndex, problems],
  )
  const deckSections = localizedDeckSections(game, format)
  const chooseCommander =
    editable && canChooseCommander({ game, format }, shown)
      ? () => setSearch({ commander: true })
      : undefined
  const sections = buildSections(
    listFinal ? shown : [],
    deckSections,
    analysis?.groupByType ? (card) => analysis.detailsFor(card)?.typeLine : undefined,
  )
  if (listFinal && chooseCommander && !sections.some((section) => section.board === "commander")) {
    sections.unshift({
      board: "commander",
      label: translate("systems:section.commander"),
      data: [],
      quantity: 0,
    })
  }
  const boardCounts = new Map<string, number>()
  const rows: ImportRow[] = sections.flatMap((section, sectionIndex) => [
    {
      kind: "header",
      key: `header:${sectionIndex}:${section.board}:${section.label}`,
      board: section.board,
      label: section.label,
      quantity: section.quantity,
    },
    ...section.data.map((card, itemIndex): ImportRow => {
      const index = boardCounts.get(section.board) ?? 0
      boardCounts.set(section.board, index + 1)
      return {
        kind: "card",
        key: `card:${sectionIndex}:${printingKey(card)}:${itemIndex}`,
        board: section.board,
        label: section.label,
        index,
        card,
      }
    }),
  ])
  const extraData = useMemo(() => ({ editable, saving, analysis }), [analysis, editable, saving])

  async function applyGuess(problem: ImportProblem, card: string) {
    setUsing(problem.line)
    setUseError(undefined)
    const failure = await onApplyGuess(problem, card)
    setUsing(undefined)
    setUseError(failure)
  }

  return (
    <>
      <View>
        <Header
          titleTx="decks:importBuild.title"
          backgroundColor={theme.colors.surface}
          LeftActionComponent={
            <HeaderBack label={translate("decks:shelf.addDeck")} onPress={onBack} />
          }
        />
        {listFinal ? null : progress}
      </View>
      <List
        testID="import-build"
        style={$flex}
        contentContainerStyle={themed($content)}
        data={rows}
        extraData={extraData}
        keyExtractor={(row) => row.key}
        getItemType={(row) => row.kind}
        estimatedItemSize={IMPORT_ROW_HEIGHT}
        ListHeaderComponent={
          <>
            <View style={themed($title)}>
              {editable ? (
                <TextField
                  testID="deck-name-input"
                  accessibilityLabel={translate("decks:settings.name")}
                  placeholderTx="decks:settings.name"
                  value={name}
                  maxLength={80}
                  helper={deckNameWarning(name)}
                  onChangeText={onNameChange}
                  inputWrapperStyle={$nameWrapper}
                  style={$name}
                />
              ) : (
                <Text testID="deck-name-title" preset="heading" size="xl" text={name} />
              )}
              <Text
                size="xs"
                tone="dim"
                testID="import-build-summary"
                text={joinParts([
                  formatName(game, format),
                  cards ? cardCountLabel(totalQuantity(cards)) : undefined,
                  source,
                ])}
              />
              {details}
            </View>
            <DeckBuildTools
              analysis={listFinal && shown.length > 0 ? analysis?.analysis : undefined}
              analysisPending={!listFinal && analysis !== undefined && (!cards || cards.length > 0)}
              findDisabled={!listFinal}
              onFind={() => setSearch({})}
              onAnalysis={() => setAnalysisOpen(true)}
            />
            {error ? <AlertNote text={error} /> : null}
            {useError ? <AlertNote text={useError} /> : null}
            {!name.trim() ? <AlertNote text={translate("decks:addDeck.nameRequired")} /> : null}
            {problems.length > 1 ? (
              <SectionHeader
                testID="import-problems-header"
                label={translate("decks:importBuild.linesToFix")}
                style={themed($problemsHeader)}
                count={problems.length}
                action={
                  <TextAction
                    testID="import-remove-all-problems"
                    tx="decks:importBuild.removeAll"
                    size="xs"
                    onPress={onRemoveAllProblems}
                  />
                }
              />
            ) : null}
            {problems.map((problem, index) => {
              const guess = guesses.get(problem.line)
              return (
                <View key={`${problem.kind}:${problem.line}`} style={themed($problem)}>
                  <View style={$flex} testID={`import-problem-${index}`}>
                    <Text
                      size="sm"
                      weight="medium"
                      text={
                        guess
                          ? translate("decks:importBuild.didYouMean", { card: guess })
                          : translate(
                              problem.kind === "invalid"
                                ? "decks:importBuild.unreadable"
                                : "decks:importBuild.notFound",
                            )
                      }
                    />
                    <Text
                      size="meta"
                      tone="dim"
                      text={translate("decks:importProblemLine", { line: problem.line })}
                    />
                  </View>
                  {guess ? (
                    <TextAction
                      testID={`import-use-guess-${index}`}
                      accessibilityLabel={translate("decks:importBuild.useItLabel", {
                        card: guess,
                        line: problem.line,
                      })}
                      tx="decks:importBuild.useIt"
                      disabled={!editable || using !== undefined}
                      style={$touch}
                      onPress={() => void applyGuess(problem, guess)}
                    />
                  ) : (
                    <TextAction
                      testID={`import-search-${index}`}
                      accessibilityLabel={translate("decks:importBuild.searchLabel", {
                        line: problem.line,
                      })}
                      tx="decks:importBuild.search"
                      disabled={!editable}
                      style={$touch}
                      onPress={() => setSearch({ fixing: problem })}
                    />
                  )}
                  <TextAction
                    testID={`import-remove-problem-${index}`}
                    accessibilityLabel={translate("decks:importBuild.removeLabel", {
                      line: problem.line,
                    })}
                    tx="common:remove"
                    disabled={using === problem.line}
                    style={$touch}
                    onPress={() => onRemoveProblem(problem)}
                  />
                </View>
              )
            })}
            {listFinal && shown.length > 0 ? (
              <DeckIssues
                game={game}
                issues={issues}
                sectionLabel={(id) =>
                  deckSections.find((section) => section.id === id)?.label ?? id
                }
              />
            ) : null}
            {listFinal ? null : (
              <View>
                <DeckCardListSkeleton
                  sections={deckSections}
                  commanderAction={canChooseCommander({ game, format }, shown)}
                />
              </View>
            )}
          </>
        }
        renderItem={({ item: row }) =>
          row.kind === "header" ? (
            <DeckCardSectionHeader
              label={row.label}
              quantity={row.quantity}
              onChooseCommander={row.board === "commander" ? chooseCommander : undefined}
              disabled={saving}
            />
          ) : (
            <DeckCardRow
              card={row.card}
              game={game}
              format={format}
              editing={editable}
              subtitle={analysis?.detailsFor(row.card)?.typeLine}
              disabled={saving}
              testID={`import-card-${row.board}-${row.index}`}
              imageTestID={`import-card-thumbnail-${row.board}-${row.index}`}
              imageSource={imageFor?.(row.card)}
              onFocus={(card) => onFocus(card, row.label)}
              onIncrement={onAdd}
              onDecrement={onRemove}
            />
          )
        }
      />
      <BottomActionBar style={themed($bar)}>
        {commanderWarnings.map((warning) => (
          <Text key={warning} size="xs" text={warning} />
        ))}
        {undo ? (
          <View style={$row}>
            <Text
              size="xs"
              style={$flex}
              tx="decks:deckView.removed"
              txOptions={{ card: undo.name }}
            />
            <TextAction tx="common:undo" style={$touch} onPress={undo.restore} />
          </View>
        ) : null}
        <SaveDestination destination={destination} />
        <Button
          testID="save-import-button"
          tx={saving ? "decks:saving" : saveTx}
          preset="primary"
          disabled={saveDisabled}
          onPress={onSave}
        />
      </BottomActionBar>
      {children}
      {search ? (
        <CardSearchScreen
          game={game}
          format={format}
          initialSection={search.commander ? "commander" : undefined}
          initialQuery={
            search.fixing?.kind === "unmatched" ? lineCardName(search.fixing.line) : undefined
          }
          commanderCards={shown}
          onClose={() => setSearch(undefined)}
          onRemove={onRemove}
          onReplace={onReplace}
          onAdd={(card) => {
            if (search.fixing) {
              const replaceError = onReplaceProblem(search.fixing, card)
              if (!replaceError) setSearch({})
              return replaceError
            }
            const addError = onAdd(card)
            if (addError) return addError
            if (search.commander && isCommanderPick({ game, format }, card)) setSearch(undefined)
            return undefined
          }}
        />
      ) : null}
      {analysis ? (
        <DeckAnalysisSheet
          visible={analysisOpen}
          analysis={analysis.analysis}
          cards={shown}
          detailsFor={analysis.detailsFor}
          onClose={() => setAnalysisOpen(false)}
          onChooseCommander={chooseCommander}
        />
      ) : null}
    </>
  )
}

const $flex: ViewStyle = { flex: 1 }
const $row: ViewStyle = { flexDirection: "row", alignItems: "center" }
const $touch: ViewStyle = { minHeight: 44, justifyContent: "center" }
// why: LegendList's web build styles a plain div, where paddingHorizontal and alignSelf do nothing.
const $content: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  paddingLeft: spacing.md,
  paddingRight: spacing.md,
  paddingBottom: spacing.lg,
  width: "100%",
  maxWidth: 720,
  marginLeft: "auto",
  marginRight: "auto",
})
const $nameWrapper: ViewStyle = {
  borderWidth: 0,
  backgroundColor: "transparent",
}
const $name: TextStyle = {
  height: 34,
  marginVertical: 0,
  marginHorizontal: 0,
  fontFamily: typography.primary.bold,
  fontSize: 24,
  lineHeight: 34,
}
const $title: ThemedStyle<ViewStyle> = ({ spacing }) => ({
  gap: spacing.xs,
  paddingTop: spacing.sm,
})
const $problemsHeader: ThemedStyle<ViewStyle> = ({ spacing }) => ({ paddingTop: spacing.sm })
const $problem: ThemedStyle<ViewStyle> = ({ colors, spacing }) => ({
  flexDirection: "row",
  alignItems: "center",
  gap: spacing.sm,
  paddingVertical: spacing.xs,
  borderBottomWidth: 1,
  borderBottomColor: colors.separator,
})
const $bar: ThemedStyle<ViewStyle> = ({ colors }) => ({ backgroundColor: colors.surface })
