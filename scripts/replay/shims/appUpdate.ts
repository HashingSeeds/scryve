// why: the replay harness imports catalogSync, whose appUpdate import pulls react-native.
export function prereleaseBuild() {
  return false
}
