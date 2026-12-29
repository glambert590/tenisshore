import { recoverDraftMeasurements } from "../src/domain/draft.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { CatalogRepository, type SqlValue } from "../src/data/repository.ts";
import {
  pickAndImportImages,
  type ImageImportPorts,
} from "../src/domain/importBatch.ts";

function setup(count: number, canceled = false) {
  const db = new DatabaseSync(":memory:");
  const repo = new CatalogRepository({
    exec: async (sql) => {
      db.exec(sql);
    },
    run: async (sql, params = []) => {
      db.prepare(sql).run(...params);
    },
    all: async <T>(sql: string, params: SqlValue[] = []) =>
      db.prepare(sql).all(...params) as T[],
  });
  let ids = 0,
    inFlight = 0,
    maxInFlight = 0;
  const ports: ImageImportPorts = {
    pick: async (options) => {
      assert.equal(options.allowsMultipleSelection, true);
      assert.equal(options.allowsEditing, false);
      assert.equal(options.selectionLimit, 0);
      return {
        canceled,
        assets: canceled
          ? null
          : Array.from({ length: count }, (_, i) => ({
              uri: `file://shoe-${i}`,
              width: 800,
              height: 1000,
            })),
      };
    },
    keepImage: async (image) => image.uri,
    recognize: async (uri) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight--;
      return {
        width: 800,
        height: 1000,
        elapsedMs: 1,
        tokens: [
          {
            text: `CÓDIGO 71.${uri.split("-").pop()} 35USD`,
            x: 10,
            y: 10,
            width: 200,
            height: 30,
          },
        ],
      };
    },
    makeId: () => `draft-${++ids}`,
    saveDraft: (draft) => repo.saveDraft(draft),
    onDraft: () => {},
    onProgress: () => {},
  };
  return { repo, ports, maxInFlight: () => maxInFlight };
}

test("selecting more than 30 model photos saves a separate persistent draft for every photo", async () => {
  const { repo, ports, maxInFlight } = setup(40);
  await repo.init();
  const result = await pickAndImportImages("card", ports);
  const drafts = await repo.listDrafts();
  assert.equal(result.imported, 40);
  assert.deepEqual(result.errors, []);
  assert.equal(drafts.length, 40);
  assert.equal(new Set(drafts.map((d) => d.patch.code)).size, 40);
  assert.ok(drafts.some((d) => d.patch.code === "71.10"));
  assert.ok(drafts.every((d) => !d.reviewed && d.kind === "card"));
  assert.equal(maxInFlight(), 1);
});

test("a failed photo does not discard other selected models", async () => {
  const { repo, ports } = setup(4);
  await repo.init();
  const recognize = ports.recognize;
  ports.recognize = async (uri) => {
    if (uri.endsWith("-1")) throw new Error("Imagen ilegible");
    return recognize(uri);
  };
  const events: { event: string; details: Record<string, unknown> }[] = [];
  ports.onDiagnostic = (event, details) => { events.push({ event, details }); };
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.imported, 3);
  assert.equal((await repo.listDrafts()).length, 3);
  assert.match(result.errors[0], /Imagen 2: Imagen ilegible/);
  const failed = events.find(({ event }) => event === "import.error");
  assert.equal(failed?.details.image, 2);
  assert.equal(failed?.details.stage, "ocr");
  assert.equal(events.at(-1)?.details.errors, 1);
});

test("canceling batch selection leaves existing drafts intact", async () => {
  const { repo, ports } = setup(2);
  await repo.init();
  await pickAndImportImages("card", ports);
  ports.pick = async () => ({ canceled: true, assets: null });
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.imported, 0);
  assert.equal((await repo.listDrafts()).length, 2);
});

test("photo imports suggest a single brand from OCR and leave conflicting names pending", async () => {
  const { repo, ports } = setup(3);
  await repo.init();
  const recognize = ports.recognize;
  const labels = ["NEW-BALANCE", "Adidas / Nike", "N"];
  ports.recognize = async (uri) => {
    const ocr = await recognize(uri);
    ocr.tokens[0].text += " " + labels[Number(uri.split("-").pop())];
    return ocr;
  };
  await pickAndImportImages("card", ports);
  const drafts = await repo.listDrafts();
  assert.equal(drafts.find((d) => d.patch.code === "71.0")?.patch.brand, "New Balance");
  assert.equal(drafts.filter((d) => d.patch.brand).length, 1);
  assert.ok(drafts.every((d) => !d.reviewed));
});

