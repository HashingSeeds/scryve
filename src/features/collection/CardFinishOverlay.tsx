import { useId, type ReactNode } from "react"
import { View, type ViewStyle } from "react-native"
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  Rect,
  Stop,
} from "react-native-svg"

import { decorativeSvgProps } from "@/utils/decorativeSvgProps"

import type { CardFinish } from "../../../convex/lib/cardPricing"

export type FinishMarkKind =
  | "foil"
  | "etched"
  | "reverse_holo"
  | "first_ed"
  | "surge"
  | "galaxy"
  | "silver"
  | "ripple"
  | "rainbow"
  | "double_rainbow"
  | "halo"
  | "first_place"
  | "textured"
  | "compleat"
  | "fracture"
  | "mana"
  | "gilded"
  | "raised"
  | "confetti"
  | "neon"
  | "oilslick"
  | "dragonscale"
  | "cosmic"
  | "singularity"
  | "cosmos"
  | "pokeball"
  | "masterball"
  | "greatball"
  | "ultraball"
  | "duskball"
  | "loveball"
  | "friendball"
  | "quickball"
  | "energy"
  | "cracked_ice"
  | "water_web"
  | "line_holo"
  | "sheen_holo"
  | "mirage"
  | "sparkle_holo"
  | "tinsel"
  | "pixel"
  | "pirate"
  | "jolly_roger"
  | "special_foil"

type SheenStyle = "none" | "diag" | "surge" | "ripple" | "border" | "fracture" | "lines"

interface FinishVisualSpec {
  rim: readonly [string, string, string]
  sheen: SheenStyle
}

export function finishMarkKind(
  finish: CardFinish | undefined,
  variant?: string,
): FinishMarkKind | undefined {
  const lower = variant?.trim().toLowerCase() ?? ""
  if (lower) {
    if (lower.includes("surge")) return "surge"
    if (lower.includes("double rainbow")) return "double_rainbow"
    if (lower.includes("rainbow")) return "rainbow"
    if (lower.includes("ripple")) return "ripple"
    if (lower.includes("galaxy")) return "galaxy"
    if (lower.includes("cosmos")) return "cosmos"
    if (lower.includes("cosmic")) return "cosmic"
    if (lower.includes("singularity")) return "singularity"
    if (lower.includes("halo")) return "halo"
    if (lower.includes("first-place") || lower.includes("first place")) return "first_place"
    if (lower.includes("textured")) return "textured"
    if (lower.includes("compleat")) return "compleat"
    if (lower.includes("cracked ice") || lower.includes("cracked")) return "cracked_ice"
    if (lower.includes("fracture") || lower.includes("shatter")) return "fracture"
    if (lower.includes("mana")) return "mana"
    if (lower.includes("gilded")) return "gilded"
    if (lower.includes("raised")) return "raised"
    if (lower.includes("confetti")) return "confetti"
    if (lower.includes("neon")) return "neon"
    if (lower.includes("oil slick") || lower.includes("oilslick")) return "oilslick"
    if (lower.includes("dragonscale") || lower.includes("dragon scale")) return "dragonscale"
    if (lower.includes("silver")) return "silver"
    if (lower.includes("master ball")) return "masterball"
    if (lower.includes("great ball")) return "greatball"
    if (lower.includes("ultra ball")) return "ultraball"
    if (lower.includes("dusk ball")) return "duskball"
    if (lower.includes("love ball")) return "loveball"
    if (lower.includes("friend ball")) return "friendball"
    if (lower.includes("quick ball")) return "quickball"
    if (lower.includes("poké ball") || lower.includes("poke ball") || lower.includes("ball")) {
      return "pokeball"
    }
    if (lower.includes("energy")) return "energy"
    if (lower.includes("water web")) return "water_web"
    if (lower.includes("line holo")) return "line_holo"
    if (lower.includes("sheen holo")) return "sheen_holo"
    if (lower.includes("mirage")) return "mirage"
    if (lower.includes("sparkle")) return "sparkle_holo"
    if (lower.includes("tinsel")) return "tinsel"
    if (lower.includes("pixel")) return "pixel"
    if (lower.includes("jolly roger")) return "jolly_roger"
    if (lower.includes("pirate")) return "pirate"
    if (lower.includes("etched")) return "etched"
    if (lower.includes("foil") || lower.includes("holo")) return "special_foil"
  }
  if (!finish || finish === "nonfoil") return undefined
  if (finish === "etched") return "etched"
  if (finish === "reverse_holo") return "reverse_holo"
  if (finish === "first_ed") return "first_ed"
  return "foil"
}

