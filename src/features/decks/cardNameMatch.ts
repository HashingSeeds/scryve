import {
  cardScanSpec,
  cardTitleVariants,
  NAME_LINES_FROM_CARD_TOP,
  type CollectorScanProfile,
} from "./cardScan"
import { delay } from "../../utils/delay"

const SHORTLIST_SIZE = 40
const MIN_SIMILARITY = 0.85
const MIN_LEAD_OVER_RUNNER_UP = 0.05
const TYPED_SHORTLIST_SIZE = 300
const MIN_TYPED_SIMILARITY = 0.6
const WORD_START_WEIGHT = 0.95
const PART_WORD_WEIGHT = 0.97
const GOOD_IN_ORDER = 0.9
const NAME_BAND_LINES = 3
// why: a stylized name can wrap over more rows than the title band normally holds.
const JOIN_BAND_LINES = 5
const MIN_SHARED_TRIGRAMS = 0.3

export type CardNameIndex = {
  names: string[]
  faces: {
    key: string
    nameIndex: number
    wholeName: boolean
    trigramCount: number
    printedName?: string
  }[]
  facesByTrigram: Map<string, number[]>
  exactByKey?: Map<string, number>
}

export type CardNameMatch = {
  name: string
  similarity: number
  printedName?: string
  matchedOneFace?: true
}

export function nameFromYugiohEffect(
  index: CardNameIndex,
  lines: readonly string[],
): CardNameMatch | undefined {
  const text = lines.join(" ").replace(/[“”]/g, '"').replace(/\s+/g, " ")
  let name: string | undefined
  for (const clause of text.split(/\byou can only /i).slice(1)) {
    const limit = clause.match(
      /^(?:use (?:each of the following effects|each effect|this effect|the effect) of "(.+?)" once|(?:activate 1|use 1 of the following effects of) "(.+?)"|use 1 "(.+?)" effect) per turn\b/i,
    )
    if (!limit) continue
    const [, effect, activation, sharedEffect] = limit
    const key = matchKey(effect ?? activation ?? sharedEffect)
    if (key.length < 3) continue
    const faceIndex = index.exactByKey?.get(key)
    if (faceIndex === undefined) continue
    const face = index.faces[faceIndex]
    if (!face.wholeName) continue
    const ambiguous = index.facesByTrigram.get(`  ${key[0]}`)?.some((otherIndex) => {
      const other = index.faces[otherIndex]
      return other.wholeName && other.key === key && other.nameIndex !== face.nameIndex
    })
    if (ambiguous) return undefined
    const candidate = index.names[face.nameIndex]
    if (name && candidate !== name) return undefined
    name = candidate
  }
  // why: rules text has less authority than a title, so it needs two frames to add the card.
  return name ? { name, similarity: 0.99 } : undefined
}

const NON_ASCII = /[^\x00-\x7f]/
const JAPANESE_SCRIPT = /[\u3040-\u30ff\u4e00-\u9fff\uff65-\uff9f]/

function foldAccents(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/æ/g, "ae")
}

/** why: the Magic file keys 30k names on load, and Unicode normalization is slow on Hermes. */
export function matchKey(text: string) {
  if (NON_ASCII.test(text) && JAPANESE_SCRIPT.test(text)) {
    return text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, " ")
      .trim()
  }
  const folded = NON_ASCII.test(text) ? foldAccents(text) : text.toLowerCase()
  return folded.replace(/[^a-z0-9]+/g, " ").trim()
}

function trigrams(key: string) {
  const padded = `  ${key} `
  const grams = new Set<string>()
  for (let start = 0; start + 3 <= padded.length; start++) grams.add(padded.slice(start, start + 3))
  return grams
}

let previousRow = new Int32Array(64)
let currentRow = new Int32Array(64)

function similarity(a: string, b: string) {
  if (previousRow.length <= b.length) {
    previousRow = new Int32Array(b.length * 2)
    currentRow = new Int32Array(b.length * 2)
  }
  let previous = previousRow
  let current = currentRow
  for (let j = 0; j <= b.length; j++) previous[j] = j
  for (let i = 1; i <= a.length; i++) {
    current[0] = i
    const letter = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const replace = previous[j - 1] + (letter === b.charCodeAt(j - 1) ? 0 : 1)
      const remove = previous[j] + 1
      const insert = current[j - 1] + 1
      current[j] =
        replace < remove ? (replace < insert ? replace : insert) : remove < insert ? remove : insert
    }
    ;[previous, current] = [current, previous]
  }
  return 1 - previous[b.length] / Math.max(a.length, b.length, 1)
}

