import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultCardLabels } from "../src/domain/cardLabels.ts";
import { findPriceBadges, hasCompetingPrices, sharedFooterPrice } from "../src/domain/compactCards.ts";
import { readGridCards } from "../src/domain/gridCards.ts";
import type { OcrToken } from "../src/domain/types.ts";

const t = (text: string, x: number, y: number, width: number, height = 20): OcrToken =>
  ({ text, x, y, width, height });
const sample = {
  width: 96, height: 128,
  pixels: Array.from({ length: 96 * 128 }, (_, i) => {
    const x = i % 96, y = Math.floor(i / 96);
    if (x < 43 && (y < 30 || (y >= 50 && y < 76) || (y >= 94 && y < 118)) ||
        x >= 53 && (y < 30 || (y >= 50 && y < 79))) return 0x55463b;
    return 0xf4efe9;
  }),
};
const ocr = { width: 960, height: 1280, elapsedMs: 8, tokens: [
  t("CÓDIGO 52", 18, 314, 125), t("TALLA 36.5 37 37.5 38 40", 18, 362, 245),
  t("CÓDIGO 52.1", 549, 334, 126), t("TALLA 38 40 41 42 43 44", 549, 386, 245),
  t("CÓDIGO 52.2", 18, 783, 126), t("TALLA 36 37 37.5 38 39", 18, 827, 245),
  t("CÓDIGO 52.3", 549, 806, 126), t("TALLA 36 37 37.5 38 39 40", 549, 855, 245),
  t("CÓDIGO 54.4", 29, 1194, 126), t("TALLA 39 40 41 42", 29, 1232, 200), t("43", 29, 1258, 25),
] };

test("splits an uneven five-product grid and preserves wrapped sizes without inventing brand or price", () => {
  const cards = readGridCards(ocr, sample, defaultCardLabels)!;
  assert.deepEqual(cards.map(({ patch }) => patch), [
    { code: "52", availableSizes: [36.5, 37, 37.5, 38, 40] },
    { code: "52.1", availableSizes: [38, 40, 41, 42, 43, 44] },
    { code: "52.2", availableSizes: [36, 37, 37.5, 38, 39] },
    { code: "52.3", availableSizes: [36, 37, 37.5, 38, 39, 40] },
    { code: "54.4", availableSizes: [39, 40, 41, 42, 43] },
  ]);
  assert.ok(cards[0].bounds.right < cards[1].bounds.left);
  assert.ok(cards[0].bounds.bottom < cards[2].bounds.top);
  assert.ok(cards[2].bounds.bottom < cards[4].bounds.top);
});

test("accepts the shared badge above the old cutoff and corrects stylized zeros in a currency amount", () => {
  const sheet = { ...ocr, tokens: [t("3ØUSD", 420, 1030, 120)] };
  assert.equal(sharedFooterPrice(sheet, 0.69), 3000);
  assert.equal(sharedFooterPrice(sheet, 0.84), undefined);
  const promotion = { ...sheet, tokens: [...sheet.tokens, t("ANTES", 420, 1090, 80)] };
  assert.equal(hasCompetingPrices(promotion), true);
  assert.equal(sharedFooterPrice(promotion, 0), undefined);
});

test("locates the warm currency badge and accepts a slashed zero read as @", () => {
  const width = 64, height = 160;
  const pixels = Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return x >= 23 && x < 43 && y >= 126 && y < 137 ? 0x9c6145 : 0xf0ece3;
  });
  const [badge] = findPriceBadges({ width, height, pixels }, 0.67);
  assert.ok(badge && badge.top < 0.8 && badge.bottom < 0.88);
  assert.equal(sharedFooterPrice({ ...ocr, tokens: [t("3@USD", 80, 30, 135)] }, 0), 3000);
});

test("keeps the price badge separate from the nearby unit legend", () => {
  const width = 240, height = 320;
  const pixels = Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return ((x >= 36 && x < 105) || (x >= 125 && x < 222)) && y >= 278 && y < 293
      ? 0xa06c49 : 0xf4efe9;
  });
  const badges = findPriceBadges({ width, height, pixels }, 0.73);
  assert.equal(badges.length, 2);
  assert.ok(badges[0].right < badges[1].left);
});