const FINISH_SPECS: Record<FinishMarkKind, FinishVisualSpec> = {
  foil: { rim: ["#B9E9FF", "#FFFFFF", "#E6C2FF"], sheen: "diag" },
  etched: { rim: ["#F3D27A", "#FFF4D0", "#C89D4A"], sheen: "diag" },
  reverse_holo: { rim: ["#B9E9FF", "#FFFFFF", "#C9E0FF"], sheen: "border" },
  first_ed: { rim: ["#F3D27A", "#FFF4D0", "#D9A94E"], sheen: "none" },
  surge: { rim: ["#7CE3FF", "#FFFFFF", "#D8A6FF"], sheen: "surge" },
  galaxy: { rim: ["#9CD8FF", "#FFF2B2", "#C9A3FF"], sheen: "diag" },
  silver: { rim: ["#D8DEE9", "#FFFFFF", "#9AA5B8"], sheen: "diag" },
  ripple: { rim: ["#8DE8FF", "#E5F9FF", "#A7B4FF"], sheen: "ripple" },
  rainbow: { rim: ["#FF9EC7", "#9BF6C6", "#A7B4FF"], sheen: "diag" },
  double_rainbow: { rim: ["#FF8FC4", "#8AF5BE", "#92B8FF"], sheen: "diag" },
  halo: { rim: ["#FFE6A3", "#FFFFFF", "#F5B971"], sheen: "diag" },
  first_place: { rim: ["#FFD666", "#FFF6CC", "#D4952A"], sheen: "diag" },
  textured: { rim: ["#F0D4A8", "#FFFFFF", "#C9A68B"], sheen: "diag" },
  compleat: { rim: ["#F0A8B8", "#FFFFFF", "#A8D8E6"], sheen: "diag" },
  fracture: { rim: ["#D6F4FF", "#FFFFFF", "#9AC8FF"], sheen: "fracture" },
  mana: { rim: ["#FFF2B2", "#9CD8FF", "#FF9EC7"], sheen: "diag" },
  gilded: { rim: ["#F6D365", "#FFF6CC", "#C99738"], sheen: "diag" },
  raised: { rim: ["#FFE08A", "#FFFFFF", "#C89236"], sheen: "diag" },
  confetti: { rim: ["#FFE48F", "#FFACE0", "#9CD8FF"], sheen: "diag" },
  neon: { rim: ["#FF4FD8", "#4FFBFF", "#FFE94F"], sheen: "diag" },
  oilslick: { rim: ["#8F6BFF", "#3CE6C8", "#FF7A59"], sheen: "diag" },
  dragonscale: { rim: ["#FFAE70", "#FFF0B8", "#E06C75"], sheen: "diag" },
  cosmic: { rim: ["#A7C5FF", "#FFFFFF", "#D69EFF"], sheen: "diag" },
  singularity: { rim: ["#C7A4FF", "#FFFFFF", "#66D9FF"], sheen: "diag" },
  cosmos: { rim: ["#9CD8FF", "#FFFFFF", "#E0B8FF"], sheen: "diag" },
  pokeball: { rim: ["#FF9C9C", "#FFFFFF", "#B9E9FF"], sheen: "diag" },
  masterball: { rim: ["#D79EFF", "#FFFFFF", "#FF9EC7"], sheen: "diag" },
  greatball: { rim: ["#7CC4FF", "#FFFFFF", "#FF8F9E"], sheen: "diag" },
  ultraball: { rim: ["#FFE07D", "#FFFFFF", "#B0B6C2"], sheen: "diag" },
  duskball: { rim: ["#7EE39A", "#FFE27A", "#7CC4FF"], sheen: "diag" },
  loveball: { rim: ["#FFA3CE", "#FFFFFF", "#FFCADF"], sheen: "diag" },
  friendball: { rim: ["#8CE8A4", "#FFE27A", "#FFFFFF"], sheen: "diag" },
  quickball: { rim: ["#78CCFF", "#FFE678", "#FFFFFF"], sheen: "diag" },
  energy: { rim: ["#FFE48F", "#9CD8FF", "#9BF6C6"], sheen: "diag" },
  cracked_ice: { rim: ["#C7F2FF", "#FFFFFF", "#95C9FF"], sheen: "fracture" },
  water_web: { rim: ["#7CE8FF", "#E0FAFF", "#7EA8FF"], sheen: "ripple" },
  line_holo: { rim: ["#B9E9FF", "#FFFFFF", "#D6C4FF"], sheen: "lines" },
  sheen_holo: { rim: ["#F6E7B0", "#FFFFFF", "#C9E4FF"], sheen: "diag" },
  mirage: { rim: ["#FFE29C", "#9CE8FF", "#E5B8FF"], sheen: "diag" },
  sparkle_holo: { rim: ["#FFF2B2", "#FFFFFF", "#B9E9FF"], sheen: "diag" },
  tinsel: { rim: ["#FFE69C", "#FFFFFF", "#B9E9FF"], sheen: "lines" },
  pixel: { rim: ["#9BF6C6", "#9CD8FF", "#FFACE0"], sheen: "diag" },
  pirate: { rim: ["#FFD27D", "#FFFFFF", "#FF9C7D"], sheen: "diag" },
  jolly_roger: { rim: ["#F4F2F1", "#FFE49E", "#B9C4D6"], sheen: "diag" },
  special_foil: { rim: ["#F6E7B0", "#FFFFFF", "#B9E9FF"], sheen: "diag" },
}

