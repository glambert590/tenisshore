import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultCardLabels, hasMultipleCardHeadings } from "../src/domain/cardLabels.ts";
import { blankProduct, filterProducts } from "../src/domain/catalog.ts";
import { readCompactSheet } from "../src/domain/compactCards.ts";
import { findSplitPhotoBounds, readProductColumns, readSharedPriceCards } from "../src/domain/splitCards.ts";
import type { OcrToken } from "../src/domain/types.ts";

const t = (text: string, x: number, y: number, width: number, height = 29): OcrToken =>
  ({ text, x, y, width, height });
const ocr = {
  width: 960, height: 1280, elapsedMs: 10,
  tokens: [
    t("ADIDAS", 260, 400, 80),
    t("NIÑOS", 108, 726, 82), t("11", 206, 726, 32),
    t("NIÑOS", 554, 724, 82), t("12", 652, 724, 32),
    t("TALLA", 104, 791, 86), t("TALLA", 552, 790, 86),
    t("19.5", 104, 830, 66), t("20", 192, 832, 32), t("CM", 244, 831, 34),
    t("19.5", 552, 830, 66), t("20.5", 637, 830, 66), t("CM", 735, 830, 34),
    t("25USD", 222, 1130, 113, 35),
    t("TALLAS", 565, 1117, 105), t("EN", 681, 1117, 33), t("CM", 725, 1117, 35),
    t("DE", 774, 1117, 32), t("PLANTILLA", 635, 1153, 141),
  ],
};

test("the shared-price sheet yields both exact identities and keeps the size unit", () => {
  const plan = readSharedPriceCards(ocr, defaultCardLabels);
  assert.deepEqual(plan?.cards, [
    { code: "11", brand: "Niños", priceCents: 2500, availableSizes: [19.5, 20], sizeUnit: "cm" },
    { code: "12", brand: "Niños", priceCents: 2500, availableSizes: [19.5, 20.5], sizeUnit: "cm" },
  ]);
});

test("preserves decimal centimeter measurements even when the unit is only in the footer", () => {
  const tokens = ocr.tokens.filter((token) => !(token.text === "CM" && token.y < 1000))
    .map((token) => token.text === "20.5" ? { ...token, text: "20.2" } : token);
  assert.deepEqual(readSharedPriceCards({ ...ocr, tokens }, defaultCardLabels)?.cards[1].availableSizes, [19.5, 20.2]);
});

test("leaves separate prices and unmatched recuadros for review", () => {
  assert.equal(readSharedPriceCards({ ...ocr, tokens: [...ocr.tokens, t("30USD", 770, 1130, 110)] }, defaultCardLabels), undefined);
  assert.equal(readSharedPriceCards({ ...ocr, tokens: ocr.tokens.filter((token) => token.text !== "12") }, defaultCardLabels), undefined);
});

test("a second code keeps a sheet in review if OCR missed the second TALLA heading", () => {
  const incomplete = { ...ocr, tokens: ocr.tokens.filter((token) => !(token.x === 552 && token.text === "TALLA")) };
  assert.equal(hasMultipleCardHeadings(incomplete), true);
  assert.equal(readSharedPriceCards(incomplete, defaultCardLabels), undefined);
});

test("cropping finds two separate photo rectangles on a uniform background", () => {
  const plan = readSharedPriceCards(ocr, defaultCardLabels)!;
  const width = 64;
  const height = 160;
  const made = (bridge: boolean) => ({
    width, height, pixels: Array.from({ length: width * height }, (_, i) => {
      const x = i % width;
      const y = Math.floor(i / width);
      if (y >= 32 && y < 81 && (bridge || x < 30 || x > 34)) return 0x705549;
      return 0xf4f0e8;
    }),
  });
  const bounds = findSplitPhotoBounds(made(false), plan);
  assert.equal(bounds?.length, 2);
  assert.ok(bounds![0].right <= bounds![1].left);
  assert.ok(bounds!.every((crop) => crop.top > 0.1 && crop.bottom < 0.54));
  assert.equal(findSplitPhotoBounds(made(true), plan), undefined);
});

test("centimeters are shown as measurements and do not match a numeric shoe-size filter", () => {
  const product = {
    ...blankProduct("11"), brand: "Niños", sizeUnit: "cm" as const,
    availableSizes: [19.5, 20], availabilityKnown: true,
  };
  assert.deepEqual(filterProducts([product], { size: 20 }), []);
  assert.deepEqual(filterProducts([product], { brand: "Niños" }), [product]);
});

test("a legacy split keeps the independently read measurements and leaves the brand and price blank", () => {
  const tokens = ocr.tokens
    .filter((token) => token.text !== "25USD")
    .map((token) => token.text === "NIÑOS" ? { ...token, text: "CÓDIGO" } : token);
  const result = readProductColumns({ ...ocr, tokens }, defaultCardLabels);
  assert.deepEqual(result?.cards.map(({ patch }) => patch), [
    { code: "11", availableSizes: [19.5, 20], sizeUnit: "cm" },
    { code: "12", availableSizes: [19.5, 20.5], sizeUnit: "cm" },
  ]);
});

test("a compact sheet keeps subcodes with leading zeros and associates different sizes", () => {
  const width = 64;
  const height = 160;
  const sample = { width, height, pixels: Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return (x >= 6 && x < 27 && y >= 44 && y < 70) ||
      (x >= 35 && x < 57 && y >= 80 && y < 110) ? 0x555577 : 0xece6dd;
  }) };
  const input = { width: 640, height: 1600, elapsedMs: 1, tokens: [
    t("CÓDIGO 69", 250, 60, 150), t("01-40", 150, 385, 45), t("02-36", 415, 1130, 45),
  ] };
  const cards = readCompactSheet(input, sample);
  assert.deepEqual(cards?.map(({ patch }) => patch), [
    { code: "69", variant: "01", availableSizes: [40] },
    { code: "69", variant: "02", availableSizes: [36] },
  ]);
  assert.ok(cards && cards[0].bounds.right < cards[1].bounds.left);
});
