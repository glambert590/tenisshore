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

test("detects a light panel under an already light photo", () => {
  const palePhoto = 0xe2e0df;
  const sample = makeSample((_, y) => y >= 99 ? paper : palePhoto);
  assert.equal(findCardPhotoBottom(sample, 0.74), 99 / height);
});

test("uses a texture change when the panel and photo have similar tones", () => {
  const sample = makeSample((x, y) => y >= 99 ? 0xeeeeee : x % 2 ? 0xffffff : 0xdddddd);
  assert.equal(findCardPhotoBottom(sample, 0.74), 99 / height);
});

test("keeps a photo when a subtle transition occupies only a few columns or the background fades gradually", () => {
  const partial = makeSample((x, y) => x < 30 && y >= 99 ? paper : 0xe2e0df);
  const gradient = makeSample((_, y) => {
    const tone = Math.min(248, 183 + Math.floor(y / 2));
    return tone * 0x010101;
  });
  assert.equal(findCardPhotoBottom(partial, 0.74), undefined);
  assert.equal(findCardPhotoBottom(gradient, 0.74), undefined);
});

test("the code header and nearby price constrain the search above all specifications", () => {
  const size = { text: "TALLA", x: 125, y: 1045, height: 36, width: 100 };
  const label = { text: "NB 14", x: 125, y: 958, height: 25, width: 110 };
  const price = { text: "33USD", x: 700, y: 964, height: 50, width: 115 };
  const ocr = { width: 960, height: 1280, elapsedMs: 1, tokens: [size, label, price] };
  assert.equal(cardFooterLimit(ocr), 940 / 1280);
});

test("finds a faint full-width seam under pale product photos with warm and neutral papers", () => {
  for (const [before, after, edge] of [
    [0xe5e5e5, 0xeeeae5, 88],
    [0xeae8eb, 0xf0eee5, 93],
  ]) {
    const sample = makeSample((x, y) => {
      if (y < edge - 3 && x > 12 && x < 43 && y > 33 && y < 78) return 0xcbc6c4;
      const tone = y < edge ? before : after;
      return tone + ((x + y) % 2 ? 0x010101 : 0);
    });
    assert.equal(findCardPhotoBottom(sample, 0.665), edge / height);
  }
});

test("does not cut on a faint seam that only crosses one side of the photo", () => {
  const sample = makeSample((x, y) => y >= 91 && x < 39 ? 0xeeeae5 : 0xe5e5e5);
  assert.equal(findCardPhotoBottom(sample, 0.665), undefined);
});