function renderSheen(spec: FinishVisualSpec, sheenUrl: string): ReactNode {
  const [c1, , c3] = spec.rim
  switch (spec.sheen) {
    case "none":
      return null
    case "surge":
      return (
        <>
          <Path
            d="M44,-6 C34,14 22,22 10,36 C2,45 -4,52 -8,60 L-8,44 C-2,36 6,28 16,18 C26,8 34,0 38,-6 Z"
            fill="#FFFFFF"
            opacity={0.22}
          />
          <Path
            d="M70,12 C56,28 42,36 28,52 C18,64 10,74 2,92 L-6,92 C2,74 12,60 24,46 C38,30 52,20 70,2 Z"
            fill={c1}
            opacity={0.2}
          />
          <Path
            d="M70,42 C58,54 46,64 34,78 C28,84 24,88 20,92 L12,92 C18,84 24,76 32,68 C44,54 56,44 70,32 Z"
            fill={c3}
            opacity={0.18}
          />
        </>
      )
    case "ripple":
      return (
        <>
          <Circle
            cx={32}
            cy={36}
            r={14}
            stroke="#FFFFFF"
            strokeWidth={1.8}
            opacity={0.2}
            fill="none"
          />
          <Circle cx={32} cy={36} r={26} stroke={c1} strokeWidth={1.8} opacity={0.18} fill="none" />
          <Circle cx={32} cy={36} r={38} stroke={c3} strokeWidth={1.8} opacity={0.14} fill="none" />
        </>
      )
    case "border":
      return (
        <Rect
          x={2}
          y={2}
          width={59}
          height={84}
          rx={4}
          fill="none"
          stroke={c1}
          strokeWidth={5}
          opacity={0.38}
        />
      )
    case "fracture":
      return (
        <>
          <Polygon points="0,0 32,0 18,34 0,24" fill="#FFFFFF" opacity={0.12} />
          <Polygon points="32,0 63,0 63,30 36,42 18,34" fill={c1} opacity={0.12} />
          <Path
            d="M32 0 L18 34 L36 42 L63 30 M18 34 L0 24 M36 42 L28 88"
            stroke="#FFFFFF"
            strokeWidth={0.9}
            opacity={0.3}
            fill="none"
          />
        </>
      )
    case "lines":
      return (
        <Path
          d="M0 16 H63 M0 28 H63 M0 40 H63 M0 52 H63 M0 64 H63 M0 76 H63"
          stroke={c1}
          strokeWidth={1}
          opacity={0.22}
          fill="none"
        />
      )
    case "diag":
      return <Rect x={0} y={0} width={63} height={88} fill={sheenUrl} />
  }
}

