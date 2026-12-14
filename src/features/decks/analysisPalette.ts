import type { Theme } from "@/theme/types"

import type { AnalysisTone } from "./systemDeckAnalysis"

const LIGHT_TONES: Record<AnalysisTone, string> = {
  accent: "#C76542",
  blue: "#5AA7E0",
  purple: "#7B68B8",
  green: "#39755C",
  amber: "#D69A32",
  red: "#C84B31",
  rose: "#B55D8A",
  neutral: "#978F8A",
  W: "#D9C98C",
  U: "#5AA7E0",
  B: "#9C8C99",
  R: "#E2624B",
  G: "#4FB477",
}

const DARK_TONES: Record<AnalysisTone, string> = {
  accent: "#E8C1B4",
  blue: "#72B8EB",
  purple: "#A592E0",
  green: "#55C894",
  amber: "#E8B95B",
  red: "#E5736F",
  rose: "#D98CB9",
  neutral: "#78706C",
  W: "#D9C98C",
  U: "#5AA7E0",
  B: "#9C8C99",
  R: "#E2624B",
  G: "#4FB477",
}

export function analysisToneColor(theme: Theme, tone: AnalysisTone) {
  return theme.isDark ? DARK_TONES[tone] : LIGHT_TONES[tone]
}