type PrintedAlternates = readonly (readonly [printed: string, name: string])[]

const INDEX_SLICE_NAMES = 2000

function* indexNamesInSlices(
  names: string[],
  printedAlternates: PrintedAlternates,
): Generator<void, CardNameIndex> {
  const faces: CardNameIndex["faces"] = []
  const facesByTrigram = new Map<string, number[]>()
  const exactByKey = new Map<string, number>()
  const nameIndexes = new Map<string, number>()
  function addFace(face: Omit<CardNameIndex["faces"][number], "trigramCount">) {
    const grams = trigrams(face.key)
    const faceIndex = faces.push({ ...face, trigramCount: grams.size }) - 1
    const previous = exactByKey.get(face.key)
    if (previous === undefined || (face.wholeName && !faces[previous].wholeName)) {
      exactByKey.set(face.key, faceIndex)
    }
    for (const gram of grams) {
      const posting = facesByTrigram.get(gram)
      if (posting) posting.push(faceIndex)
      else facesByTrigram.set(gram, [faceIndex])
    }
  }
  for (const [nameIndex, name] of names.entries()) {
    nameIndexes.set(name, nameIndex)
    for (const face of new Set([name, ...name.split(" // ")])) {
      addFace({ key: matchKey(face), nameIndex, wholeName: face === name })
    }
    if (nameIndex % INDEX_SLICE_NAMES === INDEX_SLICE_NAMES - 1) yield
  }
  for (const [alternateIndex, [printedName, name]] of printedAlternates.entries()) {
    const nameIndex = nameIndexes.get(name)
    const key = matchKey(printedName)
    if (nameIndex !== undefined && key) addFace({ key, nameIndex, wholeName: true, printedName })
    if (alternateIndex % INDEX_SLICE_NAMES === INDEX_SLICE_NAMES - 1) yield
  }
  return { names, faces, facesByTrigram, exactByKey }
}

export function cardNameIndex(names: string[], printedAlternates: PrintedAlternates = []) {
  const slices = indexNamesInSlices(names, printedAlternates)
  let slice = slices.next()
  while (!slice.done) slice = slices.next()
  return slice.value
}

/** why: indexing every Magic name in one block froze the opening scanner for most of a second. */
export async function loadCardNameIndex(names: string[], printedAlternates?: PrintedAlternates) {
  const slices = indexNamesInSlices(names, printedAlternates ?? [])
  let slice = slices.next()
  while (!slice.done) {
    await delay(0)
    slice = slices.next()
  }
  return slice.value
}

export function catalogNames(catalog: { names: string; alternateNames: string }) {
  const alternates = catalog.alternateNames
    .split("\n")
    .map((line) => line.split("\t"))
    .flatMap(([printed, name]) => (printed && name ? [[printed, name] as const] : []))
  return [catalog.names.split("\n"), alternates] as const
}

export function catalogNameIndex(catalog: { names: string; alternateNames: string }) {
  return cardNameIndex(...catalogNames(catalog))
}

function endsOnWholeWord(face: string, end: number) {
  if (end === face.length) return true
  const possessive =
    face.startsWith(" s", end) && (end + 2 === face.length || face[end + 2] === " ")
  return face[end] === " " && !possessive
}

function bestSliceSimilarity(query: string, face: string, laterWordWeight = WORD_START_WEIGHT) {
  let best = 0
  for (let start = 0; start < face.length; start++) {
    if (start > 0 && face[start - 1] !== " ") continue
    const end = start + query.length
    const score =
      similarity(query, face.slice(start, end)) *
      (start ? laterWordWeight : 1) *
      (endsOnWholeWord(face, end) ? 1 : PART_WORD_WEIGHT)
    if (score > best) best = score
  }
  return best
}

function anyOrderSimilarity(words: string[], face: string) {
  let matched = 0
  let letters = 0
  for (const word of words) {
    matched += bestSliceSimilarity(word, face, 1) * word.length
    letters += word.length
  }
  return matched / letters
}

function typedSimilarity(query: string, face: string) {
  return Math.max(similarity(query, face), bestSliceSimilarity(query, face))
}

let sharedScratch = new Uint16Array(0)
let overlapScratch = new Float64Array(0)

