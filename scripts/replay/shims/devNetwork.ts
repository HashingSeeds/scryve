// why: catalogSync's hooks import the dev offline switch, which pulls react-native; replays call no hooks.
export function useDevNetworkOffline() {
  return false
}
