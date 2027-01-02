import type { CatalogPrinting } from "@/storage/catalogDbTypes"

import type { CardFinish } from "../../../convex/lib/cardPricing"

export interface TradeWant {
  name: string
  quantity: number
  /** why: missing means any printing, or any finish, will do. */
  setCode?: string
  finish?: CardFinish
}

export type WantLine =
  | { kind: "card"; want: TradeWant; printings: readonly CatalogPrinting[] }
  | { kind: "unknown"; text: string }

type FindPrintings = (name: string) => readonly CatalogPrinting[]

const LEAD_IN = /^(?:i(?:['’]m| am)?\s+)?(?:want|need|looking for)\s+/i
const QUANTITY = /^(\d{1,3})\s*x?\s+(.+)$/i
const ANY_PRINTING =
  /[\s,]+(?:of\s+|in\s+|from\s+)?any\s+(?:printing|version|set|edition|finish)s?$/i
const SET = /\s+(?:\(([a-z0-9.-]{2,8})\)|([a-z0-9.-]{2,8}))(?:\s+#?[a-z]*\d+[a-z★]?)?$/i
const JOINT = /(\s*[,;&]\s*(?:and\s+)?|\s+and\s+)/i
// why: a card name can hold "and" or a comma, but each extra part joined costs another search.
const MAX_JOINED_PARTS = 4
const MAX_QUANTITY = 99

const FINISHES: readonly (readonly [CardFinish, string, RegExp])[] = [
  ["nonfoil", "nonfoil", /[\s(*]+non[- ]?foil[)*]*$/i],
  ["reverse_holo", "reverse holo", /[\s(*]+reverse(?:[- ]?(?:holo|foil))?[)*]*$/i],
  ["first_ed", "1st edition", /[\s(*]+(?:1st|first)[- ]?ed(?:ition)?[)*]*$/i],
  ["etched", "etched", /[\s(*]+etched(?:[- ]?foil)?[)*]*$/i],
  ["foil", "foil", /[\s(*]+(?:foil|\*?f)[)*]*$/i],
]

function readDetails(text: string, find: FindPrintings): WantLine | undefined {
  let name = text
  let finish: CardFinish | undefined
  for (;;) {
    const printings = find(name)
    if (printings.length)
      return { kind: "card", want: { name: printings[0].name, quantity: 1, finish }, printings }
    const styled = finish ? undefined : FINISHES.find(([, , pattern]) => pattern.test(name))
    const shorter = styled ? name.replace(styled[2], "") : name.replace(ANY_PRINTING, "")
    if (shorter === name) break
    if (styled) finish = styled[0]
    name = shorter
  }
  const set = SET.exec(name)
  const setCode = (set?.[1] ?? set?.[2])?.toLowerCase()
  if (!set || !setCode) return undefined
  const rest = readDetails(name.slice(0, set.index), find)
  if (rest?.kind !== "card" || rest.want.setCode) return undefined
  if (!rest.printings.some((printing) => printing.setCode.toLowerCase() === setCode))
    return undefined
  return { ...rest, want: { ...rest.want, finish: finish ?? rest.want.finish, setCode } }
}

function readCard(text: string, find: FindPrintings): WantLine | undefined {
  const asked = text.replace(LEAD_IN, "").trim()
  if (asked.length < 2) return undefined
  const whole = readDetails(asked, find)
  if (whole) return whole
  const counted = QUANTITY.exec(asked)
  const card = counted && readDetails(counted[2], find)
  if (card?.kind !== "card") return undefined
  const quantity = Math.min(MAX_QUANTITY, Math.max(1, Number(counted?.[1])))
  return { ...card, want: { ...card.want, quantity } }
}

/** why: "sol ring, and sword of fire and ice" splits on the same words a name can hold, so the longest run that names a card wins. */
function readLine(line: string, find: FindPrintings): WantLine[] {
  const parts = line.split(JOINT)
  const wants: WantLine[] = []
  let start = 0
  while (start < parts.length) {
    const text = parts[start].trim()
    if (!text) {
      start += 2
      continue
    }
    let end = Math.min(parts.length, start + MAX_JOINED_PARTS * 2 - 1)
    let card: WantLine | undefined
    for (; end > start; end -= 2) {
      card = readCard(parts.slice(start, end).join("").trim(), find)
      if (card) break
    }
    wants.push(card ?? { kind: "unknown", text: text.replace(LEAD_IN, "") })
    start = card ? end + 1 : start + 2
  }
  return wants
}

export function readWants(text: string, find: FindPrintings): WantLine[] {
  const found = new Map<string, readonly CatalogPrinting[]>()
  const findOnce: FindPrintings = (name) => {
    const known = found.get(name)
    if (known) return known
    const printings = find(name)
    found.set(name, printings)
    return printings
  }
  return text.split("\n").flatMap((line) => readLine(line, findOnce))
}

export function writeWants(lines: readonly WantLine[]) {
  return lines
    .map((line) => {
      if (line.kind === "unknown") return line.text
      const { name, quantity, setCode, finish } = line.want
      return [
        quantity > 1 ? quantity : "",
        name,
        setCode ? `(${setCode.toUpperCase()})` : "",
        finish ? FINISHES.find(([id]) => id === finish)?.[1] : "",
      ]
        .filter(Boolean)
        .join(" ")
    })
    .join("\n")
}
