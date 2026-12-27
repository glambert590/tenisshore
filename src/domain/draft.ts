import { parseSizeList, readCardMeasurements } from "./cardSizes.ts";
import { hasMultipleCardHeadings } from "./cardLabels.ts";
import { normalizeCode, parsePrice } from "./catalog.ts";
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
  if (measurements?.sizeUnit !== "cm") return draft;
  return { ...draft, patch: { ...draft.patch, ...measurements } };
}


export function inheritConfirmedBrand(draft: ImportDraft, source: ImportDraft, brand: string): ImportDraft {
  if (source.kind !== "card" || !source.splitProduct || draft.kind !== "card" ||
      !draft.splitProduct || draft.id === source.id || draft.imageUri !== source.imageUri ||
      draft.patch.brand?.trim()) return draft;
  return { ...draft, patch: { ...draft.patch, brand } };
}