test("confirmed brands extend OCR and photo matching without using the product code as a brand clue", async () => {
  const { repo, ports } = setup(4);
  await repo.init();
  const product = {
    code: "71.0", brand: "Línea Norte", photoPath: "photos/confirmed.jpg",
    thumbnailPath: null, availableSizes: [], availabilityKnown: false,
    priceCents: null, updatedAt: null,
  };
  ports.listCatalog = async () => [product];
  ports.referenceUri = (p) => p.photoPath;
  const reference = Array.from({ length: 768 }, (_, i) => i % 251);
  ports.photoSignature = async (uri) => ({
    aspect: 0.8,
    pixels: uri.endsWith("-0") || uri.endsWith("-2") ? reference.map((p) => 255 - p) : reference,
  });
  const recognize = ports.recognize;
  ports.recognize = async (uri) => {
    const ocr = await recognize(uri);
    if (uri.endsWith("-2")) ocr.tokens[0].text += " LINEA NORTE";
    if (uri.endsWith("-3")) ocr.tokens[0].text += " NIKE";
    return ocr;
  };
  await pickAndImportImages("card", ports);
  const byCode = new Map((await repo.listDrafts()).map((draft) => [draft.patch.code, draft]));
  assert.equal(byCode.get("71.0")?.patch.brand, undefined);
  assert.equal(byCode.get("71.1")?.patch.brand, "Línea Norte");
  assert.equal(byCode.get("71.2")?.patch.brand, "Línea Norte");
  assert.equal(byCode.get("71.3")?.patch.brand, undefined);
  assert.ok([...byCode.values()].every((d) => !d.reviewed));
});

test("a legacy batch detects each brand separately and refreshes verified fichas", async () => {
  const { repo, ports } = setup(2);
  await repo.init();
  await repo.save({
    code: "71.0", verified: true, brand: "New Balance",
    photoPath: "photos/original.jpg", thumbnailPath: null, availableSizes: [36],
    availabilityKnown: true, updatedAt: null, priceCents: 3000,
  });
  ports.applyVerifiedStock = (code, price, sizes, brand) => repo.applyVerifiedCardStock(code, price, sizes, brand);
  ports.recognize = async (uri) => {
    const code = uri.endsWith("-0") ? "71.0" : "71.1";
    return {
      width: 600, height: 800, elapsedMs: 10,
      tokens: [
        { text: code === "71.0" ? "NEW BALANCE" : "ADIDAS", x: 20, y: 450, width: 120, height: 20 },
        { text: `CÓDIGO ${code}`, x: 20, y: 490, width: 120, height: 20 },
        { text: "TALLA 37-38 39.5", x: 20, y: 520, width: 160, height: 20 },
        { text: "35USD", x: 400, y: 520, width: 70, height: 20 },
      ],
    };
  };
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.updated, 1);
  assert.equal(result.imported, 1);
  const [product] = await repo.list();
  assert.equal(product.brand, "New Balance");
  assert.equal(product.photoPath, "photos/original.jpg");
  assert.equal(product.priceCents, 3500);
  assert.deepEqual(product.availableSizes, [37, 38, 39.5]);
  const [pending] = await repo.listDrafts();
  assert.equal(pending.patch.code, "71.1");
  assert.equal(pending.patch.brand, "Adidas");
  assert.deepEqual(pending.patch.availableSizes, [37, 38, 39.5]);
  assert.equal(pending.reviewed, false);
});

