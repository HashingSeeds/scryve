import { Platform, Share } from "react-native"
import * as Clipboard from "expo-clipboard"

export async function shareLink(url: string, message: string): Promise<"shared" | "copied"> {
  // why: browsers without a share sheet (desktop Firefox) reject Share.share, so the link is copied instead.
  if (Platform.OS === "web" && typeof navigator.share !== "function") {
    if (!(await Clipboard.setStringAsync(url))) throw new Error("The clipboard refused the link")
    return "copied"
  }
  // why: the message already holds the link; also passing `url` makes iOS Messages attach it twice.
  await Share.share({ message }).catch((cause: unknown) => {
    // why: closing the browser's share sheet rejects with AbortError, which is not a failure.
    if (!(cause instanceof Error && cause.name === "AbortError")) throw cause
  })
  return "shared"
}
