import { hasMultipleCardHeadings } from "./cardLabels.ts";
import { cardPrices, productKey } from "./catalog.ts";
import { approveCardPatch } from "./draft.ts";
import type { CompleteCard, ImportDraft } from "./types.ts";

export async function applyPendingCards(
  drafts: readonly ImportDraft[],
  save: (card: CompleteCard, draft: ImportDraft) => Promise<void>,
  onProgress: (done: number, total: number) => void,
): Promise<{ applied: number; failed: number }> {
  const candidates: { card: CompleteCard; draft: ImportDraft; key: string }[] = [];
  const revisions = new Map<string, Set<string>>();
  for (const draft of drafts) {
    if (draft.kind !== "card" || (draft.splitProduct && !draft.reviewed) ||
        (!draft.splitProduct && hasMultipleCardHeadings(draft.ocr))) continue;
    try {
      const { code, brand, priceCents, availableSizes, variant, sizeUnit } = approveCardPatch(draft);
      if (!brand || priceCents == null || !availableSizes?.length) continue;
      if (draft.priceText === undefined && !draft.reviewed) {
        const prices = cardPrices(draft.ocr.tokens.map((token) => token.text).join(" "));
        if (new Set(prices).size > 1) continue;
      }
      const key = productKey(code, brand, variant);
      const data = revisions.get(key) ?? new Set<string>();
      data.add(JSON.stringify([priceCents, sizeUnit, [...availableSizes].sort((a, b) => a - b)]));
      revisions.set(key, data);
      candidates.push({ card: { code, brand, priceCents, availableSizes, variant, sizeUnit }, draft, key });
    } catch {
      // A field needs correction in the review screen.
    }
  }
  const ready = candidates.filter(({ key }) => revisions.get(key)?.size === 1);
  let applied = 0;
  let failed = 0;
  for (const [index, { card, draft }] of ready.entries()) {
    onProgress(index + 1, ready.length);
    try {
      await save(card, draft);
      applied++;
    } catch {
      failed++;
    }
  }
  return { applied, failed };
}
