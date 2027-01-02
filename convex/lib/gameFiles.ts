/** why: v1 names what installed apps can read, such as the word pieces, input size and file layout. A model that changes any of them publishes under a new version. */
export const GAME_FILE_FOLDERS = {
  rulesSearch: "/datasets/rules-search/v1",
  scanModel: "/datasets/scan-model/v1",
} as const

export type GameFilesFolder = (typeof GAME_FILE_FOLDERS)[keyof typeof GAME_FILE_FOLDERS]

export type GameFile = { id: string; bytes: number }

/** why: the model and every game's file are listed together, so an app that holds a whole manifest never pairs a model with a file made by another. */
export type GameFilesManifest = {
  model: GameFile
  coreMl?: GameFile
  games: Readonly<Record<string, GameFile>>
}

const FILE_ID = /^[0-9a-f]{32}$/

export const gameFilesManifestPath = (folder: GameFilesFolder) => `${folder}/manifest.json`

export const gameFilePath = (folder: GameFilesFolder, id: string) => `${folder}/${id}.bin`

export const gameFilesIn = ({ model, coreMl, games }: GameFilesManifest) => [
  model,
  ...Object.values(games),
  ...(coreMl ? [coreMl] : []),
]

export function gameFileAt(pathname: string) {
  for (const folder of Object.values(GAME_FILE_FOLDERS)) {
    if (pathname === gameFilesManifestPath(folder)) return { folder, manifest: true }
    if (!pathname.startsWith(`${folder}/`) || !pathname.endsWith(".bin")) continue
    if (FILE_ID.test(pathname.slice(folder.length + 1, -4))) return { folder, manifest: false }
  }
  return undefined
}

function decodeFile(value: unknown): GameFile {
  if (typeof value === "object" && value !== null) {
    const { id, bytes } = value as Record<string, unknown>
    if (typeof id === "string" && FILE_ID.test(id) && Number.isSafeInteger(bytes)) {
      return { id, bytes: bytes as number }
    }
  }
  throw new Error("Invalid game files manifest")
}

export function decodeGameFilesManifest(value: unknown): GameFilesManifest {
  const { model, coreMl, games } = Object(value) as Record<string, unknown>
  return {
    model: decodeFile(model),
    ...(coreMl === undefined ? {} : { coreMl: decodeFile(coreMl) }),
    games: Object.fromEntries(
      Object.entries(Object(games) as object).map(([game, file]) => [game, decodeFile(file)]),
    ),
  }
}
