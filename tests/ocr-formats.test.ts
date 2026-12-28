import assert from "node:assert/strict";
import { test } from "node:test";
import { defaultCardLabels as labels } from "../src/domain/cardLabels.ts";
import { agreesWithVisibleSizes, cropOcrTokens, learnOcrFormat, planOcrFormatRetries, readOcrFormatZone } from "../src/domain/ocrFormats.ts";
import type { ImportDraft, OcrResult, OcrToken } from "../src/domain/types.ts";

const t = (text: string, x: number, y: number, width: number, height = 21): OcrToken =>
  ({ text, x, y, width, height });
const card = (tokens: OcrToken[], patch: ImportDraft["patch"]): ImportDraft => ({
  id: "draft", kind: "card", imageUri: "file:///fixture.jpg", reviewed: false,
  ocr: { width: 960, height: 1280, elapsedMs: 10, tokens },
  patch, columns: [], rows: [], cells: [],
});
const reference = card([
  t("ADIDAS", 101, 805, 107, 22), t("51", 227, 805, 33, 22),
  t("TALLA", 92, 899, 86), t("42", 196, 899, 31), t("44.5", 248, 899, 66), t("35USD", 685, 856, 123, 31),
], { code: "", brand: "Adidas", availableSizes: [42, 44.5], priceCents: 3500 });

test("a correction teaches layout, and a new card can read its own spaced brand and code", () => {
  const format = learnOcrFormat(reference, { ...reference.patch, code: "51" }, labels);
  assert.ok(format);
  assert.ok(!JSON.stringify(format).includes("ADIDAS"));
  const pending = card([
    t("CONVERSE", 127, 907, 138, 27), t("1", 320, 907, 13, 24),
    t("TALLA", 112, 1007, 80, 19), t("35", 206, 1007, 29, 19), t("33USD", 710, 962, 123, 30),
  ], { code: "", brand: "Converse", priceCents: 3300, availableSizes: [35] });
  const [retry] = planOcrFormatRetries(pending, [format], labels);
  assert.equal(retry?.field, "code");
  assert.deepEqual(readOcrFormatZone("code", cropOcrTokens(pending.ocr, retry.bounds), pending.patch, labels),
    { code: "1" });
  assert.equal(planOcrFormatRetries({ ...pending, splitProduct: true }, [format], labels).length, 0);
});

test("a learned size zone includes wrapped rows and a retry must retain the other readable sizes", () => {
  const format = learnOcrFormat(reference, { ...reference.patch, code: "51" }, labels)!;
  const pending = card([
    t("VANS 2", 127, 955, 138, 24), t("TALLA", 126, 1027, 111, 30),
    t("39", 273, 1027, 38, 30), t("40", 347, 1027, 38, 30), t("42", 421, 1027, 38, 30),
    t("43", 126, 1080, 38, 30), t("444", 200, 1080, 54, 30), t("35USD", 710, 1005, 123, 33),
  ], { code: "2", brand: "Vans", priceCents: 3500 });
  const [retry] = planOcrFormatRetries(pending, [format], labels);
  assert.equal(retry?.field, "sizes");
  const original = cropOcrTokens(pending.ocr, retry.bounds);
  assert.ok(original.tokens.some(({ text }) => text === "444"));
  assert.equal(readOcrFormatZone("sizes", original, pending.patch, labels), undefined);
  const local: OcrResult = { ...original, tokens: original.tokens.map((token) => token.text === "444" ? { ...token, text: "44" } : token) };
  const repaired = readOcrFormatZone("sizes", local, pending.patch, labels);
  assert.deepEqual(repaired, { availableSizes: [39, 40, 42, 43, 44] });
  assert.ok(agreesWithVisibleSizes(original, repaired!));
  assert.equal(agreesWithVisibleSizes(original, { availableSizes: [43, 44] }), false);
});