function rankedNames(index: CardNameIndex, line: string, typed = false) {
  const key = matchKey(line)
  if (key.length < 3) return []
  const lineTrigrams = trigrams(key)
  if (sharedScratch.length < index.faces.length) {
    sharedScratch = new Uint16Array(index.faces.length)
    overlapScratch = new Float64Array(index.faces.length)
  }
  const shared = sharedScratch
  const touched: number[] = []
  for (const gram of lineTrigrams)
    for (const faceIndex of index.facesByTrigram.get(gram) ?? [])
      if (shared[faceIndex]++ === 0) touched.push(faceIndex)
  const shortlistSize = typed ? TYPED_SHORTLIST_SIZE : SHORTLIST_SIZE
  // why: sorting every face that shares one trigram cost most of a scan frame; a scanned name shares far more.
  let candidates = typed
    ? touched
    : touched.filter((faceIndex) => shared[faceIndex] >= lineTrigrams.size * MIN_SHARED_TRIGRAMS)
  if (typed) {
    const facesSharing = new Uint32Array(lineTrigrams.size + 1)
    for (const faceIndex of touched) facesSharing[shared[faceIndex]]++
    let minShared = lineTrigrams.size
    let count = facesSharing[minShared]
    while (minShared > 1 && count < shortlistSize) count += facesSharing[--minShared]
    candidates = touched.filter((faceIndex) => shared[faceIndex] >= minShared)
  }
  const overlap = overlapScratch
  for (const faceIndex of candidates)
    overlap[faceIndex] = typed
      ? shared[faceIndex] / lineTrigrams.size - index.faces[faceIndex].trigramCount / 1e4
      : shared[faceIndex] /
        (lineTrigrams.size + index.faces[faceIndex].trigramCount - shared[faceIndex])
  const bestByName = new Map<
    number,
    { similarity: number; wholeName: boolean; face: string; printedName?: string }
  >()
  const shortlist = candidates.sort((a, b) => overlap[b] - overlap[a]).slice(0, shortlistSize)
  for (const faceIndex of touched) shared[faceIndex] = 0
  const keep = (faceIndex: number, similarity: number) => {
    const face = index.faces[faceIndex]
    const current = bestByName.get(face.nameIndex)
    if (!current || similarity > current.similarity)
      bestByName.set(face.nameIndex, {
        similarity,
        wholeName: face.wholeName,
        face: face.key,
        printedName: face.printedName,
      })
  }
  let best = 0
  for (const faceIndex of shortlist) {
    const score = (typed ? typedSimilarity : similarity)(key, index.faces[faceIndex].key)
    best = Math.max(best, score)
    keep(faceIndex, score)
  }
  const words = key.split(" ")
  if (typed && words.length > 1 && best < GOOD_IN_ORDER)
    for (const faceIndex of shortlist)
      keep(faceIndex, anyOrderSimilarity(words, index.faces[faceIndex].key))
  return [...bestByName]
    .map(([nameIndex, score]) => ({ nameIndex, ...score }))
    .sort((a, b) => b.similarity - a.similarity || Number(b.wholeName) - Number(a.wholeName))
}

export function firstUnambiguousCardName(
  index: CardNameIndex,
  lines: string[],
): CardNameMatch | undefined {
  for (const line of lines) {
    const exactKey = matchKey(line)
    const exactFaceIndex = exactKey.length >= 3 ? index.exactByKey?.get(exactKey) : undefined
    if (exactFaceIndex !== undefined) {
      const exactFace = index.faces[exactFaceIndex]
      if (exactFace.wholeName) {
        return {
          name: index.names[exactFace.nameIndex],
          similarity: 1,
          ...(exactFace.printedName ? { printedName: exactFace.printedName } : {}),
        }
      }
    }
    const [best, ...others] = rankedNames(index, line)
    const runnerUp = others.find((other) => other.face !== best?.face)
    if (!best || best.similarity < MIN_SIMILARITY) continue
    const exactWholeName = best.similarity === 1 && best.wholeName
    if (
      !exactWholeName &&
      runnerUp &&
      best.similarity - runnerUp.similarity < MIN_LEAD_OVER_RUNNER_UP
    )
      continue
    return {
      name: index.names[best.nameIndex],
      similarity: best.similarity,
      ...(best.printedName ? { printedName: best.printedName } : {}),
      ...(best.wholeName ? {} : { matchedOneFace: true as const }),
    }
  }
  return undefined
}

