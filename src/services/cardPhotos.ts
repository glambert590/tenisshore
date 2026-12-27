import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { cardFooterLimit, findCardPhotoBottom } from "../domain/cardCrop";
import { completeSplitCard, findSplitPhotoBounds, readProductColumns } from "../domain/splitCards";
import { findPriceBadge, hasCompetingPrices, readCompactSheet, sharedFooterPrice, sheetPhotoRegions } from "../domain/compactCards";
import { readGridCards } from "../domain/gridCards";
import type { CardLabel } from "../domain/cardLabels";
import { productKey } from "../domain/catalog";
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

export async function saveIndependentCards(
  repo: CatalogRepository, uri: string, ocr: OcrResult, labels: readonly CardLabel[], makeId: () => string,
) {
  const native = nativeApi();
  const sample = await native.sampleProductSheet?.(uri) ?? await native.sampleCardPhoto?.(uri);
  if (!sample) return;
  const columns = readProductColumns(ocr, labels);
  const bounds = columns && (findSplitPhotoBounds(sample, columns) ?? (() => {
    const boxes = sheetPhotoRegions(sample, columns.photoLimit, 0, 21).sort((a, b) => a.left - b.left);
    if (boxes.length !== columns.cards.length || boxes.some((box, i) =>
      (i > 0 && box.left < boxes[i - 1].right) || box.bottom >= sample.height * columns.photoLimit - 2 ||
      box.right - box.left < sample.width * 0.15)) return;
    return boxes.map((box) => ({
      left: Math.max(0, box.left - 1) / sample.width, right: Math.min(sample.width, box.right + 1) / sample.width,
      top: Math.max(0, box.top - 1) / sample.height, bottom: (box.bottom + 1) / sample.height,
    }));
  })());
  const regions = columns && bounds && bounds.length === columns.cards.length
    ? columns.cards.map((card, index) => ({ ...card, bounds: bounds[index] }))
    : readGridCards(ocr, sample, labels) ?? readCompactSheet(ocr, sample)?.map((card) => ({ ...card, ocr }));
  if (!regions?.length) return;
  if (regions.every(({ patch }) => patch.variant && patch.priceCents == null) && !hasCompetingPrices(ocr)) {
    const scanTop = Math.max(0.67, ...regions.map(({ bounds }) => bounds.bottom + 0.028));
    if (scanTop < 0.88) {
      try {
        const badge = findPriceBadge(sample, scanTop);
        const bounds = badge ?? { left: 0, top: scanTop, right: 1, bottom: 1 };
        const footer = await native.recognizePriceFooter?.(uri, [bounds.left, bounds.top, bounds.right, bounds.bottom]);
        const recovered = footer && sharedFooterPrice(footer, 0);
        if (recovered !== undefined) {
          for (const { patch } of regions) patch.priceCents = recovered;
        }
      } catch {
        // Keep the price editable in review if the second reading fails.
      }
    }
  }
  const drafts: ImportDraft[] = [];
  const staged: SavedPhoto[] = [];
  const entries: { card: CompleteCard; preparePhoto: () => Promise<SavedPhoto> }[] = [];
  const counts = new Map<string, number>();
  for (const { patch } of regions) {
    const card = completeSplitCard(patch);
    if (!card) continue;
    const key = productKey(card.code, card.brand, card.variant);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  try {
    for (const region of regions) {
      const preparePhoto = async () => {
        const photo = await savePhoto(uri, region.bounds);
        staged.push(photo);
        return photo;
      };
      const card = completeSplitCard(region.patch);
      if (card && counts.get(productKey(card.code, card.brand, card.variant)) === 1) {
        entries.push({ card, preparePhoto });
      } else {
        drafts.push({
          id: makeId(), kind: "card", imageUri: uri, ocr: region.ocr,
          columns: [], rows: [], cells: [], reviewed: false, splitProduct: true,
          patch: { ...region.patch, ...await preparePhoto() },
        });
      }
    }
    const outcomes = await repo.saveCompleteCards(entries, undefined, drafts);
    return { outcomes, drafts };
  } catch (error) {
    await Promise.allSettled(staged.flatMap((photo) =>
      [photo.photoPath, photo.thumbnailPath].map((path) => removeFile(photoUri(path)!))));
    throw error;
  }
}
