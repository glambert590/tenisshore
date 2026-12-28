import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { cardFooterLimit, findCardPhotoBottom, findFramedCardBottom } from "../domain/cardCrop";
import { completeSplitCard, findColumnPhotoBounds, readProductColumns } from "../domain/splitCards";
import { findPriceBadges, hasCompetingPrices, readCompactLabel, readCompactSheet, sharedFooterPrice } from "../domain/compactCards";
import { readGridCards } from "../domain/gridCards";
import type { CardLabel } from "../domain/cardLabels";
import { samePhoto } from "../domain/importBatch";
import { productKey } from "../domain/catalog";
import type { CompleteCard, ImportDraft, OcrResult, SavedPhoto } from "../domain/types";
import { photoUri, removeFile, savePhoto } from "./files";

async function detectCardBottom(uri: string, ocr: OcrResult): Promise<number | undefined> {
  const limit = cardFooterLimit(ocr);
  let bottom: number | undefined;
  if (limit !== undefined) {
    try {
      const native = nativeApi();
      const sample = await native.sampleCardPhoto?.(uri);
      if (sample) bottom = findCardPhotoBottom(sample, limit);
      if (bottom === undefined) {
        const large = await native.sampleProductSheet?.(uri);
        if (large) bottom = findCardPhotoBottom(large, limit) ?? findFramedCardBottom(ocr, large);
      }
    } catch {
      // A photo can still be saved if the edge cannot be detected.
    }
  }
  return bottom;
}

export async function saveCardPhoto(uri: string, ocr: OcrResult): Promise<SavedPhoto> {
  const bottom = await detectCardBottom(uri, ocr);
  return bottom === undefined ? savePhoto(uri) : savePhoto(uri, bottom);
}

export async function repairMatchingCardPhoto(
  repo: CatalogRepository, code: string, brand: string, original: string, ocr: OcrResult,
) {
  let staged: SavedPhoto | undefined;
  try {
    await repo.repairPrimaryPhoto(code, brand, async (path) => {
      const existing = photoUri(path)!;
      const native = nativeApi();
      const [saved, incoming] = await Promise.all([
        native.photoSignature(existing), native.photoSignature(original),
      ]);
      if (!samePhoto(saved, incoming)) return;
      const bottom = await detectCardBottom(existing, ocr);
      if (bottom === undefined) return;
      staged = await savePhoto(existing, bottom);
      return staged;
    });
  } catch {
    if (staged) {
      await Promise.allSettled([staged.photoPath, staged.thumbnailPath].map((path) => removeFile(photoUri(path)!)));
    }
  }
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
  const bounds = columns && findColumnPhotoBounds(sample, columns);
  const grid = columns && bounds && bounds.length === columns.cards.length
    ? columns.cards.map((card, index) => ({ ...card, bounds: bounds[index] }))
    : readGridCards(ocr, sample, labels);
  const compact = grid ? undefined : readCompactSheet(ocr, sample);
  if (compact) {
    const variants = new Set(compact.flatMap(({ patch }) => patch.variant ? [patch.variant] : []));
    for (const { patch, labelBands } of compact) {
      if (patch.variant) continue;
      const readings = new Map<string, NonNullable<ReturnType<typeof readCompactLabel>>>();
      for (const { left, top, right, bottom } of labelBands) {
        try {
          const local = await native.recognizeCompactLabel?.(uri, [left, top, right, bottom]);
          const reading = local && readCompactLabel(local);
          if (reading) readings.set(`${reading.variant}:${reading.availableSizes[0]}`, reading);
        } catch {
          // Keep the crop pending even when Android cannot read a label.
        }
      }
      const recovered = readings.size === 1 ? readings.values().next().value : undefined;
      if (recovered && !variants.has(recovered.variant)) {
        Object.assign(patch, recovered);
        variants.add(recovered.variant);
      }
    }
  }
  const regions = grid ?? compact?.map((card) => ({ ...card, ocr }));
  if (!regions?.length) return;
  if (regions.every(({ patch }) => patch.priceCents == null) && !hasCompetingPrices(ocr)) {
    const scanTop = Math.max(0.67, ...regions.map(({ bounds }) => bounds.bottom + 0.008));
    if (scanTop < 0.94) {
      try {
        const badges = findPriceBadges(sample, scanTop);
        const candidateBounds = badges.length ? badges : [{ left: 0, top: scanTop, right: 1, bottom: 1 }];
        const prices: number[] = [];
        for (const bounds of candidateBounds) {
          const footer = await native.recognizePriceFooter?.(uri, [bounds.left, bounds.top, bounds.right, bounds.bottom]);
          if (footer && hasCompetingPrices(footer)) { prices.length = 0; break; }
          const recovered = footer && sharedFooterPrice(footer, 0);
          if (recovered !== undefined) prices.push(recovered);
        }
        if (prices.length === 1) {
          for (const { patch } of regions) patch.priceCents = prices[0];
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
          ...(compact && !region.patch.variant ? { requiresVariant: true } : {}),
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
