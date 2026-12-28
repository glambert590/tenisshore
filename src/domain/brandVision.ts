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

export function reliableBrand(
  vector: readonly number[],
  references: readonly { brand: string; vector: readonly number[] }[],
): string | undefined {
  if (vector.length !== 1280) return;
  const bestByBrand = new Map<string, number>();
  for (const reference of references) {
    if (reference.vector.length !== vector.length) continue;
    let similarity = 0;
    for (let i = 0; i < vector.length; i++) similarity += vector[i] * reference.vector[i];
    if (Number.isFinite(similarity)) {
      bestByBrand.set(reference.brand, Math.max(similarity, bestByBrand.get(reference.brand) ?? -1));
    }
  }
  const [best, runnerUp] = [...bestByBrand].sort((a, b) => b[1] - a[1]);
  // Prefer precision on near matches. Keep ambiguous and unseen brands in review.
  if (!best) return;
  if (!runnerUp) return best[1] >= 0.99 ? best[0] : undefined;
  if (best[1] >= 0.93 && best[1] - runnerUp[1] >= 0.08) return best[0];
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