test("new card headings resolve exact brands and leave unknown and multi-product photos pending", async () => {
  const { repo, ports } = setup(8);
  await repo.init();
  await repo.saveCardLabel("LN", "Línea Norte");
  const labels = await repo.listCardLabels();
  const token = (text: string, x: number, y: number, width: number, height = 22) => ({ text, x, y, width, height });
  const headers = [
    ["NB", "14"], ["BALENCIAGA", "1"], ["PUMA", "1"], ["S-CH-T", "7"],
    ["NIÑOS", "11"], ["ABC", "27"], ["LN", "80.5"], ["NIÑOS", "11"],
  ];
  ports.recognize = async (uri) => {
    const index = Number(uri.split("-").pop());
    const [label, code] = headers[index];
    const labelWidth = label.length * 15;
    const children = label === "NIÑOS";
    return {
      width: 960, height: 1280, elapsedMs: 1,
      tokens: [
        token("999", 160, 330, 75),
        token(label, 125, 958, labelWidth), token(code, 140 + labelWidth, 958, 45),
        token("TALLA", 121, 1045, 108, 36),
        token(children ? "19.5 20 CM" : "39 AL 43", 250, 1045, 160, 35),
        token("33USD", 700, 1010, 120, 35),
        ...(index === 7 ? [
          token("NIÑOS 12", 554, 958, 160),
          token("TALLA", 554, 1045, 108, 36),
          token("19.5 20.5 CM", 550, 1100, 180),
        ] : []),
      ],
    };
  };
  const updates: [string, string | undefined][] = [];
  ports.applyVerifiedStock = async (code, _price, _sizes, brand) => {
    updates.push([code, brand]);
    return code === "14";
  };
  const result = await pickAndImportImages("card", ports, labels);
  assert.deepEqual(updates, [["14", "New Balance"], ["1", "Balenciaga"], ["1", "Puma"],
    ["7", "Chancletas"], ["80.5", "Línea Norte"]]);
  assert.equal(result.updated, 1);
  const drafts = await repo.listDrafts();
  assert.equal(drafts.find((draft) => draft.patch.code === "27")?.patch.brand, undefined);
  assert.deepEqual(drafts.find((draft) => draft.patch.code === "11")?.patch.availableSizes, [19.5, 20]);
  assert.equal(drafts.find((draft) => draft.patch.code === "11")?.patch.sizeUnit, "cm");
  assert.deepEqual(drafts.find((draft) => draft.patch.code === "7")?.patch.availableSizes, [39, 40, 41, 42, 43]);
  assert.deepEqual(drafts.find((draft) => draft.patch.code === "")?.patch, { code: "" });
  assert.match(result.notices.join(" "), /varias fichas/);
});

test("a batch saves complete new products, refreshes existing photos in place and keeps uncertain cards pending", async () => {
  const { repo, ports } = setup(5);
  await repo.init();
  const cards = ["NB 14", "PUMA 14", "NB 14", "DESCONOCIDA 10", "NIKE 9"];
  ports.recognize = async (uri) => {
    const index = Number(uri.split("-").pop());
    return {
      width: 960, height: 1280, elapsedMs: 10,
      tokens: [
        { text: cards[index], x: 125, y: 950, width: 170, height: 25 },
        { text: index === 4 ? "TALLA ilegible" : "TALLA 39 AL 43", x: 125, y: 1045, width: 250, height: 35 },
        { text: index === 2 ? "35USD" : "33USD", x: 700, y: 1010, width: 120, height: 35 },
      ],
    };
  };
  const prepared: string[] = [];
  const removed: string[] = [];
  ports.saveCompleteCard = (card, uri, ocr) => repo.saveCompleteCard(card, async () => {
    assert.match(ocr.tokens[1].text, /TALLA/);
    prepared.push(uri);
    return { photoPath: `photos/${prepared.length}.jpg`, thumbnailPath: `photos/${prepared.length}-thumb.jpg` };
  });
  ports.discardImage = async (uri) => { removed.push(uri); };
  const result = await pickAndImportImages("card", ports);
  assert.deepEqual(result, { created: 2, updated: 1, imported: 2, notices: [], errors: [] });
  const products = await repo.list();
  const newBalance = products.find((product) => product.brand === "New Balance");
  assert.equal(newBalance?.photoPath, "photos/1.jpg");
  assert.equal(newBalance?.priceCents, 3500);
  assert.equal(newBalance?.verified, true);
  assert.deepEqual(newBalance?.availableSizes, [39, 40, 41, 42, 43]);
  assert.equal(products.find((product) => product.brand === "Puma")?.priceCents, 3300);
  assert.deepEqual(prepared, ["file://shoe-0", "file://shoe-1"]);
  assert.deepEqual(removed, ["file://shoe-0", "file://shoe-1", "file://shoe-2"]);
  assert.equal((await repo.listDrafts()).length, 2);
});

