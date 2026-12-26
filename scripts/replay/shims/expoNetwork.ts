// why: catalogSync's hooks import expo-network, whose expo runtime needs Metro globals; replays call no hooks.
export function useNetworkState() {
  return {}
}
