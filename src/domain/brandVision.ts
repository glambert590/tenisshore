import { type CardLabel, hasMultipleCardHeadings } from "./cardLabels.ts";
import { readOfferPrices } from "./cardOffers.ts";
import { cardPrices } from "./catalog.ts";
import { hasCompactLabels } from "./compactCards.ts";
import { approveCardPatch } from "./draft.ts";
import { completeSplitCard } from "./splitCards.ts";
import type { ImportDraft } from "./types.ts";

const supported = new Map([
  ["nike", "Nike"], ["adidas", "Adidas"], ["new balance", "New Balance"],
]);

export function supportedVisualBrand(brand: string): string | undefined {
  return supported.get(brand.trim().toLowerCase());
}

export function canReadMissingBrand(draft: ImportDraft, labels: readonly CardLabel[]): boolean {
  if (draft.kind !== "card" || draft.reviewed || draft.patch.brand?.trim() || draft.patch.sizeUnit === "cm") return false;
  if (draft.splitProduct) return !!draft.patch.photoPath;
  return !hasMultipleCardHeadings(draft.ocr) && !hasCompactLabels(draft.ocr, labels);
}

export interface VisualBrandReference {
  brand: string;
  family?: string;
  vector: readonly number[];
}

function similarity(a: readonly number[], b: readonly number[]): number {
  let score = 0;
  for (let i = 0; i < a.length; i++) score += a[i] * b[i];
  return score;
}

export function reliableBrand(vector: readonly number[], references: readonly VisualBrandReference[]): string | undefined {
  if (vector.length !== 1280) return;
  const evidence = new Map<string, number>();
  for (const reference of references) {
    if (reference.vector.length !== vector.length) continue;
    const score = similarity(vector, reference.vector);
    if (!Number.isFinite(score)) continue;
    evidence.set(reference.brand, Math.max(score, evidence.get(reference.brand) ?? -Infinity));
  }

  const [best, runnerUp] = [...evidence].sort((a, b) => b[1] - a[1]);
  if (!best) return;
  if (!runnerUp) return best[1] >= 0.99 ? best[0] : undefined;
  if (best[1] >= 0.88 && best[1] - runnerUp[1] >= 0.04) return best[0];
}

export function splitBrandContext(drafts: readonly ImportDraft[]): ReadonlyMap<string, string> {
  const brandsByOriginal = new Map<string, Map<string, string>>();
  for (const draft of drafts) {
    const brand = draft.patch.brand?.trim();
    if (draft.kind !== "card" || !draft.splitProduct || !brand) continue;
    const brands = brandsByOriginal.get(draft.imageUri) ?? new Map<string, string>();
    brands.set(brand.toLowerCase(), brand);
    brandsByOriginal.set(draft.imageUri, brands);
  }
  const context = new Map<string, string>();
  for (const [uri, brands] of brandsByOriginal) {
    const [brand] = brands.values();
    if (brands.size === 1) context.set(uri, brand);
  }
  return context;
}

export function completeBrandReview(draft: ImportDraft, brand: string) {
  const updated = { ...draft, patch: { ...draft.patch, brand } };
  try {
    if (!draft.splitProduct && draft.priceText === undefined) {
      const prices = readOfferPrices(draft.ocr)?.map(({ cents }) => cents) ??
        cardPrices(draft.ocr.tokens.map(({ text }) => text).join(" "));
      if (new Set(prices).size > 1) return { updated };
    }
    return { updated, card: completeSplitCard(approveCardPatch(updated)) };
  } catch {
    return { updated };
  }
}