test("a failed automatic save retains the image in a review draft", async () => {
  const { repo, ports } = setup(1);
  await repo.init();
  ports.recognize = async () => ({
    width: 600, height: 800, elapsedMs: 10,
    tokens: [
      { text: "NIKE", x: 20, y: 450, width: 120, height: 20 },
      { text: "CÓDIGO 17", x: 20, y: 490, width: 120, height: 20 },
      { text: "TALLA 37-38", x: 20, y: 520, width: 160, height: 20 },
      { text: "35USD", x: 400, y: 520, width: 70, height: 20 },
    ],
  });
  ports.saveCompleteCard = async () => { throw new Error("Disk full"); };
  ports.discardImage = async () => { assert.fail("The review draft needs the original"); };
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.created, 0);
  assert.equal(result.imported, 1);
  assert.match(result.notices[0], /quedó en revisión/);
  assert.equal((await repo.listDrafts())[0].patch.code, "17");
});

test("imports one shared-price photo atomically and retains originals when splitting fails", async () => {
  const { repo, ports } = setup(2);
  await repo.init();
  ports.recognize = async () => ({
    width: 960, height: 1280, elapsedMs: 10,
    tokens: [
      { text: "NIÑOS 11", x: 108, y: 728, width: 138, height: 27 },
      { text: "NIÑOS 12", x: 555, y: 728, width: 138, height: 27 },
      { text: "TALLA 19.5 20 CM", x: 108, y: 790, width: 215, height: 27 },
      { text: "TALLA 19.5 20.5 CM", x: 555, y: 790, width: 225, height: 27 },
      { text: "25USD", x: 222, y: 1128, width: 120, height: 35 },
    ],
  });
  ports.saveSplitCards = (uri, plan) => repo.saveCompleteCards(plan.cards.map((card, i) => ({
    card: uri.endsWith("-0") ? { ...card, code: String(21 + i) } : card,
    preparePhoto: async () => {
      if (uri.endsWith("-0") && i === 1) throw new Error("No se pudo guardar el segundo recorte");
      return { photoPath: `photos/${i}.jpg`, thumbnailPath: `photos/${i}-thumb.jpg` };
    },
  })));
  const removed: string[] = [];
  ports.discardImage = async (uri) => { removed.push(uri); };
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.created, 2);
  assert.equal(result.imported, 1);
  assert.deepEqual((await repo.list()).map((product) => [product.code, product.priceCents, product.sizeUnit, product.photoPath]), [
    ["11", 2500, "cm", "photos/0.jpg"], ["12", 2500, "cm", "photos/1.jpg"],
  ]);
  assert.deepEqual(removed, ["file://shoe-1"]);
  assert.deepEqual((await repo.listDrafts()).map((draft) => draft.imageUri), ["file://shoe-0"]);
});

test("code 90 with no brand keeps the insole measurements in centimeters for review", async () => {
  const { repo, ports } = setup(1);
  await repo.init();
  ports.recognize = async () => ({
    width: 960, height: 1280, elapsedMs: 15,
    tokens: [
      { text: "CÓDIGO 90", x: 312, y: 666, width: 146, height: 26 },
      { text: "TALLA", x: 309, y: 729, width: 95, height: 25 },
      { text: "19.5 20 21.5 CM", x: 309, y: 766, width: 248, height: 25 },
      { text: "25USD", x: 226, y: 1140, width: 105, height: 29 },
      { text: "TALLAS EN CM DE PLANTILLA", x: 550, y: 1127, width: 280, height: 25 },
    ],
  });
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.imported, 1);
  const [saved] = await repo.listDrafts();
  assert.deepEqual(saved.patch, {
    code: "90", availableSizes: [19.5, 20, 21.5], sizeUnit: "cm", priceCents: 2500,
  });
  const old = { ...saved, patch: { code: "90", priceCents: 2500 } };
  assert.deepEqual(recoverDraftMeasurements(old).patch, saved.patch);
  const edited = { ...old, sizeText: "20" };
  assert.equal(recoverDraftMeasurements(edited), edited);
});

