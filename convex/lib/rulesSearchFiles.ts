// why: v1 names what installed apps can read: the word pieces, token count, and vector layout. A model that changes any of them publishes under a new version.
const FOLDER = "/datasets/rules-search/v1"

export const RULES_SEARCH_MANIFEST_PATH = `${FOLDER}/manifest.json`

export type RulesSearchFile = { id: string; bytes: number }

/** why: the model and every game's rules are listed together, so an app that holds a whole manifest never pairs a model with rules made by another. */
export type RulesSearchManifest = {
  model: RulesSearchFile
  games: Readonly<Record<string, RulesSearchFile>>
}

const FILE_ID = /^[0-9a-f]{32}$/

export const rulesSearchFilePath = (id: string) => `${FOLDER}/${id}.bin`

export const rulesSearchFiles = ({ model, games }: RulesSearchManifest) => [
  model,
  ...Object.values(games),
]

function decodeFile(value: unknown): RulesSearchFile {
  if (typeof value === "object" && value !== null) {
    const { id, bytes } = value as Record<string, unknown>
    if (typeof id === "string" && FILE_ID.test(id) && Number.isSafeInteger(bytes)) {
      return { id, bytes: bytes as number }
    }
  }
  throw new Error("Invalid rules search manifest")
}

export function decodeRulesSearchManifest(value: unknown): RulesSearchManifest {
  const { model, games } = Object(value) as Record<string, unknown>
  return {
    model: decodeFile(model),
    games: Object.fromEntries(
      Object.entries(Object(games) as object).map(([game, file]) => [game, decodeFile(file)]),
    ),
  }
}
