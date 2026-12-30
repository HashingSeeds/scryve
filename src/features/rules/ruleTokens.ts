import vocabulary from "../../../modules/rule-encoder/vocab.json"

export const SEARCH_TOKENS = 32
const TOKEN_IDS = new Map(vocabulary.map((token, id) => [token, id]))
const UNKNOWN = TOKEN_IDS.get("[UNK]")!
const START = TOKEN_IDS.get("[CLS]")!
const END = TOKEN_IDS.get("[SEP]")!
const LONGEST_WORD = 100

function wordPieces(word: string): number[] {
  if (word.length > LONGEST_WORD) return [UNKNOWN]
  const pieces: number[] = []
  let start = 0
  while (start < word.length) {
    let end = word.length
    let id: number | undefined
    while (end > start && id === undefined) {
      id = TOKEN_IDS.get((start > 0 ? "##" : "") + word.slice(start, end))
      if (id === undefined) end--
    }
    if (id === undefined) return [UNKNOWN]
    pieces.push(id)
    start = end
  }
  return pieces
}

/** why: must split text exactly as the model's training did (BERT's uncased WordPiece), or the vectors stop lining up with the rules. */
export function ruleTokens(text: string, length = SEARCH_TOKENS): number[] {
  const words =
    text
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "")
      .match(/[\p{P}$+<=>^`|~]|[^\s\p{P}$+<=>^`|~]+/gu) ?? []
  const ids = [START, ...words.flatMap(wordPieces).slice(0, length - 2), END]
  return [...ids, ...Array<number>(length - ids.length).fill(0)]
}