function looksLikeTypeLine(line: string, profile: CollectorScanProfile = "magic") {
  const spec = cardScanSpec(profile)
  const words = matchKey(line).split(" ")
  return words.some((word) => {
    const bare = spec.titleAfterTypeLine ? word.replace(/^[^a-z]+/, "") : word
    return (
      spec.exactStopWords?.includes(bare) ||
      (bare.length >= spec.stopWordMinLength &&
        spec.stopWords.some(
          (stop) => similarity(bare.slice(0, stop.length), stop) >= spec.stopWordSimilarity,
        ))
    )
  })
}

/**
 * why: a card peeking out from behind the front one shows its name above the front card's,
 * so the lowest name in the title band wins. The front card's type line ends the band, which
 * keeps rules text like "Vigilance" out.
 */
// why: the first rows hold the title, and cleanup drops rows that are no text, so it runs per row.
function titleRows(
  rowsFromCardTop: string[][],
  count: number,
  profile: CollectorScanProfile = "magic",
) {
  const rows: { whole: string[]; firstPiece: string[]; rawWhole: string; rawFirst?: string }[] = []
  for (const row of rowsFromCardTop) {
    if (rows.length >= count) break
    const [rawWhole = "", rawFirst] = row
    const whole = cardTitleVariants(rawWhole, profile)
    const firstPiece = rawFirst ? cardTitleVariants(rawFirst, profile) : []
    if (whole.length || firstPiece.length) {
      rows.push({ whole, firstPiece, rawWhole, rawFirst })
    }
  }
  return rows
}

const lorcanaBaseKeys = new WeakMap<CardNameIndex, Set<string>>()

function lorcanaCharacterBaseKeys(index: CardNameIndex) {
  let keys = lorcanaBaseKeys.get(index)
  if (keys) return keys
  keys = new Set<string>()
  for (const name of index.names) {
    const separator = name.indexOf(" - ")
    if (separator > 0) keys.add(matchKey(name.slice(0, separator)))
  }
  lorcanaBaseKeys.set(index, keys)
  return keys
}

function lorcanaTitleMatch(
  index: CardNameIndex,
  fragments: readonly string[],
): CardNameMatch | undefined {
  if (fragments.length === 0) return undefined
  const joined = fragments.join(" ")
  const variants = cardTitleVariants(joined, "lorcana")
  const lines = variants.length > 0 ? variants : [joined]
  const candidateKeys = lines.map(matchKey).filter(Boolean)
  // why: a character's base name can be one letter from a standalone card title ("Magical Maid 4" vs "Magical Aid"); never let a bare base resolve before its subtitle row arrives.
  const baseKeys = lorcanaCharacterBaseKeys(index)
  if (candidateKeys.some((key) => baseKeys.has(key))) return undefined
  const match = firstUnambiguousCardName(index, lines)
  if (!match) return undefined
  const catalogKey = matchKey(match.name)
  if (
    catalogKey &&
    !candidateKeys.includes(catalogKey) &&
    candidateKeys.every((key) => catalogKey.startsWith(`${key} `) || catalogKey.endsWith(` ${key}`))
  )
    return undefined
  return match
}

/**
 * why: Lorcana character titles print the character name and subtitle on separate rows before
 * the type line, and some subtitles are also standalone item/action titles ("Helping Hand",
 * "Maurice's Workshop"). Join the title rows together before matching so a subtitle never
 * resolves by itself and a bare character name never guesses among versions.
 */
function lorcanaNamesFromCardTop(index: CardNameIndex, rowsFromCardTop: string[][]) {
  const fragments: string[] = []
  let best: CardNameMatch | undefined
  for (const row of rowsFromCardTop.slice(0, JOIN_BAND_LINES)) {
    const text = (row[0] ?? "").trim()
    if (!text) continue
    const match = lorcanaTitleMatch(index, [...fragments, text])
    if (match && (!best || match.similarity > best.similarity)) best = match
    if (looksLikeTypeLine(text, "lorcana")) break
    fragments.push(text)
  }
  return { match: best, peeking: [], sublineSuspect: false }
}

/**
 * why: a card peeking out from behind the front one shows its name above the front card's,
 * so the lowest name in the title band wins. Returning the peeking names above it lets the
 * scanner keep their cooldown warm while they remain visible behind the stack.
 */
