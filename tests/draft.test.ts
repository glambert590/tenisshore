import { test } from "node:test";
import assert from "node:assert/strict";
import {
  draftPriceText,
  editDraftPrice,
  approveCardPatch,
  editDraftBrand,
  inheritConfirmedFields,
} from "../src/domain/draft.ts";
import type { ImportDraft } from "../src/domain/types.ts";
const draft: ImportDraft = {
  id: "a",
  kind: "card",
  imageUri: "file://test",
  ocr: { width: 1, height: 1, tokens: [], elapsedMs: 0 },
  columns: [],
  rows: [],
  cells: [],
  patch: { code: "71.10", brand: "Nike", priceCents: 3500 },
  reviewed: false,
};
test('multiword brands preserve the typed space until approval', () => {
  assert.equal(editDraftBrand(draft, 'New ').patch.brand, 'New ');
  assert.equal(approveCardPatch(editDraftBrand(draft, ' New Balance ')).brand, 'New Balance');
});
test("raw price survives serialized draft edits and is applied exactly on approval", () => {
  const changed = JSON.parse(
    JSON.stringify(editDraftPrice(draft, "39,50")),
  ) as ImportDraft;
  assert.equal(draftPriceText(changed), "39,50");
  assert.equal(approveCardPatch(changed).priceCents, 3950);
  assert.equal(changed.reviewed, false);
});
test("incomplete price persists but cannot be approved; clearing it preserves existing catalog price", () => {
  const changed = editDraftPrice(draft, "39,");
  assert.equal(draftPriceText(changed), "39,");
  assert.throws(() => approveCardPatch(changed));
  assert.equal(
    approveCardPatch(editDraftPrice(draft, "")).priceCents,
    undefined,
  );
});

test("a photo without a detected brand must be assigned one before approval", () => {
  assert.throws(() => approveCardPatch(editDraftBrand(draft, " ")), /marca/);
});

test("shared price fills a blank field only for a separated sibling from the same photo", () => {
  const source = { ...draft, splitProduct: true };
  const sibling = { ...source, id: "b", patch: { code: "52.1", brand: "New Balance" }, priceText: "" };
  const confirmed = { brand: "Nike", priceCents: 2500 };
  const filled = inheritConfirmedFields(sibling, source, confirmed);
  assert.equal(draftPriceText(filled), "25.00");
  assert.equal(filled.patch.brand, "New Balance");
  const edited = { ...sibling, priceText: "35,50" };
  assert.equal(inheritConfirmedFields(edited, source, confirmed), edited);
  const other = { ...sibling, imageUri: "file://other" };
  assert.equal(inheritConfirmedFields(other, source, confirmed), other);
});

test("a compact card without a recovered subcode stays pending until it is entered", () => {
  const unknown = { ...draft, requiresVariant: true, patch: { ...draft.patch, availableSizes: [36] } };
  assert.throws(() => approveCardPatch(unknown), /subcódigo/);
  assert.equal(approveCardPatch({ ...unknown, patch: { ...unknown.patch, variant: "01" } }).variant, "01");
});
