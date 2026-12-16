import { useCallback, useEffect, useMemo, useState } from "react"
import { Platform, ScrollView, StyleSheet, View } from "react-native"
import { isAvailable, prepareBuiltInModel, sendMessage } from "expo-ai-kit"
import { Redirect, useLocalSearchParams } from "expo-router"

import { Button } from "@/components/Button"
import { Screen } from "@/components/Screen"
import { Text } from "@/components/Text"
import { TextField } from "@/components/TextField"
import {
  answerRulesQuestion,
  runHeldoutEval,
  type HeldoutEvalRow,
  type HeldoutQuery,
  type RulesAnswer,
} from "@/features/assistant/onDeviceAI"
import { ensureCardRulings } from "@/features/rules/cardRulings"
import { GAME_RULES, RULES_TEXT_IN_APP } from "@/features/rules/gameRules"
import { useComprehensiveRules } from "@/features/rules/rulesSource"
import { useAppTheme } from "@/theme/context"

// why: dev-only spike route bundles the heldout queries; load on demand instead when the spike lands for real.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const HELDOUT = require("../../../scripts/rules-search/mtg.heldout.json") as HeldoutQuery[]

const complete = (messages: readonly { role: "system" | "user"; content: string }[]) =>
  sendMessage([...messages]).then(({ text }) => text)

export default function DevAiRoute() {
  if (!__DEV__ || Platform.OS === "web" || !RULES_TEXT_IN_APP) return <Redirect href="/" />
  return <DevAiScreen />
}

function DevAiScreen() {
  const params = useLocalSearchParams<{ eval?: string | string[] }>()
  const { colors } = useAppTheme().theme
  const { rules } = useComprehensiveRules(GAME_RULES.mtg)
  const [available, setAvailable] = useState<boolean>()
  const [preparing, setPreparing] = useState(false)
  const [error, setError] = useState<string>()
  const [question, setQuestion] = useState("")
  const [asked, setAsked] = useState<RulesAnswer>()
  const [rows, setRows] = useState<HeldoutEvalRow[]>()
  const [running, setRunning] = useState(false)

  const prepare = useCallback(async () => {
    setPreparing(true)
    setError(undefined)
    try {
      const ready = await isAvailable()
      setAvailable(ready)
      if (ready) await prepareBuiltInModel()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setPreparing(false)
    }
  }, [])

  const ask = useCallback(
    async (text: string, searchQuery?: string) => {
      if (!rules) throw new Error("rules not ready")
      await ensureCardRulings("mtg").catch(() => {})
      return answerRulesQuestion({ rules, question: text, searchQuery, complete })
    },
    [rules],
  )

  const runEval = useCallback(
    async (count: number) => {
      if (!rules || running) return
      setRunning(true)
      setError(undefined)
      setRows(undefined)
      try {
        await ensureCardRulings("mtg").catch(() => {})
        await prepareBuiltInModel()
        const evaluated = await runHeldoutEval({ queries: HELDOUT.slice(0, count), ask })
        for (const row of evaluated) {
          console.info(
            `scryve-ai-eval ${JSON.stringify({
              query: row.query,
              retrievalHit: row.retrievalHit,
              cited: row.cited,
              latencyMs: row.latencyMs,
              ...(row.error ? { error: row.error } : {}),
            })}`,
          )
        }
        setRows(evaluated)
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure))
      } finally {
        setRunning(false)
      }
    },
    [rules, running, ask],
  )

  const evalCount = useMemo(() => {
    const raw = Array.isArray(params.eval) ? params.eval.at(-1) : params.eval
    const parsed = Number(raw)
    return Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, HELDOUT.length) : undefined
  }, [params.eval])

  useEffect(() => {
    if (evalCount && !running) void runEval(evalCount)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per deep-link param
  }, [evalCount])

  const summary = useMemo(() => {
    if (!rows?.length) return undefined
    const latencies = rows.map((row) => row.latencyMs).sort((a, b) => a - b)
    const at = (p: number) => latencies[Math.floor(p * (latencies.length - 1))]
    return {
      n: rows.length,
      retrieval: rows.filter((row) => row.retrievalHit).length,
      cited: rows.filter((row) => row.cited).length,
      p50: at(0.5),
      p90: at(0.9),
    }
  }, [rows])

  return (
    <Screen preset="scroll" safeAreaEdges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text text="On-device AI spike" preset="heading" style={styles.title} />
        <Text
          text={`available: ${available === undefined ? "unknown" : String(available)}${preparing ? " (preparing)" : ""}`}
        />
        <Button text="Prepare model" onPress={() => void prepare()} disabled={preparing} />
        {error ? <Text text={error} style={{ color: colors.error }} /> : null}

        <Text text="Playground" style={styles.section} />
        <TextField
          placeholder="Ask a rules question"
          value={question}
          onChangeText={setQuestion}
          multiline
        />
        <Button
          text="Ask"
          disabled={!question.trim() || !rules}
          onPress={() => {
            setAsked(undefined)
            void ask(question.trim())
              .then(setAsked)
              .catch((failure: unknown) =>
                setError(failure instanceof Error ? failure.message : String(failure)),
              )
          }}
        />
        {asked ? (
          <View>
            <Text
              text={`${(asked.latencyMs / 1000).toFixed(1)}s · cited: ${asked.citations.join(", ") || "none"}`}
              style={styles.section}
            />
            <Text text={asked.answer} />
          </View>
        ) : null}

        <Text text="Heldout eval" style={styles.section} />
        <View style={styles.row}>
          {[20, 40, 80].map((count) => (
            <Button
              key={count}
              text={`Run ${count}`}
              disabled={running || !rules}
              onPress={() => void runEval(count)}
            />
          ))}
        </View>
        {running ? <Text text="running…" /> : null}
        {summary ? (
          <Text
            text={`n=${summary.n} retrieval=${summary.retrieval} cited=${summary.cited} p50=${summary.p50}ms p90=${summary.p90}ms`}
            style={styles.section}
          />
        ) : null}
        {rows?.map((row, index) => (
          <Text
            key={index}
            text={`${row.cited ? "✓" : row.retrievalHit ? "~" : "✗"} ${row.query} (${row.expected.join(" ")})`}
          />
        ))}
      </ScrollView>
    </Screen>
  )
}

const styles = StyleSheet.create({
  container: { gap: 12, padding: 16 },
  row: { flexDirection: "row", gap: 8 },
  section: { fontWeight: "600", marginTop: 8 },
  title: { fontSize: 18, fontWeight: "700" },
})
