import { FEATURED_GAME_TYPES, gameTypeId, MORE_GAME_TYPES, type GameType } from "./gameTypes"
import { COMMANDER_SEATS, type LaunchDestination, type LocalSettings } from "./localPersistence"
import { defaultStartingLife, storedPlaySystem, type PlaySystemId } from "./playSystems"
import { isCommanderFormat } from "../../../convex/lib/gameRules"

const HEAD_TO_HEAD_SEATS = 2

export interface WelcomeAnswers {
  gamesInOrderPicked: readonly (PlaySystemId | undefined)[]
  launchDestination: LaunchDestination
  /** why: absent when the question wasn't shown, so Rules can still offer it later. */
  rulesSearch?: boolean
}

export type NewestDeck = { game?: string; format?: string }

function answered(settings: LocalSettings): LocalSettings {
  const { askWhatYouPlay: _asked, ...rest } = settings
  return rest
}

function startingAs(settings: LocalSettings, { system, format }: GameType): LocalSettings {
  const { defaultSystem: _system, defaultFormat: _format, ...rest } = settings
  const defaultPlayerCount = isCommanderFormat(system, format)
    ? COMMANDER_SEATS
    : HEAD_TO_HEAD_SEATS
  return {
    ...rest,
    ...(system ? { defaultSystem: system, defaultFormat: format } : {}),
    defaultPlayerCount,
    defaultStartingLife: defaultStartingLife(system, format, defaultPlayerCount),
  }
}

export function settingsForWelcome(
  settings: LocalSettings,
  { gamesInOrderPicked: games, launchDestination }: WelcomeAnswers,
): LocalSettings {
  const first = FEATURED_GAME_TYPES.find((type) => !type.variant && type.system === games[0])
  const playedSystems = games.filter((system) => system !== undefined)
  return {
    ...(games.length > 0 && first ? startingAs(answered(settings), first) : answered(settings)),
    ...(playedSystems.length > 0 ? { playedSystems } : {}),
    launchDestination,
  }
}

/** why: settings stay on the device, so a returning player's newest deck stands in for the game they start with. */
export function settingsForReturning(
  settings: LocalSettings,
  newestDeck: NewestDeck | undefined,
): LocalSettings {
  const id = newestDeck && gameTypeId(storedPlaySystem(newestDeck.game), newestDeck.format)
  const type = [...FEATURED_GAME_TYPES, ...MORE_GAME_TYPES].find(
    (candidate) => candidate.system && candidate.id === id,
  )
  return type ? startingAs(answered(settings), type) : answered(settings)
}
