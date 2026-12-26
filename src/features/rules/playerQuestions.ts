import { Asset } from "expo-asset"
import { File } from "expo-file-system"

import { parsePlayerQuestions } from "./comprehensiveRules"
import type { RemoteTextRules } from "./rulesCatalog"
import { runInSlices } from "./slices"

// why: an asset downloads once and stays cached, while in the JS bundle over a megabyte of questions would come down again with every update.
const FILES: Record<NonNullable<RemoteTextRules["playerQuestions"]>, number> = {
  mtg: require("./playerQuestions.mtg.txt"),
  fab: require("./playerQuestions.fab.txt"),
}

export async function readPlayerQuestions(game: keyof typeof FILES) {
  const { localUri } = await Asset.fromModule(FILES[game]).downloadAsync()
  if (!localUri) throw new Error(`No file for the ${game} player questions`)
  return runInSlices(parsePlayerQuestions(await new File(localUri).text()))
}
