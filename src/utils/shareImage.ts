import { Platform, Share } from "react-native"
import { requireOptionalNativeModule } from "expo"
import { File, Paths } from "expo-file-system"

// why: updates reach binaries built before expo-sharing; they lack its native module, and its JS throws on import there.
// why: iOS shares through Share and excludes expo-sharing from autolinking (package.json), so adding it kept the iOS runtime.
const hasExpoSharing = requireOptionalNativeModule("ExpoSharing") !== null

export const canShareImage = hasExpoSharing || Platform.OS === "ios"

export type ShareOutcome = "shared" | "dismissed" | "unreported"

export async function shareImage(
  base64: string,
  fileName: string,
  caption: string,
): Promise<ShareOutcome> {
  const file = new File(Paths.cache, fileName)
  await file.write(base64, { encoding: "base64" })
  if (Platform.OS === "ios") {
    const { action } = await Share.share({ url: file.uri, message: caption })
    return action === Share.sharedAction ? "shared" : "dismissed"
  }
  // why: expo-sharing sends Android only the file and never says whether it was sent, so the caption and outcome stay behind.
  const { shareAsync } = await import("expo-sharing")
  await shareAsync(file.uri, { mimeType: "image/png" })
  return "unreported"
}
