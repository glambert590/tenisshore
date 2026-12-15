import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSizeList, readCardSizes } from "../src/domain/cardSizes.ts";

test("card sizes expand whole sizes within ranges and preserve explicitly printed half sizes", () => {
  for (const [text, expected] of [
    ["35-37", [35, 36, 37]],
    ["36-37.5", [36, 37, 37.5]],
    ["35 36-38 39 39.5", [35, 36, 37, 38, 39, 39.5]],
    ["35 36 al 38 38.5 39", [35, 36, 37, 38, 38.5, 39]],
    ["35,36,37", [35, 36, 37]],
    ["35 36 37", [35, 36, 37]],
    ["35–36\n39-40 39,5", [35, 36, 39, 39.5, 40]],
    ["36.5 al 37.5", [36.5, 37, 37.5]],
  ] as const) assert.deepEqual(parseSizeList(text), expected);
  for (const text of ["36 al", "36-?", "38-36", "36.6", "35 36 ruido"]) {
    assert.equal(parseSizeList(text), undefined);
  }
});

test("card OCR reads both lines without including the code, price or shop label", () => {
  const token = (text: string, x: number, y: number, width = 22) =>
    ({ text, x, y, width, height: 20 });
  const tokens = [
    token("CÓDIGO", 30, 40, 70), token("79.5", 115, 40),
    token("35", 505, 80), token("USD", 532, 80, 40),
    token("TALLA", 30, 82, 65), token("36", 30, 109), token("37", 60, 110),
    token("37.5", 90, 108), token("38", 128, 109),
    token("42", 30, 136), token("43", 60, 134), token("44", 90, 135),
    token("TIENDA", 250, 193), token("10/10", 340, 193),
  ];
  assert.deepEqual(readCardSizes({ tokens, width: 700, height: 250, elapsedMs: 0 }),
    [36, 37, 37.5, 38, 42, 43, 44]);
});

test("card sizes ignore oversized lettering in the promotion next to the size table", () => {
  const tokens = [
    { text: "TALLA", x: 26, y: 699, width: 102, height: 25 },
    { text: "39", x: 150, y: 699, width: 39, height: 25 },
    { text: "AL", x: 211, y: 699, width: 40, height: 25 },
    { text: "43", x: 274, y: 699, width: 38, height: 25 },
    { text: "11)", x: 378, y: 731, width: 125, height: 110 },
    { text: "ih", x: 677, y: 687, width: 119, height: 159 },
  ];
  assert.deepEqual(readCardSizes({ tokens, width: 900, height: 1200, elapsedMs: 0 }),
    [39, 40, 41, 42, 43]);
});
