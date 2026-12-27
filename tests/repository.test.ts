import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CatalogRepository } from "../src/data/repository.ts";
import { applyPendingCards } from "../src/domain/pendingCards.ts";
import type { ImportDraft } from "../src/domain/types.ts";
import { blankProduct } from "../src/domain/catalog.ts";
import type { SqlDatabase, SqlValue } from "../src/data/repository.ts";

function setup() {
  const db = new DatabaseSync(":memory:");
  const adapter: SqlDatabase = {
    exec: async (sql) => {
      db.exec(sql);
    },
    run: async (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    all: async <T>(sql: string, params: SqlValue[] = []) =>
      db.prepare(sql).all(...params) as T[],
  };
  return new CatalogRepository(adapter);
}
test("SQLite imports update Adidas without overwriting Nike, photo, price or unpictured rows", async () => {
  const repo = setup();
  await repo.init();
  await repo.save({
    ...blankProduct("64.10"),
    brand: "Adidas",
    priceCents: 3500,
    availableSizes: [37, 46],
    availabilityKnown: true,
  });
  await repo.save({
    ...blankProduct("71.10"),
    brand: "Nike",
    priceCents: 3500,
    availableSizes: [36],
    availabilityKnown: true,
  });
  await repo.applyImport(
    [],
    [
      {
        code: "64.10",
        brand: "Adidas",
        baseSize: 37,
        mark: "half",
        reviewed: true,
      },
    ],
    [],
  );
  const products = await repo.list();
  assert.deepEqual(
    products.find((p) => p.code === "64.10")?.availableSizes,
    [37.5, 46],
  );
  assert.equal(products.find((p) => p.code === "64.10")?.priceCents, 3500);
  assert.deepEqual(products.find((p) => p.code === "71.10")?.availableSizes, [
    36,
  ]);
});
test("a failed multi-product transaction restores all old products", async () => {
  const repo = setup();
  await repo.init();
  await repo.save({ ...blankProduct("1"), brand: "Nike" });
  await assert.rejects(
    repo.applyImport(
      [
        { code: "1", brand: "Adidas" },
        { code: "2", priceCents: -1 },
      ],
      [],
      [],
    ),
  );
  const products = await repo.list();
  assert.equal(products.length, 1);
  assert.equal(products[0].brand, "Nike");
});
test("conflicting drafts do not modify the catalog", async () => {
  const repo = setup();
  await repo.init();
  await assert.rejects(
    repo.applyImport(
      [
        { code: "1", priceCents: 100 },
        { code: "1", priceCents: 200 },
      ],
      [],
      [],
    ),
  );
  assert.equal((await repo.list()).length, 0);
});
test("backup restoration replaces catalog only after full validation", async () => {
  const repo = setup();
  await repo.init();
  await repo.save(blankProduct("old"));
  await assert.rejects(
    repo.restore({
      version: 1,
      products: [{ ...blankProduct("bad"), priceCents: -1 }],
    }),
  );
  assert.equal((await repo.list())[0].code, "old");
  await repo.restore({ version: 1, products: [blankProduct("new")] });
  assert.deepEqual(
    (await repo.list()).map((p) => p.code),
    ["new"],
  );
});
test("500 products persist and exact-size filtering stays correct", async () => {
  const repo = setup();
  await repo.init();
  await repo.restore({
    version: 1,
    products: Array.from({ length: 500 }, (_, i) => ({
      ...blankProduct(String(i)),
      availableSizes: [i % 2 ? 36 : 36.5],
      availabilityKnown: true,
    })),
  });
  const all = await repo.list();
  assert.equal(all.length, 500);
  assert.equal(all.filter((p) => p.availableSizes.includes(36)).length, 250);
});
test("an unbranded table for a shared code rejects atomically", async () => {
  const repo = setup();
  await repo.init();
  await repo.save({ ...blankProduct("1"), brand: "Original" });
  const draft = {
    id: "draft-1",
    kind: "card" as const,
    imageUri: "file://test",
    ocr: { width: 1, height: 1, tokens: [], elapsedMs: 0 },
    columns: [],
    rows: [],
    cells: [],
    patch: { code: "1" },
    reviewed: true,
  };
  await repo.saveDraft(draft);
  await assert.rejects(
    repo.applyImport(
      [{ code: "1", brand: "Nike" }],
      [
        {
          code: "1",
          brand: null,
          baseSize: 37,
          mark: "whole",
          reviewed: true,
        },
      ],
      ["draft-1"],
    ),
  );
  assert.equal((await repo.list())[0].brand, "Original");
  assert.equal((await repo.listDrafts()).length, 1);
});

test("importing extra photos appends to the product without replacing its primary photo", async () => {
  const repo = setup();
  await repo.init();
  await repo.save({
    ...blankProduct("71.10"),
    photoPath: "photos/main.jpg",
    extraPhotoPaths: ["photos/side.jpg"],
  });
  await repo.applyImport([
    { code: "71.10", extraPhotoPaths: ["photos/back.jpg"] },
    { code: "71.10", extraPhotoPaths: ["photos/back.jpg", "photos/top.jpg"] },
  ], [], []);
  await repo.applyImport([{ code: "71.10", brand: "Nike" }], [], []);
  const [product] = await repo.list();
  assert.equal(product.photoPath, "photos/main.jpg");
  assert.deepEqual(product.extraPhotoPaths, ["photos/side.jpg", "photos/back.jpg", "photos/top.jpg"]);
});

test("automatic card refresh replaces only recognized stock and price for a verified exact code", async () => {
  const repo = setup();
  await repo.init();
  const product = {
    ...blankProduct("71.10"),
    verified: true,
    brand: "Nike",
    photoPath: "photos/original.jpg",
    extraPhotoPaths: ["photos/side.jpg"],
    priceCents: 3000,
    availableSizes: [36, 37],
    availabilityKnown: true,
  };
  await repo.save(product);
  const other = { ...blankProduct("71.1"), priceCents: 1500 };
  await repo.save(other);
  assert.equal(await repo.applyVerifiedCardStock("71.1", 3500, [40]), false);
  assert.equal(await repo.applyVerifiedCardStock("71.10", undefined, [38, 39], "Nike"), true);
  assert.equal(await repo.applyVerifiedCardStock("71.10", 3500, undefined, "nike"), true);
  const rows = await repo.list();
  assert.deepEqual(rows.find((p) => p.code === "71.1"), other);
  const updated = rows.find((p) => p.code === "71.10")!;
  assert.deepEqual(updated, { ...product, priceCents: 3500, availableSizes: [38, 39], updatedAt: updated.updatedAt });
  assert.ok(updated.updatedAt);
});

test("deleting a product uses the exact code and keeps neighboring products", async () => {
  const repo = setup();
  await repo.init();
  await repo.save(blankProduct("71.1"));
  await repo.save(blankProduct("71.10"));
  await repo.deleteProduct("71.10");
  assert.deepEqual((await repo.list()).map((product) => product.code), ["71.1"]);
});

test("a shared code keeps separate brands through stock updates, backup restore and deletion", async () => {
  const repo = setup();
  await repo.init();
  await repo.restore({ version: 2, products: [
    { ...blankProduct("22"), brand: "Adidas", verified: true, priceCents: 3000 },
    { ...blankProduct("22"), brand: "Nike", verified: true, priceCents: 4000 },
  ] });
  assert.equal(await repo.applyVerifiedCardStock("22", 4500, [37.5], " nike "), true);
  await repo.applyImport([], [{ code: "22", brand: "Adidas", baseSize: 36, mark: "whole", reviewed: true }], []);
  const products = await repo.list();
  assert.deepEqual(products.find((p) => p.brand === "Adidas")?.availableSizes, [36]);
  assert.equal(products.find((p) => p.brand === "Adidas")?.priceCents, 3000);
  assert.deepEqual(products.find((p) => p.brand === "Nike")?.availableSizes, [37.5]);
  await repo.deleteProduct("22", "NIKE");
  assert.deepEqual((await repo.list()).map((p) => p.brand), ["Adidas"]);
});

test("editing a template leaves the saved invoice text in history intact", async () => {
  const repo = setup();
  await repo.init();
  const template = { id: "client", name: "Cliente", business: "Tienda", body: "Total: {Total}" };
  await repo.saveInvoiceTemplate(template);
  await repo.saveInvoice({
    id: "sale", templateName: "Cliente", business: "Tienda",
    createdAt: "2026-12-26T12:00:00Z", text: "Total: $33",
  });
  await repo.saveInvoiceTemplate({ ...template, body: "Importe: {Total}" });
  assert.equal((await repo.listInvoiceTemplates())[0].body, "Importe: {Total}");
  assert.equal((await repo.listInvoices())[0].text, "Total: $33");
});

test("an edited invoice remains a single record with the original creation date and template", async () => {
  const repo = setup();
  await repo.init();
  const original = {
    id: "one", name: "Venta a Ana", templateName: "Cliente", business: "Tienda",
    createdAt: "2026-12-26T12:00:00Z", text: "Total: $33",
  };
  await repo.saveInvoice(original);
  await repo.updateInvoice({ ...original, name: "Pedido de Ana", text: "Total: $34" });
  assert.deepEqual(await repo.listInvoices(), [
    { ...original, name: "Pedido de Ana", text: "Total: $34" },
  ]);
});

test("startup applies complete pending cards once and retains multi-product, conflicting, incomplete and failed drafts", async () => {
  const repo = setup();
  await repo.init();
  const heading = { text: "TALLA", x: 125, y: 1045, height: 36, width: 110 };
  const first: ImportDraft = {
    id: "complete", kind: "card", imageUri: "file:///imports/complete.jpg",
    ocr: { width: 960, height: 1280, elapsedMs: 1, tokens: [heading] },
    columns: [], rows: [], cells: [], reviewed: false,
    patch: { code: "14", brand: "New Balance", priceCents: 3300, availableSizes: [39, 40] },
  };
  const multi = { ...first, id: "multi", reviewed: true,
    ocr: { ...first.ocr, tokens: [heading, { ...heading, x: 540 }] } };
  const manualPhoto = { ...first, id: "manual", sizeText: "36-37.5", priceText: "25",
    patch: { ...first.patch, code: "13", photoPath: "photos/manual.jpg", extraPhotoPaths: ["photos/side.jpg"] } };
  const failed = { ...first, id: "failed", patch: { ...first.patch, code: "15" } };
  const incomplete = { ...first, id: "incomplete", patch: { ...first.patch, code: "16", brand: undefined } };
  const conflict = { ...first, id: "conflict", patch: { ...first.patch, code: "17" } };
  const conflict2 = { ...conflict, id: "conflict2", priceText: "40" };
  const table = { ...first, id: "table", kind: "table" as const };
  for (const draft of [first, multi, manualPhoto, failed, incomplete, conflict, conflict2, table]) {
    await repo.saveDraft(draft);
  }
  const crops: string[] = [];
  const save: Parameters<typeof applyPendingCards>[1] = async (card, draft) => {
    await repo.saveCompleteCard(card, async () => {
      if (draft.id === "failed") throw new Error("Image missing");
      crops.push(draft.imageUri);
      return { photoPath: "photos/automatic.jpg", thumbnailPath: "photos/automatic-thumb.jpg" };
    }, draft);
  };
  const result = await applyPendingCards(await repo.listDrafts(), save, () => {});
  assert.deepEqual(result, { applied: 2, failed: 1 });
  assert.deepEqual(crops, [first.imageUri]);
  assert.deepEqual((await repo.listDrafts()).map((draft) => draft.id),
    ["conflict", "conflict2", "failed", "incomplete", "multi", "table"]);
  const [manual, auto] = await repo.list();
  assert.equal(auto.photoPath, "photos/automatic.jpg");
  assert.equal(manual.photoPath, "photos/manual.jpg");
  assert.equal(manual.priceCents, 2500);
  assert.deepEqual(manual.extraPhotoPaths, ["photos/side.jpg"]);
  assert.deepEqual(manual.availableSizes, [36, 37, 37.5]);
  assert.deepEqual(await applyPendingCards(await repo.listDrafts(), save, () => {}), { applied: 0, failed: 1 });
  assert.equal((await repo.list()).length, 2);
});

test("mixed split import retains its shared source and refreshes only the exact variant", async () => {
  const repo = setup();
  await repo.init();
  const imageUri = "file:///imports/original.jpg";
  const draft: ImportDraft = {
    id: "part-02", kind: "card", splitProduct: true, imageUri,
    ocr: { width: 800, height: 1000, elapsedMs: 0, tokens: [] },
    columns: [], rows: [], cells: [], reviewed: false,
    patch: { code: "69", variant: "02", availableSizes: [37], photoPath: "photos/part-02.jpg" },
  };
  const first = { code: "69", variant: "01", brand: "Nike", priceCents: 2500, availableSizes: [40] };
  const second = { ...first, variant: "03", availableSizes: [41] };
  const preparePhoto = async () => ({ photoPath: "photos/file.jpg", thumbnailPath: "photos/thumb.jpg" });
  await repo.saveCompleteCards([{ card: first, preparePhoto }, { card: second, preparePhoto }], undefined, [draft]);
  assert.deepEqual(await repo.listDrafts(), [draft]);
  await repo.saveCompleteCard({ ...first, availableSizes: [39] }, preparePhoto);
  assert.deepEqual((await repo.list()).map(({ variant, availableSizes }) => [variant, availableSizes]), [
    ["01", [39]], ["03", [41]],
  ]);
  await repo.deleteProduct("69", "Nike", "01");
  assert.deepEqual((await repo.list()).map((p) => p.variant), ["03"]);
});

test("confirming one split card fills only missing brands on sibling drafts from the same source", async () => {
  const repo = setup();
  await repo.init();
  const source: ImportDraft = {
    id: "one", kind: "card", splitProduct: true, imageUri: "file:///imports/shared.jpg",
    ocr: { width: 800, height: 1000, elapsedMs: 0, tokens: [] },
    columns: [], rows: [], cells: [], reviewed: false,
    patch: { code: "69", variant: "01", availableSizes: [40], priceCents: 2500, photoPath: "photos/one.jpg" },
  };
  const sibling = { ...source, id: "two", patch: { ...source.patch, variant: "02" } };
  const known = { ...source, id: "known", patch: { ...source.patch, brand: "Nike SB", variant: "03" } };
  const elsewhere = { ...sibling, id: "elsewhere", imageUri: "file:///imports/other.jpg" };
  const ordinary = { ...sibling, id: "ordinary", splitProduct: false };
  for (const draft of [source, sibling, known, elsewhere, ordinary]) await repo.saveDraft(draft);
  await repo.applyImport([{ ...source.patch, brand: "Nike", verified: true }], [], [source.id], { source, brand: "Nike" });
  const remaining = await repo.listDrafts();
  assert.deepEqual(remaining.map((draft) => [draft.id, draft.patch.brand]), [
    ["elsewhere", undefined], ["known", "Nike SB"], ["ordinary", undefined], ["two", "Nike"],
  ]);
  assert.equal((await repo.list())[0].variant, "01");
});

test("repairing a matching product photo changes only the main photo and thumbnail", async () => {
  const repo = setup();
  await repo.init();
  const current = { ...blankProduct("7"), brand: "Chancletas", photoPath: "photos/full.jpg",
    thumbnailPath: "photos/full-thumb.jpg", priceCents: 2000, availableSizes: [38, 39, 40],
    availabilityKnown: true, extraPhotoPaths: ["photos/angle.jpg"] };
  await repo.save(current);
  await repo.repairPrimaryPhoto("7", "Chancletas", async (path) => {
    assert.equal(path, current.photoPath);
    return { photoPath: "photos/crop.jpg", thumbnailPath: "photos/crop-thumb.jpg" };
  });
  assert.deepEqual(await repo.list(), [{
    ...current, photoPath: "photos/crop.jpg", thumbnailPath: "photos/crop-thumb.jpg",
  }]);
});
