import * as ImagePicker from "expo-image-picker"

export async function pickCoverPhoto(): Promise<{ body: Blob; type: string } | null> {
  const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.8 })
  const asset = result.canceled ? undefined : result.assets[0]
  if (!asset) return null
  const body = await (await fetch(asset.uri)).blob()
  return { body, type: asset.mimeType ?? body.type }
}
