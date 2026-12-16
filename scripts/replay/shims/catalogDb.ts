// why: the replay harness runs production matching under tsx, where the native expo-sqlite catalog is unavailable; the web implementation is the same interface over memory.
export { catalogDb } from "../../../src/storage/catalogDb.web"
