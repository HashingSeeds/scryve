import { File } from "expo-file-system"
import * as ImagePicker from "expo-image-picker"

export async function pickCoverPhoto(): Promise<{ body: Blob; type: string } | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsEditing: true,
    aspect: [40, 21],
    quality: 0.8,
  })
  const asset = result.canceled ? undefined : result.assets[0]
  return asset ? { body: new File(asset.uri), type: asset.mimeType ?? "image/jpeg" } : null
}