export function namesFromCardTop(
  index: CardNameIndex,
  rowsFromCardTop: string[][],
  profile: CollectorScanProfile = "magic",
) {
  if (profile === "lorcana") return lorcanaNamesFromCardTop(index, rowsFromCardTop)
  let lowest: CardNameMatch | undefined
  const seenNames: string[] = []
  const afterTypeLine = cardScanSpec(profile).titleAfterTypeLine
  let sawTypeLine = false
  let matchedAfterType = false
  let matchedLastRow = false
  const rows = titleRows(rowsFromCardTop, NAME_BAND_LINES, profile)
  for (const [rowIndex, { whole, firstPiece, rawWhole, rawFirst }] of rows.entries()) {
    const afterFirstPiece =
      rawFirst && rawWhole.startsWith(rawFirst) ? rawWhole.slice(rawFirst.length) : rawWhole
    const name =
      firstUnambiguousCardName(index, whole) ??
      (firstPiece.length && !looksLikeTypeLine(afterFirstPiece, profile)
        ? firstUnambiguousCardName(index, firstPiece)
        : undefined)
    const strippedWhole = whole.at(-1) ?? rawWhole
    const typeLine = !name && looksLikeTypeLine(strippedWhole, profile)
    if (typeLine) sawTypeLine = true
    if (!name && typeLine && !afterTypeLine) break
    if (name) {
      if (!seenNames.includes(name.name)) seenNames.push(name.name)
      const afterType = afterTypeLine && sawTypeLine
      matchedLastRow = rowIndex === rows.length - 1
      if (afterType) {
        lowest = name
        matchedAfterType = true
        break
      }
      // why: a card printed under another name shows its real name below it, and the printed name is the one to show.
      if (!(name.name === lowest?.name && !name.printedName)) lowest = name
    }
  }
  if (afterTypeLine && sawTypeLine && !matchedAfterType) lowest = undefined
  if (!lowest && !(afterTypeLine && sawTypeLine)) {
    // why: a stylized name wraps over more rows than the title band holds ("FIGHT" / "AND" / "DIE" / "WITH" / "ME!!!"), and only a miss pays for the join.
    const fragments: string[] = []
    for (const row of rowsFromCardTop.slice(0, JOIN_BAND_LINES)) {
      const text = row[0] ?? ""
      if (!text) continue
      if (looksLikeTypeLine(text, profile)) break
      fragments.push(text)
    }
    for (let end = 2; end <= fragments.length; end++) {
      const joined = fragments.slice(0, end).join(" ")
      const name = firstUnambiguousCardName(index, cardTitleVariants(joined, profile))
      if (name) {
        lowest = name
        break
      }
    }
  }
  const peeking = lowest ? seenNames.filter((name) => name !== lowest.name) : []
  const sublineSuspect = Boolean(lowest && afterTypeLine && matchedLastRow)
  return { match: lowest, peeking, sublineSuspect }
}

export function nameFromCardTop(
  index: CardNameIndex,
  rowsFromCardTop: string[][],
  profile: CollectorScanProfile = "magic",
) {
  return namesFromCardTop(index, rowsFromCardTop, profile).match
}

export function closestNamesFromCardTop(
  index: CardNameIndex,
  rowsFromCardTop: string[][],
  count: number,
  profile: CollectorScanProfile = "magic",
): string[] {
  const best = new Map<number, number>()
  for (const { whole } of titleRows(rowsFromCardTop, NAME_LINES_FROM_CARD_TOP, profile)) {
    const reading = whole[0]
    if (!reading) continue
    for (const { nameIndex, similarity: score } of rankedNames(index, reading))
      if (score > (best.get(nameIndex) ?? -1)) best.set(nameIndex, score)
  }
  return [...best]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([nameIndex]) => index.names[nameIndex])
}

export function searchCardNames(
  index: CardNameIndex,
  query: string,
  limit: number,
  popularityRank?: (name: string) => number,
) {
  const key = matchKey(query)
  return rankedNames(index, query, true)
    .filter((match) => match.similarity >= MIN_TYPED_SIMILARITY)
    .map((match) => {
      const name = index.names[match.nameIndex]
      const exact = match.wholeName && match.face === key
      return { ...match, name, exact, rank: popularityRank?.(name) ?? 0 }
    })
    .sort(
      (a, b) =>
        Number(b.exact) - Number(a.exact) ||
        b.similarity - a.similarity ||
        Number(b.wholeName) - Number(a.wholeName) ||
        a.rank - b.rank ||
        a.name.length - b.name.length,
    )
    .slice(0, limit)
    .map(({ name }) => name)
}
