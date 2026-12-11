import * as Picker from "expo-image-picker";
import { saveCatalogPhoto, photoUri, removeFile } from "./files";

export async function chooseGalleryPhotos(): Promise<string[]> {
  const result = await Picker.launchImageLibraryAsync({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    allowsEditing: false,
    quality: 1,
  });
  return result.canceled ? [] : result.assets.map((asset) => asset.uri);
}

export async function withGalleryPhotos<T>(
  uris: readonly string[],
  save: (paths: string[]) => Promise<T>,
): Promise<T> {
  const paths: string[] = [];
  try {
    for (const uri of uris) paths.push(await saveCatalogPhoto(uri));
    return await save(paths);
  } catch (error) {
    await Promise.allSettled(paths.map((path) => removeFile(photoUri(path)!)));
    throw error;
  }
}
