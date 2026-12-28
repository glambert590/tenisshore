import { cardPrices } from "./catalog.ts";
import type { OcrResult } from "./types.ts";

export function readOfferPrices(ocr: OcrResult) {
  if (!ocr.tokens.some(({ text }) => /\bANTES\b/i.test(text))) return;
  const rows: OcrResult["tokens"][] = [];
  for (const token of [...ocr.tokens].sort((a, b) => a.y - b.y)) {
    const row = rows.find(([first]) =>
      Math.abs(first.y + first.height / 2 - token.y - token.height / 2) <= Math.min(first.height, token.height) * 0.65);
    if (row) row.push(token);
    else rows.push([token]);
  }
  const current: { cents: number; x: number; y: number }[] = [];
  let previous = 0;
  for (const row of rows) {
    const tokens = row.sort((a, b) => a.x - b.x);
    for (const [index, token] of tokens.entries()) {
      const prices = cardPrices(token.text);
      if (prices.length !== 1) continue;
      const before = tokens[index - 1];
      const old = /\bANTES\b/i.test(token.text) ||
        (before && /^ANTES:?$/i.test(before.text.trim()) &&
         token.x - before.x - before.width <= Math.max(token.height, before.height) * 2);
      if (old) previous++;
      else current.push({ cents: prices[0], x: token.x + token.width / 2, y: token.y + token.height / 2 });
    }
  }
  const all = cardPrices(ocr.tokens.map(({ text }) => text).join(" "));
  if (previous && previous + current.length === all.length) return current;
}
