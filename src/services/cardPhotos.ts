import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { cardFooterLimit, findCardPhotoBottom } from "../domain/cardCrop";
import { findSplitPhotoBounds, type readSharedPriceCards } from "../domain/splitCards";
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

export async function saveSplitCards(
  repo: CatalogRepository,
  uri: string,
  plan: NonNullable<ReturnType<typeof readSharedPriceCards>>,
): Promise<("created" | "updated")[] | undefined> {
  const sample = await nativeApi().sampleCardPhoto?.(uri);
  const photos = sample && findSplitPhotoBounds(sample, plan);
  if (!photos || photos.length !== plan.cards.length) return;
  const staged: SavedPhoto[] = [];
  try {
    return await repo.saveCompleteCards(plan.cards.map((card, i) => ({
      card,
      preparePhoto: async () => {
        const photo = await savePhoto(uri, photos[i]);
        staged.push(photo);
        return photo;
      },
    })));
  } catch (error) {
    await Promise.allSettled(staged.flatMap((photo) =>
      [photo.photoPath, photo.thumbnailPath].map((path) => removeFile(photoUri(path)!))));
    throw error;
  }
}
