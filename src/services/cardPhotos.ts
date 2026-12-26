import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { cardFooterLimit, findCardPhotoBottom } from "../domain/cardCrop";
import type { CompleteCard, ImportDraft, OcrResult, SavedPhoto } from "../domain/types";
import { photoUri, removeFile, savePhoto } from "./files";

export async function saveCardPhoto(uri: string, ocr: OcrResult): Promise<SavedPhoto> {
  const limit = cardFooterLimit(ocr);
  let bottom: number | undefined;
  if (limit !== undefined) {
    try {
      const sample = await nativeApi().sampleCardPhoto?.(uri);
      if (sample) bottom = findCardPhotoBottom(sample, limit);
    } catch {
      // A photo can still be saved if the edge cannot be detected.
    }
  }
  return bottom === undefined ? savePhoto(uri) : savePhoto(uri, bottom);
}

export async function saveImportedCard(
  repo: CatalogRepository,
  card: CompleteCard,
  uri: string,
  ocr: OcrResult,
  draft?: ImportDraft,
) {
  let photo: SavedPhoto | undefined;
  try {
    return await repo.saveCompleteCard(card, async () => {
      photo = await saveCardPhoto(uri, ocr);
      return photo;
    }, draft);
  } catch (error) {
    if (photo) {
      await Promise.allSettled([photo.photoPath, photo.thumbnailPath].map((path) => removeFile(photoUri(path)!)));
    }
    throw error;
  }
}
