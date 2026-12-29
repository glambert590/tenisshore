import { parseSizeList, readCardMeasurements } from "./cardSizes.ts";
import { hasMultipleCardHeadings } from "./cardLabels.ts";
import { blankProduct, normalizeCode, parsePrice, productKey, validateProduct } from "./catalog.ts";
import type { ImportDraft, ProductPatch } from "./types.ts";

export function draftPriceText(draft: ImportDraft): string {
  return (
    draft.priceText ??
    (draft.patch.priceCents === undefined || draft.patch.priceCents === null
      ? ""
      : (draft.patch.priceCents / 100).toFixed(2))
  );
}
export function editDraftPrice(draft: ImportDraft, text: string): ImportDraft {
  return { ...draft, priceText: text, reviewed: false };
}
export function editDraftBrand(draft: ImportDraft, text: string): ImportDraft {
  return { ...draft, patch: { ...draft.patch, brand: text }, reviewed: false };
}
export function approveCardPatch(draft: ImportDraft): ProductPatch {
  const patch = { ...draft.patch, code: normalizeCode(draft.patch.code) };
  if (draft.requiresVariant && !patch.variant?.trim()) throw new Error("Indica el subcódigo de esta ficha.");
  if (patch.variant !== undefined) patch.variant = normalizeCode(patch.variant);
  patch.brand = patch.brand?.trim() || undefined;
  if (!patch.brand) throw new Error("Indica la marca para confirmar la ficha.");
  delete patch.priceCents;
  const price = draftPriceText(draft).trim();
  if (price) patch.priceCents = parsePrice(price);
  if (draft.sizeText !== undefined) {
    const value = draft.sizeText.trim();
    const cmValues = value.split(/[\s;]+/);
    patch.availableSizes = !value ? undefined : patch.sizeUnit === "cm"
      ? (cmValues.every((v) => /^\d+(?:[.,]\d{1,2})?$/.test(v) && Number(v.replace(",", ".")) > 0 && Number(v.replace(",", ".")) <= 40)
        ? [...new Set(cmValues.map((v) => Number(v.replace(",", "."))))].sort((a, b) => a - b) : undefined)
      : parseSizeList(value);
    if (value && !patch.availableSizes) throw new Error("Revisa el formato de las tallas.");
  }
  return patch;
}


export function recoverDraftMeasurements(draft: ImportDraft): ImportDraft {
  if (draft.kind !== "card" || draft.splitProduct || draft.reviewed || draft.sizeText !== undefined ||
      draft.patch.availableSizes !== undefined || hasMultipleCardHeadings(draft.ocr)) return draft;
  const measurements = readCardMeasurements(draft.ocr);
  if (!measurements || (!measurements.sizeUnit &&
      (!draft.patch.code || !draft.patch.brand || measurements.availableSizes.some((size) => size < 15 || size > 60)))) return draft;
  return { ...draft, patch: { ...draft.patch, ...measurements } };
}


export type ConfirmedCardFields = { brand: string; priceCents?: number | null };

export function inheritConfirmedFields(draft: ImportDraft, source: ImportDraft, fields: ConfirmedCardFields): ImportDraft {
  if (source.kind !== "card" || !source.splitProduct || draft.kind !== "card" ||
      !draft.splitProduct || draft.id === source.id || draft.imageUri !== source.imageUri) return draft;
  const addBrand = !draft.patch.brand?.trim();
  const addPrice = fields.priceCents != null && !draftPriceText(draft).trim();
  if (!addBrand && !addPrice) return draft;
  return {
    ...draft,
    ...(addPrice ? { priceText: undefined } : {}),
    patch: {
      ...draft.patch,
      ...(addBrand ? { brand: fields.brand } : {}),
      ...(addPrice ? { priceCents: fields.priceCents } : {}),
    },
  };
}

export function prepareInheritedCards(drafts: ImportDraft[], source: ImportDraft, confirmed: ProductPatch) {
  const brand = confirmed.brand?.trim();
  if (!brand) return { ready: [], pending: 0 };
  const related = drafts.map((draft) => ({ draft, inherited: inheritConfirmedFields(draft, source, { brand, priceCents: confirmed.priceCents }) }))
    .filter(({ draft, inherited }) => draft !== inherited);
  const sourceKey = productKey(confirmed.code, brand, confirmed.variant);
  const candidates = related.flatMap(({ inherited }) => {
    try {
      const patch = approveCardPatch(inherited);
      if (!patch.photoPath || patch.priceCents == null || !patch.availableSizes?.length) return [];
      validateProduct({ ...blankProduct(patch.code), ...patch, availabilityKnown: true });
      return [{ id: inherited.id, patch: { ...patch, verified: true }, key: productKey(patch.code, patch.brand, patch.variant) }];
    } catch {
      return [];
    }
  });
  const counts = new Map<string, number>();
  for (const { key } of candidates) counts.set(key, (counts.get(key) ?? 0) + 1);
  const ready = candidates.filter(({ key }) => key !== sourceKey && counts.get(key) === 1);
  return { ready, pending: related.length - ready.length };
}
