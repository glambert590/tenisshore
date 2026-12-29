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
  const evidence = new Map<string, { score: number; reference: VisualBrandReference }[]>();
  for (const reference of references) {
    if (reference.vector.length !== vector.length) continue;
    const score = similarity(vector, reference.vector);
    if (!Number.isFinite(score)) continue;
    const matches = evidence.get(reference.brand) ?? [];
    matches.push({ score, reference });
    evidence.set(reference.brand, matches);
  }

  const ranked = [...evidence].map(([brand, matches]) => {
    matches.sort((a, b) => b.score - a.score);
    const first = matches[0];
    const second = first.reference.family && matches.find((match) =>
      match.reference.family && match.reference.family !== first.reference.family &&
      similarity(first.reference.vector, match.reference.vector) < 0.995);
    return { brand, first: first.score, second: second ? second.score : undefined };
  }).sort((a, b) => b.first - a.first);
  const [best, runnerUp] = ranked;
  if (!best) return;
  if (!runnerUp) return best.first >= 0.99 ? best.brand : undefined;
  const gap = best.first - runnerUp.first;
  if (best.first >= 0.93 && gap >= 0.08) return best.brand;

  // A weaker nearest match needs corroboration from a different confirmed model.
  if (best.second !== undefined && best.second >= 0.89 && gap >= 0.04 &&
      (best.first + best.second - runnerUp.first - (runnerUp.second ?? runnerUp.first)) / 2 >= 0.05) {
    return best.brand;
  }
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
