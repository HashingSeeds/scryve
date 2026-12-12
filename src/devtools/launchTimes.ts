import { Platform } from "react-native"
import { AppMetrics } from "expo-observe"

import { buildEnvironment } from "@/utils/buildEnvironment"

import { recordColdStart } from "./perfMetrics"

const LAUNCH_METRICS = new Set([
  "coldLaunchTime",
  "warmLaunchTime",
  "timeToFirstRender",
  "timeToInteractive",
])

/** why: verify-perf's launch.mjs reads launch times from the log; store builds stay quiet. */
export function logLaunchTimes() {
  if (Platform.OS === "web" || !["development", "preview"].includes(buildEnvironment())) return
  // why: markInteractive saves its metric in the background.
  setTimeout(() => {
    void AppMetrics.getMainSession()
      .getMetrics()
      .then((metrics) => {
        const times = Object.fromEntries(
          metrics
            .filter(({ name }) => LAUNCH_METRICS.has(name))
            .map(({ name, value }) => [name, value]),
        )
        console.info(`scryve-launch ${JSON.stringify(times)}`)
        const ms = (value: unknown) =>
          typeof value === "number" && Number.isFinite(value) ? Math.round(value * 1000) : null
        const cold = ms(times.coldLaunchTime)
        const tti = ms(times.timeToInteractive)
        recordColdStart(
          {
            coldLaunchMs: cold,
            warmLaunchMs: ms(times.warmLaunchTime),
            firstRenderMs: ms(times.timeToFirstRender),
            interactiveMs: cold !== null && tti !== null ? cold + tti : cold,
          },
          { emitLog: false },
        )
      })
  }, 1000)
}
