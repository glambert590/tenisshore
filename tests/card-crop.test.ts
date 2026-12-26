import { test } from "node:test";
import assert from "node:assert/strict";
import { cardFooterLimit, findCardPhotoBottom } from "../src/domain/cardCrop.ts";

const width = 64;
const height = 160;
const dark = 0x504637;
const paper = 0xf3ede4;
const makeSample = (pixel: (x: number, y: number) => number) => ({
  width, height,
  pixels: Array.from({ length: width * height }, (_, i) => pixel(i % width, Math.floor(i / width))),
});

test("the photo ends at the paper panel above the specifications", () => {
  const sample = makeSample((x, y) => y >= 99 && !(y >= 117 && x < 20) ? paper : dark);
  assert.equal(findCardPhotoBottom(sample, 0.74), 99 / 160);
});

test("plain light photos, short stripes and transitions below the text are left whole", () => {
  for (const sample of [
    makeSample(() => paper),
    makeSample((_, y) => y > 102 && y < 106 ? paper : dark),
    makeSample((_, y) => y > 126 ? paper : dark),
    makeSample((x, y) => y >= 99 && x < 40 ? paper : dark),
  ]) assert.equal(findCardPhotoBottom(sample, 0.74), undefined);
});

test("OCR bounds keep the crop above the details and skip photos with two fichas", () => {
  const size = { text: "TALLA", x: 125, y: 1045, height: 36, width: 100 };
  const ocr = { width: 960, height: 1280, elapsedMs: 1, tokens: [size] };
  assert.equal(cardFooterLimit(ocr), 991 / 1280);
  assert.equal(cardFooterLimit({ ...ocr, tokens: [size, { ...size, x: 550 }] }), undefined);
});