test("retains a hidden split error in the original pending card", async () => {
  const { repo, ports } = setup(1);
  await repo.init();
  ports.recognize = async () => ({
    width: 960, height: 1280, elapsedMs: 15,
    tokens: [
      { text: "CÓDIGO 80", x: 400, y: 40, width: 150, height: 25 },
      { text: "01-36", x: 500, y: 860, width: 90, height: 25 },
    ],
  });
  ports.saveIndependentCards = async () => {
    throw Object.assign(new Error("Android no pudo guardar file:///data/app/recorte.jpg"), { code: "IO_ERROR" });
  };
  const result = await pickAndImportImages("card", ports);
  assert.equal(result.imported, 1);
  const [pending] = await repo.listDrafts();
  assert.deepEqual(pending.diagnostics, [{
    stage: "separation", outcome: "error", code: "IO_ERROR", detail: "Android no pudo guardar [archivo local]",
  }]);
});

test("applies a card when its known brand and code sit farther above the size row", async () => {
  const { repo, ports } = setup(1);
  await repo.init();
  ports.recognize = async () => ({
    width: 960, height: 1280, elapsedMs: 1,
    tokens: [
      { text: "CONVERSE", x: 127, y: 907, width: 138, height: 27 },
      { text: "1", x: 287, y: 907, width: 13, height: 24 },
      { text: "TALLA", x: 112, y: 1007, width: 80, height: 19 },
      { text: "35", x: 206, y: 1007, width: 29, height: 19 },
      { text: "33USD", x: 710, y: 962, width: 123, height: 30 },
    ],
  });
  ports.saveCompleteCard = async (card) => {
    assert.equal(card.code, "1");
    assert.equal(card.brand, "Converse");
    assert.deepEqual(card.availableSizes, [35]);
    assert.equal(card.priceCents, 3300);
    return "created";
  };
  assert.deepEqual(await pickAndImportImages("card", ports),
    { imported: 0, created: 1, updated: 0, errors: [], notices: [] });
});

test("uses a current price when the old price is explicitly marked ANTES", async () => {
  const { repo, ports } = setup(1);
  await repo.init();
  ports.recognize = async () => ({
    width: 960, height: 1280, elapsedMs: 1,
    tokens: [
      { text: "NIKE 3", x: 127, y: 955, width: 107, height: 22 },
      { text: "TALLA", x: 120, y: 1045, width: 80, height: 21 },
      { text: "39 AL 42", x: 269, y: 1045, width: 178, height: 21 },
      { text: "25USD", x: 710, y: 1008, width: 123, height: 30 },
      { text: "ANTES", x: 694, y: 1076, width: 75, height: 20 },
      { text: "30USD", x: 784, y: 1076, width: 100, height: 20 },
    ],
  });
  ports.saveCompleteCard = async (card) => {
    assert.equal(card.priceCents, 2500);
    assert.deepEqual(card.availableSizes, [39, 40, 41, 42]);
    return "created";
  };
  assert.equal((await pickAndImportImages("card", ports)).created, 1);
});

test("recovers old pending sizes separated by Y without treating them as a range", () => {
  const tokens = [
    { text: "CÓDIGO 47", x: 100, y: 800, width: 130, height: 20 },
    { text: "TALLA", x: 100, y: 860, width: 80, height: 20 },
    { text: "35", x: 200, y: 860, width: 24, height: 20 },
    { text: "Y", x: 245, y: 860, width: 16, height: 20 },
    { text: "37", x: 281, y: 860, width: 24, height: 20 },
  ];
  const draft = {
    id: "47", kind: "card" as const, imageUri: "file:///47.jpg", reviewed: false,
    ocr: { width: 960, height: 1280, elapsedMs: 1, tokens },
    columns: [], rows: [], cells: [], patch: { code: "47", brand: "New Balance", priceCents: 3300 },
  };
  assert.deepEqual(recoverDraftMeasurements(draft).patch.availableSizes, [35, 37]);
});
