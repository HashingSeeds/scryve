// why: pricing reads the saved other-stores choice, whose storage pulls react-native; replays have no saved choice.
export const createMMKV = () => ({ getString: () => undefined, set: () => undefined })
export const useMMKVString = () => [undefined, () => undefined] as const