function renderMedallionGlyph(kind: FinishMarkKind, stroke: string): ReactNode {
  switch (kind) {
    case "foil":
      return (
        <Path
          d="M12 4.5 L13.9 10.1 L19.5 12 L13.9 13.9 L12 19.5 L10.1 13.9 L4.5 12 L10.1 10.1 Z"
          fill={stroke}
        />
      )
    case "etched":
      return (
        <>
          <Polygon
            points="7.5,5.2 16.5,5.2 18.8,7.5 18.8,16.5 16.5,18.8 7.5,18.8 5.2,16.5 5.2,7.5"
            stroke={stroke}
            strokeWidth={1.5}
            fill="none"
          />
          <Path
            d="M7.6 11.2 L11.2 7.6 M7.6 15.2 L15.2 7.6 M10.2 16.4 L16.4 10.2 M13.8 16.4 L16.4 13.8"
            stroke={stroke}
            strokeWidth={1.25}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "reverse_holo":
      return (
        <Path
          fillRule="evenodd"
          d="M12 2.4 A9.6 9.6 0 1 0 12 21.6 A9.6 9.6 0 1 0 12 2.4 Z M12 5 L13.8 10.2 L19 12 L13.8 13.8 L12 19 L10.2 13.8 L5 12 L10.2 10.2 Z"
          fill={stroke}
        />
      )
    case "first_ed":
      return (
        <>
          <Polygon
            points="9,4.8 15,4.8 19.2,9 19.2,15 15,19.2 9,19.2 4.8,15 4.8,9"
            stroke={stroke}
            strokeWidth={1.45}
            fill="none"
          />
          <Path
            d="M10.4 9.5 L12.4 8.2 V15.8 M10 15.8 H14.6"
            stroke={stroke}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </>
      )
    case "surge":
      return (
        <>
          <Path
            d="M18.4 4.8 C15 7.4, 13.2 10.8, 10.6 13.8 C8.8 15.9, 7 17.5, 5 18.6 C6.6 16.4, 8.2 13.6, 10.4 10.8 C12.8 7.8, 15.4 5.8, 18.4 4.8 Z"
            fill={stroke}
          />
          <Path
            d="M13.8 4.4 C11.4 6.5, 9.8 9.2, 7.6 11.4 C6.4 12.6, 5.4 13.5, 4.4 14.1 C5.6 12.2, 7 9.9, 8.8 7.8 C10.4 6, 12 4.9, 13.8 4.4 Z"
            fill={stroke}
            opacity={0.78}
          />
          <Path
            d="M19.4 9.6 C17.2 11.8, 15.6 14.4, 13.4 16.6 C12.2 17.8, 11.1 18.7, 10 19.3 C11.2 17.4, 12.6 15.1, 14.4 13 C16 11.2, 17.6 10.1, 19.4 9.6 Z"
            fill={stroke}
            opacity={0.78}
          />
        </>
      )
    case "galaxy":
      return (
        <>
          <Path
            d="M10.2 5.4 L11.7 9.3 L15.6 10.8 L11.7 12.3 L10.2 16.2 L8.7 12.3 L4.8 10.8 L8.7 9.3 Z"
            fill={stroke}
          />
          <Path
            d="M17.2 13.4 L18 15.4 L20 16.2 L18 17 L17.2 19 L16.4 17 L14.4 16.2 L16.4 15.4 Z"
            fill={stroke}
          />
          <Circle cx={17.2} cy={7.2} r={1.25} fill={stroke} />
        </>
      )
    case "silver":
      return (
        <>
          <Polygon
            points="8,6.5 16,6.5 18.8,17.5 5.2,17.5"
            stroke={stroke}
            strokeWidth={1.6}
            strokeLinejoin="round"
            fill="none"
          />
          <Path
            d="M9.6 6.5 L8.2 17.5 M14.4 6.5 L15.8 17.5 M7.2 12 H16.8"
            stroke={stroke}
            strokeWidth={1.2}
            opacity={0.85}
            fill="none"
          />
        </>
      )
    case "ripple":
      return (
        <>
          <Circle cx={12} cy={12} r={7} stroke={stroke} strokeWidth={1.45} fill="none" />
          <Circle cx={12} cy={12} r={4} stroke={stroke} strokeWidth={1.45} fill="none" />
          <Circle cx={12} cy={12} r={1.4} fill={stroke} />
        </>
      )
    case "rainbow":
      return (
        <>
          <Path
            d="M5.6 15 A6.4 6.4 0 0 1 18.4 15"
            stroke={stroke}
            strokeWidth={2.2}
            strokeLinecap="round"
            fill="none"
          />
          <Circle cx={12} cy={15} r={1.4} fill={stroke} opacity={0.82} />
        </>
      )
    case "double_rainbow":
      return (
        <>
          <Path
            d="M5 15.5 A7 7 0 0 1 19 15.5"
            stroke={stroke}
            strokeWidth={1.75}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M8.2 15.5 A3.8 3.8 0 0 1 15.8 15.5"
            stroke={stroke}
            strokeWidth={1.75}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "halo":
      return (
        <>
          <Ellipse
            cx={12}
            cy={14}
            rx={7.2}
            ry={3.1}
            stroke={stroke}
            strokeWidth={2.2}
            fill="none"
          />
          <Path
            d="M7.4 14 A4.6 1.5 0 0 0 16.6 14"
            stroke={stroke}
            strokeWidth={0.9}
            opacity={0.55}
            fill="none"
          />
          <Path
            d="M15.8 4.8 L16.5 6.8 L18.5 7.5 L16.5 8.2 L15.8 10.2 L15.1 8.2 L13.1 7.5 L15.1 6.8 Z"
            fill={stroke}
          />
        </>
      )
    case "first_place":
      return (
        <>
          <Path
            d="M5.5 16.2 L6.8 8.8 L10.2 12 L12 7.2 L13.8 12 L17.2 8.8 L18.5 16.2 Z"
            stroke={stroke}
            strokeWidth={1.6}
            strokeLinejoin="round"
            fill="none"
          />
          <Line
            x1={6}
            y1={18.2}
            x2={18}
            y2={18.2}
            stroke={stroke}
            strokeWidth={1.6}
            strokeLinecap="round"
          />
        </>
      )
    case "textured":
      return (
        <>
          <Path
            d="M7.5 17.2 C6.4 14.8, 6.4 10.6, 8.2 8.2 C9.8 6.1, 14.2 6.1, 15.8 8.2 C17.6 10.6, 17.6 14.8, 16.5 17.2"
            stroke={stroke}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M9.6 17.8 C8.8 15.4, 8.8 11.6, 10 9.9 C10.9 8.7, 13.1 8.7, 14 9.9 C15.2 11.6, 15.2 15.4, 14.4 17.8"
            stroke={stroke}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M12 18.2 V12.2"
            stroke={stroke}
            strokeWidth={1.45}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "compleat":
      return (
        <>
          <Path
            d="M8.5 5.4 L10.1 7.2 L8.5 9 L6.9 7.2 Z M15.5 5.4 L17.1 7.2 L15.5 9 L13.9 7.2 Z M5 10.2 L6.6 12 L5 13.8 L3.4 12 Z M12 10.2 L13.6 12 L12 13.8 L10.4 12 Z M19 10.2 L20.6 12 L19 13.8 L17.4 12 Z M8.5 15 L10.1 16.8 L8.5 18.6 L6.9 16.8 Z M15.5 15 L17.1 16.8 L15.5 18.6 L13.9 16.8 Z"
            stroke={stroke}
            strokeWidth={1.25}
            fill="none"
          />
          <Circle cx={12} cy={12} r={0.9} fill={stroke} />
          <Circle cx={8.5} cy={7.2} r={0.8} fill={stroke} opacity={0.75} />
          <Circle cx={15.5} cy={16.8} r={0.8} fill={stroke} opacity={0.75} />
        </>
      )
    case "fracture":
      return (
        <>
          <Path
            d="M14.2 1.8 L11.4 8.8 L14.6 12.2 L10.2 16.2 L8.8 22.2"
            stroke={stroke}
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
          <Path
            d="M11.4 8.8 L2.6 7.4 M14.6 12.2 L22 9.4 M10.2 16.2 L3.4 17.8 M14.6 12.2 L18.4 19.6"
            stroke={stroke}
            strokeWidth={1.3}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M7.6 8.2 L5.4 4.2 M18.2 10.8 L19.8 6.4"
            stroke={stroke}
            strokeWidth={1.05}
            strokeLinecap="round"
            opacity={0.82}
            fill="none"
          />
        </>
      )
    case "mana":
      return (
        <>
          <Circle cx={12} cy={6.2} r={1.55} fill={stroke} />
          <Circle cx={17.5} cy={10.2} r={1.55} fill={stroke} />
          <Circle cx={15.4} cy={16.8} r={1.55} fill={stroke} />
          <Circle cx={8.6} cy={16.8} r={1.55} fill={stroke} />
          <Circle cx={6.5} cy={10.2} r={1.55} fill={stroke} />
        </>
      )
    case "gilded":
      return (
        <>
          <Path
            d="M6.2 17.8 V9.2 L9 6.2 H15 L17.8 9.2 V17.8 H6.2 Z"
            stroke={stroke}
            strokeWidth={1.55}
            strokeLinejoin="round"
            fill="none"
          />
          <Path
            d="M8.8 17.8 V10.6 L10.4 8.8 H13.6 L15.2 10.6 V17.8"
            stroke={stroke}
            strokeWidth={1.2}
            opacity={0.85}
            fill="none"
          />
          <Polygon points="12,10.8 13.7,13.2 12,15.6 10.3,13.2" fill={stroke} />
        </>
      )
    case "raised":
      return (
        <>
          <Polygon
            points="12,5.2 18.5,8.8 12,12.4 5.5,8.8"
            stroke={stroke}
            strokeWidth={1.55}
            fill="none"
          />
          <Path
            d="M5.5 12.4 L12 16 L18.5 12.4 M5.5 15.6 L12 19.2 L18.5 15.6"
            stroke={stroke}
            strokeWidth={1.55}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </>
      )
    case "confetti":
      return (
        <>
          <Rect
            x={6.2}
            y={6.2}
            width={3.4}
            height={3.4}
            rotation={20}
            origin="7.9, 7.9"
            fill={stroke}
          />
          <Circle cx={16.2} cy={8} r={1.7} fill={stroke} />
          <Rect
            x={13.4}
            y={13.6}
            width={3.4}
            height={3.4}
            rotation={-18}
            origin="15.1, 15.3"
            fill={stroke}
          />
          <Circle cx={8} cy={15.8} r={1.5} fill={stroke} />
          <Circle cx={12} cy={11.6} r={1.2} fill={stroke} />
        </>
      )
    case "neon":
      return (
        <Path
          d="M13.5 4.8 L7 13 H12 L10.5 19.2 L17 11 H12 Z"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinejoin="round"
          fill="none"
        />
      )
    case "oilslick":
      return (
        <>
          <Path
            d="M12 5 C12 5 6.8 11 6.8 14.2 A5.2 5.2 0 0 0 17.2 14.2 C17.2 11 12 5 12 5 Z"
            stroke={stroke}
            strokeWidth={1.7}
            fill="none"
          />
          <Path
            d="M10.2 13.8 A2.2 2.2 0 0 0 12.4 16"
            stroke={stroke}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "dragonscale":
      return (
        <Path
          d="M5.5 6.5 L8.8 11.2 L12 6.5 L15.2 11.2 L18.5 6.5 M8.8 11.2 L12 16.2 L15.2 11.2 M5.5 13.5 L8.8 18.2 L12 16.2 L15.2 18.2 L18.5 13.5"
          stroke={stroke}
          strokeWidth={1.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      )
    case "cosmic":
      return (
        <>
          <Circle cx={12} cy={12} r={1.8} fill={stroke} />
          <Path
            d="M12 10.2 C14.8 7.4 18.2 9.4 17.5 13.2 C16.9 16.2 13.6 18.4 10.4 17.8"
            stroke={stroke}
            strokeWidth={1.6}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M12 13.8 C9.2 16.6 5.8 14.6 6.5 10.8 C7.1 7.8 10.4 5.6 13.6 6.2"
            stroke={stroke}
            strokeWidth={1.6}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "singularity":
      return (
        <>
          <Circle cx={12} cy={12} r={3.2} fill="#100f13" stroke={stroke} strokeWidth={1.65} />
          <Ellipse
            cx={12}
            cy={12}
            rx={8}
            ry={2.4}
            rotation={-18}
            origin="12, 12"
            stroke={stroke}
            strokeWidth={1.45}
            fill="none"
          />
          <Path
            d="M10.4 5.2 L11.5 8.8 M13.6 18.8 L12.5 15.2"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "cosmos":
      return (
        <>
          <Path
            d="M6.4 15.8 C8.8 18, 13.4 17.8, 15.6 14.6 C17.2 12.2, 16.4 9.2, 14 8.4 C11.8 7.8, 10.2 9.4, 10.8 11.2 C11.3 12.6, 13 12.8, 13.6 11.6"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
          <Circle cx={8} cy={7.8} r={2} fill={stroke} opacity={0.85} />
          <Circle cx={17.2} cy={6.8} r={1.2} fill={stroke} />
          <Circle cx={6.8} cy={12.2} r={1.15} fill={stroke} opacity={0.7} />
        </>
      )
    case "pokeball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12 H9.6 M14.4 12 H18.7" stroke={stroke} strokeWidth={1.6} fill="none" />
          <Circle cx={12} cy={12} r={2.2} stroke={stroke} strokeWidth={1.5} fill="none" />
        </>
      )
    case "masterball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.6 H9.6 M14.4 12.6 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.6} r={2.1} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Path
            d="M9.6 9.8 V7.2 L12 9.1 L14.4 7.2 V9.8"
            stroke={stroke}
            strokeWidth={1.35}
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </>
      )
    case "greatball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.4 H9.6 M14.4 12.4 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.4} r={2.1} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Path
            d="M7.8 7.5 L10 10 M16.2 7.5 L14 10"
            stroke={stroke}
            strokeWidth={1.8}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "ultraball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.6 H9.6 M14.4 12.6 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.6} r={2.1} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Path
            d="M9.4 5.8 V10.2 M14.6 5.8 V10.2 M9.4 8 H14.6"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "duskball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.4 H9.6 M14.4 12.4 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.4} r={2.1} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Circle cx={12} cy={8.1} r={1.8} stroke={stroke} strokeWidth={1.3} fill="none" />
        </>
      )
    case "loveball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.6 H9.6 M14.4 12.6 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.6} r={2} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Path
            d="M12 10.1 C10.4 8.8 9.6 7.4 10.7 6.8 C11.4 6.5 12 7.2 12 7.2 C12 7.2 12.6 6.5 13.3 6.8 C14.4 7.4 13.6 8.8 12 10.1 Z"
            fill={stroke}
          />
        </>
      )
    case "friendball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.6 H9.6 M14.4 12.6 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.6} r={2} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Circle cx={12} cy={7.6} r={1.1} fill={stroke} />
          <Circle cx={9.2} cy={9.2} r={1.05} fill={stroke} />
          <Circle cx={14.8} cy={9.2} r={1.05} fill={stroke} />
        </>
      )
    case "quickball":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.6} fill="none" />
          <Path d="M5.3 12.6 H9.6 M14.4 12.6 H18.7" stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={12} cy={12.6} r={2} stroke={stroke} strokeWidth={1.4} fill="none" />
          <Path
            d="M9.6 6.8 L14.4 10.2 M14.4 6.8 L9.6 10.2"
            stroke={stroke}
            strokeWidth={1.4}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "energy":
      return (
        <>
          <Circle cx={12} cy={12} r={6.8} stroke={stroke} strokeWidth={1.45} fill="none" />
          <Path
            d="M12 6.8 L13.1 10.1 L16.5 9.4 L14.2 12 L16.5 14.6 L13.1 13.9 L12 17.2 L10.9 13.9 L7.5 14.6 L9.8 12 L7.5 9.4 L10.9 10.1 Z"
            fill={stroke}
          />
        </>
      )
    case "cracked_ice":
      return (
        <>
          <Polygon
            points="11.4,4.2 5.4,11.6 8.2,15.6 10.6,12.4 9.6,10.2 12.6,7.4"
            fill={stroke}
            opacity={0.92}
          />
          <Polygon
            points="14.2,6.4 18.6,12 12.4,19.8 9.8,17.4 12.8,13.6 11.8,11.4 14.8,8.6"
            fill={stroke}
            opacity={0.58}
          />
          <Polygon
            points="14.2,6.4 18.6,12 12.4,19.8 9.8,17.4 12.8,13.6 11.8,11.4 14.8,8.6"
            stroke={stroke}
            strokeWidth={0.9}
            fill="none"
          />
          <Polygon points="6.4,16.8 8.2,17.8 6.8,19.2" fill={stroke} opacity={0.85} />
          <Path
            d="M7.6 11.4 L10.2 8.2"
            stroke="#100f13"
            strokeWidth={0.95}
            strokeLinecap="round"
            opacity={0.55}
            fill="none"
          />
        </>
      )
    case "water_web":
      return (
        <>
          <Path
            d="M12 3.2 V8.4 M12 15.6 V20.8 M4.4 7.6 L9 10.2 M15 13.8 L19.6 16.4 M19.6 7.6 L15 10.2 M9 13.8 L4.4 16.4"
            stroke={stroke}
            strokeWidth={1.2}
            strokeLinecap="round"
            opacity={0.88}
            fill="none"
          />
          <Path
            d="M12 5.4 Q14.4 7.2 17.6 8.8 Q16.6 12 17.6 15.2 Q14.4 16.8 12 18.6 Q9.6 16.8 6.4 15.2 Q7.4 12 6.4 8.8 Q9.6 7.2 12 5.4 Z"
            stroke={stroke}
            strokeWidth={1.25}
            fill="none"
            opacity={0.85}
          />
          <Path
            d="M12 8.4 C12 8.4 9.5 11.4 9.5 13 A2.5 2.5 0 0 0 14.5 13 C14.5 11.4 12 8.4 12 8.4 Z"
            fill={stroke}
          />
        </>
      )
    case "line_holo":
      return (
        <Path
          d="M6 7.5 H18 M6 10.5 H18 M6 13.5 H18 M6 16.5 H18"
          stroke={stroke}
          strokeWidth={1.6}
          strokeLinecap="round"
          fill="none"
        />
      )
    case "sheen_holo":
      return <Polygon points="15.5,5.2 18.8,5.2 8.5,18.8 5.2,18.8" fill={stroke} />
    case "mirage":
      return (
        <>
          <G x={3.1} y={-2.2} opacity={0.48}>
            <Path
              d="M8.6 18.4 C8.8 14.8, 9.6 12.4, 10.8 10.2"
              stroke={stroke}
              strokeWidth={1.35}
              strokeLinecap="round"
              fill="none"
            />
            <Path
              d="M10.8 10.2 C9 8.6, 6.8 8.8, 5.2 10.4 M10.8 10.2 C9.6 7.8, 11.2 6.6, 13.6 7.6 M10.8 10.2 C12.8 9, 14.8 9.8, 15.6 11.8"
              stroke={stroke}
              strokeWidth={1.25}
              strokeLinecap="round"
              fill="none"
            />
          </G>
          <Path
            d="M8.6 18.8 C8.8 15.2, 9.6 12.8, 10.8 10.6"
            stroke={stroke}
            strokeWidth={1.65}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M10.8 10.6 C9 9, 6.8 9.2, 5.2 10.8 M10.8 10.6 C9.6 8.2, 11.2 7, 13.6 8 M10.8 10.6 C12.8 9.4, 14.8 10.2, 15.6 12.2"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M5.8 19 H12.8"
            stroke={stroke}
            strokeWidth={1.2}
            strokeLinecap="round"
            opacity={0.75}
            fill="none"
          />
        </>
      )
    case "sparkle_holo":
      return (
        <>
          <Path
            d="M12 5 L12.9 7.5 L15.4 8.4 L12.9 9.3 L12 11.8 L11.1 9.3 L8.6 8.4 L11.1 7.5 Z"
            fill={stroke}
          />
          <Path
            d="M12 12.2 L12.9 14.7 L15.4 15.6 L12.9 16.5 L12 19 L11.1 16.5 L8.6 15.6 L11.1 14.7 Z"
            fill={stroke}
          />
          <Circle cx={6.8} cy={12} r={1.35} fill={stroke} />
          <Circle cx={17.2} cy={12} r={1.35} fill={stroke} />
        </>
      )
    case "tinsel":
      return (
        <>
          <Path
            d="M8 5.5 V15.5 M12 5.5 V18.5 M16 5.5 V14"
            stroke={stroke}
            strokeWidth={1.55}
            strokeLinecap="round"
            fill="none"
          />
          <Circle cx={8} cy={16.5} r={1.2} fill={stroke} />
          <Circle cx={12} cy={18.8} r={1.2} fill={stroke} />
          <Circle cx={16} cy={15} r={1.2} fill={stroke} />
        </>
      )
    case "pixel":
      return (
        <>
          <Rect x={6} y={6} width={3.6} height={3.6} fill={stroke} />
          <Rect x={14.4} y={6} width={3.6} height={3.6} fill={stroke} />
          <Rect x={10.2} y={10.2} width={3.6} height={3.6} fill={stroke} />
          <Rect x={6} y={14.4} width={3.6} height={3.6} fill={stroke} />
          <Rect x={14.4} y={14.4} width={3.6} height={3.6} fill={stroke} />
        </>
      )
    case "pirate":
      return (
        <>
          <Path
            d="M6.5 17.5 L17.5 6.5 M17.5 17.5 L6.5 6.5"
            stroke={stroke}
            strokeWidth={1.8}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M6.2 14.2 L9.8 17.8 M17.8 14.2 L14.2 17.8"
            stroke={stroke}
            strokeWidth={1.45}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "jolly_roger":
      return (
        <>
          <Circle cx={12} cy={9.8} r={4.1} stroke={stroke} strokeWidth={1.5} fill="none" />
          <Circle cx={10.6} cy={9.5} r={0.9} fill={stroke} />
          <Circle cx={13.4} cy={9.5} r={0.9} fill={stroke} />
          <Path
            d="M7.2 17.8 L16.8 14.2 M16.8 17.8 L7.2 14.2"
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinecap="round"
            fill="none"
          />
        </>
      )
    case "special_foil":
      return (
        <>
          <Path
            d="M10 5.2 L11.6 9.6 L16 11.2 L11.6 12.8 L10 17.2 L8.4 12.8 L4 11.2 L8.4 9.6 Z"
            fill={stroke}
          />
          <Path
            d="M16.5 12.6 L17.4 15.1 L19.9 16 L17.4 16.9 L16.5 19.4 L15.6 16.9 L13.1 16 L15.6 15.1 Z"
            fill={stroke}
          />
        </>
      )
  }
}

export function CardFinishOverlay({
  finish,
  variant,
  width,
  height,
  badgeSize = 26,
}: {
  finish?: CardFinish
  variant?: string
  width: number
  height: number
  badgeSize?: number
}) {
  const kind = finishMarkKind(finish, variant)
  const rawId = useId()
  if (!kind) return null
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "")
  const sheenGradId = `finish-sheen-${safeId}`
  const sheenUrl = `url(#${sheenGradId})`
  const cornerRadius = Math.round(width * 0.1)
  const spec = FINISH_SPECS[kind]
  const [rimStart, rimMid, rimEnd] = spec.rim
  const sheenContent = renderSheen(spec, sheenUrl)

  return (
    <View
      testID={`card-finish-mark-${kind}`}
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[$overlay, { borderRadius: cornerRadius }]}
    >
      {sheenContent ? (
        <Svg
          width={width}
          height={height}
          viewBox="0 0 63 88"
          preserveAspectRatio="none"
          style={$sheenSvg}
          {...decorativeSvgProps({ accessible: false })}
        >
          <Defs>
            <LinearGradient id={sheenGradId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset={0} stopColor={rimStart} stopOpacity={0.06} />
              <Stop offset={0.5} stopColor={rimMid} stopOpacity={0.2} />
              <Stop offset={1} stopColor={rimEnd} stopOpacity={0.15} />
            </LinearGradient>
          </Defs>
          {sheenContent}
        </Svg>
      ) : null}
      <View style={[$medallion, { width: badgeSize, height: badgeSize }]}>
        <CardFinishIcon kind={kind} size={badgeSize} />
      </View>
    </View>
  )
}

export function CardFinishIcon({ kind, size }: { kind?: FinishMarkKind; size: number }) {
  const safeId = useId().replace(/[^a-zA-Z0-9_-]/g, "")
  if (!kind) return null
  const [rimStart, rimMid, rimEnd] = FINISH_SPECS[kind].rim
  const rimGradId = `finish-rim-${safeId}`
  const clipId = `finish-clip-${safeId}`
  const rimUrl = `url(#${rimGradId})`
  const clipUrl = `url(#${clipId})`
  const medallionGlyph = renderMedallionGlyph(kind, rimUrl)
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      {...decorativeSvgProps({ accessible: false })}
    >
      <Defs>
        {/* why: userSpaceOnUse keeps purely vertical/horizontal stroke gradients visible in react-native-svg. */}
        <LinearGradient id={rimGradId} gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={24} y2={24}>
          <Stop offset={0} stopColor={rimStart} />
          <Stop offset={0.5} stopColor={rimMid} />
          <Stop offset={1} stopColor={rimEnd} />
        </LinearGradient>
        <ClipPath id={clipId}>
          <Circle cx={12} cy={12} r={10.2} />
        </ClipPath>
      </Defs>
      <Circle
        cx={12}
        cy={12}
        r={10.8}
        fill="rgba(16, 15, 19, 0.88)"
        stroke={rimUrl}
        strokeWidth={1.55}
      />
      <G clipPath={clipUrl}>{medallionGlyph}</G>
    </Svg>
  )
}

const $overlay: ViewStyle = {
  position: "absolute",
  top: 0,
  bottom: 0,
  start: 0,
  end: 0,
  overflow: "hidden",
}
const $sheenSvg: ViewStyle = {
  position: "absolute",
  top: 0,
  start: 0,
}
const $medallion: ViewStyle = {
  position: "absolute",
  bottom: 6,
  end: 6,
}
