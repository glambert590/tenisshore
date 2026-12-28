import { inheritConfirmedFields, type ConfirmedCardFields } from "../domain/draft.ts";
import { defaultCardLabels, labelKey } from "../domain/cardLabels.ts";
import type { CardLabel } from "../domain/cardLabels.ts";
import type { OcrFormat } from "../domain/ocrFormats.ts";
import type { Invoice, InvoiceTemplate } from "../domain/invoices.ts";
import {
  applyRows,
  blankProduct,
  normalizeCode,
  productKey,
  reviewIssues,
  validateBackup,
  validateProduct,
} from "../domain/catalog.ts";
import type {
  AvailabilityRow,
  CompleteCard,
  SavedPhoto,
  ImportDraft,
  Product,
  ProductPatch,
} from "../domain/types.ts";

export type SqlValue = string | number | null;
export interface SqlDatabase {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
  all<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
}

export class CatalogRepository {
  private db: SqlDatabase;
  private queue: Promise<unknown> = Promise.resolve();
  constructor(db: SqlDatabase) {
    this.db = db;
  }
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }
  private async transaction(work: () => Promise<void>): Promise<void> {
    await this.db.exec("BEGIN IMMEDIATE");
    try {
      await work();
      await this.db.exec("COMMIT");
    } catch (error) {
      await this.db.exec("ROLLBACK");
      throw error;
    }
  }
  init(): Promise<void> {
    return this.exclusive(async () => {
      const versions = await this.db.all<{ user_version: number }>(
        "PRAGMA user_version",
      );
      if (versions[0]?.user_version > 2)
        throw new Error(
          "La base de datos necesita una versión más reciente de la app.",
        );
      await this.db.exec("PRAGMA journal_mode = WAL");
      await this.transaction(async () => {
        await this.db.exec(
          "CREATE TABLE IF NOT EXISTS card_labels (label_key TEXT PRIMARY KEY NOT NULL, label TEXT NOT NULL, brand TEXT NOT NULL); CREATE TABLE IF NOT EXISTS products (code TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS drafts (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS invoice_templates (id TEXT PRIMARY KEY NOT NULL, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS invoices (id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL);",
        );
        await this.db.exec("CREATE TABLE IF NOT EXISTS ocr_formats (payload TEXT PRIMARY KEY NOT NULL, confirmed_at INTEGER NOT NULL);");
        if ((versions[0]?.user_version ?? 0) < 2) {
          const products = await this.load();
          await this.db.exec("DELETE FROM products;");
          for (const product of products) await this.put(product);
          await this.db.exec("PRAGMA user_version = 2;");
        }
      });
    });
  }
  private async load(): Promise<Product[]> {
    return (
      await this.db.all<{ payload: string }>(
        "SELECT payload FROM products ORDER BY code",
      )
    ).map((r) => JSON.parse(r.payload) as Product);
  }
  list(): Promise<Product[]> {
    return this.exclusive(() => this.load());
  }
  private async put(product: Product): Promise<void> {
    validateProduct(product);
    await this.db.run(
      "INSERT INTO products(code, payload) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET payload = excluded.payload",
      [productKey(product.code, product.brand, product.variant), JSON.stringify(product)],
    );
  }
  save(product: Product, previousKey?: string): Promise<void> {
    return this.exclusive(() => this.transaction(async () => {
      const key = productKey(product.code, product.brand, product.variant);
      if (previousKey !== undefined && previousKey !== key) {
        const duplicate = await this.db.all("SELECT code FROM products WHERE code = ?", [key]);
        if (duplicate.length) throw new Error("Ya existe un producto con ese código y marca.");
        await this.db.run("DELETE FROM products WHERE code = ?", [previousKey]);
      }
      await this.put(product);
    }));
  }
  listCardLabels(): Promise<CardLabel[]> {
    return this.exclusive(async () => {
      const saved = await this.db.all<CardLabel>("SELECT label, brand FROM card_labels ORDER BY label_key");
      const entries = new Map(defaultCardLabels.map((entry) => [labelKey(entry.label), entry]));
      for (const entry of saved) entries.set(labelKey(entry.label), entry);
      return [...entries.values()];
    });
  }
  saveCardLabel(label: string, brand: string): Promise<void> {
    label = label.trim();
    brand = brand.trim();
    const key = labelKey(label);
    if (!/^\p{L}[\p{L}\d -]*$/u.test(label) || !key || !brand ||
        ["CODIGO", "TALLA", "TALLAS", "PRECIO", "TIENDA", "USD", "CM"].includes(key)) {
      throw new Error("Escribe una etiqueta válida y el nombre de la marca.");
    }
    return this.exclusive(() => this.db.run(
      "INSERT INTO card_labels(label_key, label, brand) VALUES (?, ?, ?) ON CONFLICT(label_key) DO UPDATE SET label = excluded.label, brand = excluded.brand",
      [key, label, brand],
    ));
  }
  deleteProduct(code: string, brand?: string | null, variant?: string): Promise<void> {
    return this.deleteProducts([productKey(code, brand, variant)]);
  }
  deleteProducts(keys: readonly string[]): Promise<void> {
    return this.exclusive(() => this.transaction(async () => {
      for (const key of keys) await this.db.run("DELETE FROM products WHERE code = ?", [key]);
    }));
  }
  saveDraft(draft: ImportDraft): Promise<void> {
    return this.exclusive(() =>
      this.db.run(
        "INSERT INTO drafts(id, payload) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
        [draft.id, JSON.stringify(draft)],
      ),
    );
  }
  listOcrFormats(): Promise<OcrFormat[]> {
    return this.exclusive(async () => (await this.db.all<{ payload: string }>(
      "SELECT payload FROM ocr_formats ORDER BY confirmed_at DESC",
    )).map(({ payload }) => JSON.parse(payload) as OcrFormat));
  }
  saveOcrFormat(format: OcrFormat): Promise<void> {
    return this.exclusive(() => this.transaction(async () => {
      await this.db.run(
        "INSERT INTO ocr_formats (payload, confirmed_at) VALUES (?, ?) ON CONFLICT(payload) DO UPDATE SET confirmed_at = excluded.confirmed_at",
        [JSON.stringify(format), Date.now()],
      );
      await this.db.run("DELETE FROM ocr_formats WHERE payload IN (SELECT payload FROM ocr_formats ORDER BY confirmed_at DESC LIMIT -1 OFFSET 50)");
    }));
  }
  replaceDraftIfUnchanged(previous: ImportDraft, next: ImportDraft): Promise<boolean> {
    return this.exclusive(async () => {
      const [stored] = await this.db.all<{ payload: string }>("SELECT payload FROM drafts WHERE id = ?", [previous.id]);
      if (stored?.payload !== JSON.stringify(previous)) return false;
      await this.db.run("UPDATE drafts SET payload = ? WHERE id = ?", [JSON.stringify(next), previous.id]);
      return true;
    });
  }
  listDrafts(): Promise<ImportDraft[]> {
    return this.exclusive(async () =>
      (
        await this.db.all<{ payload: string }>(
          "SELECT payload FROM drafts ORDER BY id",
        )
      ).map((r) => JSON.parse(r.payload) as ImportDraft),
    );
  }
  deleteDraft(id: string): Promise<void> {
    return this.deleteDrafts([id]);
  }
  deleteDrafts(ids: readonly string[]): Promise<void> {
    return this.exclusive(() => this.transaction(async () => {
      for (const id of ids) await this.db.run("DELETE FROM drafts WHERE id = ?", [id]);
    }));
  }
  repairPrimaryPhoto(code: string, brand: string, crop: (path: string) => Promise<SavedPhoto | undefined>): Promise<void> {
    return this.exclusive(async () => {
      const [row] = await this.db.all<{ payload: string }>("SELECT payload FROM products WHERE code = ?", [productKey(code, brand)]);
      if (!row) return;
      const product = JSON.parse(row.payload) as Product;
      if (!product.photoPath) return;
      const photo = await crop(product.photoPath);
      if (photo) await this.transaction(() => this.put({ ...product, ...photo }));
    });
  }
  applyVerifiedCardStock(code: string, priceCents?: number, availableSizes?: number[], brand?: string): Promise<boolean> {
    return this.exclusive(async () => {
      if (!brand?.trim()) return false;
      const [row] = await this.db.all<{ payload: string }>(
        "SELECT payload FROM products WHERE code = ?", [productKey(code, brand)],
      );
      const existing = row ? JSON.parse(row.payload) as Product : undefined;
      // Existing complete fichas predate the verification flag.
      const verified = existing?.verified ?? Boolean(existing?.brand && existing.photoPath && existing.priceCents !== null);
      if (!existing || !verified || (existing.sizeUnit === "cm" && availableSizes !== undefined)) return false;
      if (priceCents !== undefined || availableSizes !== undefined) {
        const next = {
          ...existing,
          ...(priceCents !== undefined && { priceCents }),
          ...(availableSizes !== undefined && {
            availableSizes,
            availabilityKnown: true,
            updatedAt: new Date().toISOString(),
          }),
        };
        await this.transaction(() => this.put(next));
      }
      return true;
    });
  }
  async saveCompleteCard(
    card: CompleteCard,
    preparePhoto: () => Promise<SavedPhoto>,
    draft?: ImportDraft,
    shouldSave?: () => boolean,
  ): Promise<"created" | "updated"> {
    const [result] = await this.saveCompleteCards([{ card, preparePhoto }], draft, [], shouldSave);
    return result;
  }
  saveCompleteCards(
    entries: readonly { card: CompleteCard; preparePhoto: () => Promise<SavedPhoto> }[],
    draft?: ImportDraft,
    pending: readonly ImportDraft[] = [],
    shouldSave?: () => boolean,
  ): Promise<("created" | "updated")[]> {
    return this.exclusive(async () => {
      if (shouldSave && !shouldSave()) throw new Error("La revisión de la ficha está en pausa.");
      const products: Product[] = [];
      const results: ("created" | "updated")[] = [];
      const keys = new Set<string>();
      for (const { card, preparePhoto } of entries) {
        const code = normalizeCode(card.code);
        const brand = card.brand.trim();
        if (!brand || !card.availableSizes.length) throw new Error("La ficha automática necesita marca y tallas.");
        const key = productKey(code, brand, card.variant);
        if (keys.has(key)) throw new Error("La imagen tiene dos fichas con el mismo código y marca.");
        keys.add(key);
        const [row] = await this.db.all<{ payload: string }>("SELECT payload FROM products WHERE code = ?", [key]);
        const existing = row ? JSON.parse(row.payload) as Product : undefined;
        if (existing?.sizeUnit === "cm" && !card.sizeUnit) {
          throw new Error("La ficha guardada utiliza centímetros y la foto no confirma esa unidad.");
        }
        const product: Product = {
          ...(existing ?? blankProduct(code)),
          ...card,
          code,
          brand: existing?.brand ?? brand,
          sizeUnit: card.sizeUnit,
          availabilityKnown: true,
          verified: true,
          updatedAt: new Date().toISOString(),
        };
        if (draft?.patch.extraPhotoPaths?.length) {
          product.extraPhotoPaths = [...new Set([...(product.extraPhotoPaths ?? []), ...draft.patch.extraPhotoPaths])];
        }
        if (!product.photoPath && draft?.patch.photoPath) {
          product.photoPath = draft.patch.photoPath;
          product.thumbnailPath = draft.patch.thumbnailPath ?? null;
        }
        validateProduct(product);
        if (!product.photoPath) Object.assign(product, await preparePhoto());
        products.push(product);
        results.push(existing ? "updated" : "created");
      }
      await this.transaction(async () => {
        if (draft) {
          const [stored] = await this.db.all<{ payload: string }>("SELECT payload FROM drafts WHERE id = ?", [draft.id]);
          if (stored?.payload !== JSON.stringify(draft)) throw new Error("La ficha pendiente cambió durante la importación.");
        }
        if (shouldSave && !shouldSave()) throw new Error("La revisión de la ficha está en pausa.");
        for (const product of products) await this.put(product);
        for (const item of pending) await this.db.run("INSERT INTO drafts(id, payload) VALUES (?, ?)",
          [item.id, JSON.stringify(item)]);
        if (draft) await this.db.run("DELETE FROM drafts WHERE id = ?", [draft.id]);
      });
      return results;
    });
  }
  applyImport(
    patches: ProductPatch[],
    rows: AvailabilityRow[],
    draftIds: string[],
    sharedFields?: { source: ImportDraft } & ConfirmedCardFields,
  ): Promise<void> {
    return this.exclusive(async () => {
      const existing = await this.load();
      const resolveBrand = (code: string, brand?: string | null) => {
        if (brand?.trim()) return brand.trim();
        const matches = [...new Map([
          ...existing.filter((p) => p.code === code && p.brand && !p.variant).map((p) => [productKey(code, p.brand), p.brand] as const),
          ...patches.filter((p) => normalizeCode(p.code) === code && p.brand && !p.variant).map((p) => [productKey(code, p.brand), p.brand] as const),
        ]).values()];
        if (matches.length > 1) throw new Error(`Selecciona la marca para el código ${code} en la tabla.`);
        return matches[0] ?? null;
      };
      const normalizedRows = rows.map((r) => ({
        ...r,
        code: normalizeCode(r.code),
        brand: resolveBrand(normalizeCode(r.code), r.brand),
      }));
      const issues = reviewIssues(normalizedRows);
      if (issues.length) throw new Error(issues.join("\n"));
      const changes = new Map<string, ProductPatch>();
      for (const patch of patches) {
        const code = normalizeCode(patch.code),
          identity = productKey(code, patch.brand, patch.variant), previous = changes.get(identity);
        for (const key of [
          "priceCents",
          "photoPath",
          "thumbnailPath",
        ] as const) {
          if (
            previous?.[key] !== undefined &&
            patch[key] !== undefined &&
            previous[key] !== patch[key]
          )
            throw new Error(
              `Hay dos fichas con datos distintos para ${code}. Conserva una o corrige ambas.`,
            );
        }
        if (previous?.availableSizes && patch.availableSizes &&
            previous.availableSizes.join(",") !== patch.availableSizes.join(",")) {
          throw new Error(`Hay dos fichas con tallas distintas para ${code}.`);
        }
        const extras = previous?.extraPhotoPaths || patch.extraPhotoPaths
          ? { extraPhotoPaths: [...new Set([...(previous?.extraPhotoPaths ?? []), ...(patch.extraPhotoPaths ?? [])])] }
          : {};
        changes.set(identity, { ...previous, ...patch, ...extras, code });
      }
      await this.transaction(async () => {
        const products = new Map(existing.map((p) => [productKey(p.code, p.brand, p.variant), p]));
        const rowGroups = new Map<string, AvailabilityRow[]>();
        for (const row of normalizedRows) {
          const key = productKey(row.code, row.brand);
          rowGroups.set(key, [...(rowGroups.get(key) ?? []), row]);
        }
        const keys = new Set([...changes.keys(), ...rowGroups.keys()]);
        for (const key of keys) {
          const patch = changes.get(key);
          const ownRows = rowGroups.get(key) ?? [];
          const code = patch?.code ?? ownRows[0].code;
          const brand = patch?.brand ?? ownRows[0]?.brand ?? null;
          const legacyKey = productKey(code);
          const legacy = !patch?.variant && key !== legacyKey && !keys.has(legacyKey) &&
            [...keys].filter((candidate) => JSON.parse(candidate)[0] === code).length === 1 &&
            !existing.some((product) => product.code === code && product.brand)
            ? products.get(legacyKey) : undefined;
          let p = { ...(products.get(key) ?? legacy ?? blankProduct(code)), brand };
          if (legacy) await this.db.run("DELETE FROM products WHERE code = ?", [legacyKey]);
          if (patch?.availableSizes && p.sizeUnit === "cm" && patch.sizeUnit !== "cm") {
            throw new Error(`El código ${code} usa centímetros. Edita las medidas en la ficha del producto.`);
          }
          if (patch)
            p = {
              ...p,
              ...Object.fromEntries(
                Object.entries(patch).filter(
                  ([, value]) => value !== undefined,
                ),
              ),
              ...(patch.availableSizes && {
                availabilityKnown: true,
                updatedAt: new Date().toISOString(),
              }),
              ...(patch.extraPhotoPaths && {
                extraPhotoPaths: [...new Set([...(p.extraPhotoPaths ?? []), ...patch.extraPhotoPaths])],
              }),
            };
          p = applyRows(p, ownRows, new Date().toISOString());
          await this.put(p);
        }
        if (sharedFields) {
          const rows = await this.db.all<{ payload: string }>("SELECT payload FROM drafts ORDER BY id");
          for (const { payload } of rows) {
            const draft = JSON.parse(payload) as ImportDraft;
            if (draftIds.includes(draft.id)) continue;
            const next = inheritConfirmedFields(draft, sharedFields.source, sharedFields);
            if (next !== draft) {
              await this.db.run("UPDATE drafts SET payload = ? WHERE id = ?", [JSON.stringify(next), draft.id]);
            }
          }
        }
        for (const id of draftIds)
          await this.db.run("DELETE FROM drafts WHERE id = ?", [id]);
      });
    });
  }
  listInvoiceTemplates(): Promise<InvoiceTemplate[]> {
    return this.exclusive(async () =>
      (await this.db.all<{ payload: string }>("SELECT payload FROM invoice_templates"))
        .map((row) => JSON.parse(row.payload) as InvoiceTemplate)
        .sort((a, b) => a.business.localeCompare(b.business) || a.name.localeCompare(b.name)),
    );
  }
  saveInvoiceTemplate(template: InvoiceTemplate): Promise<void> {
    return this.exclusive(() => this.db.run(
      "INSERT INTO invoice_templates(id, payload) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload",
      [template.id, JSON.stringify(template)],
    ));
  }
  listInvoices(): Promise<Invoice[]> {
    return this.exclusive(async () =>
      (await this.db.all<{ payload: string }>("SELECT payload FROM invoices ORDER BY created_at DESC, id DESC"))
        .map((row) => JSON.parse(row.payload) as Invoice),
    );
  }
  saveInvoice(invoice: Invoice): Promise<void> {
    return this.exclusive(() => this.db.run(
      "INSERT INTO invoices(id, created_at, payload) VALUES (?, ?, ?)",
      [invoice.id, invoice.createdAt, JSON.stringify(invoice)],
    ));
  }
  updateInvoice(invoice: Invoice): Promise<void> {
    return this.exclusive(() => this.db.run(
      "UPDATE invoices SET payload = ? WHERE id = ?",
      [JSON.stringify(invoice), invoice.id],
    ));
  }
  restore(manifest: unknown): Promise<void> {
    return this.exclusive(async () => {
      const validated = validateBackup(manifest);
      await this.transaction(async () => {
        await this.db.exec("DELETE FROM products; DELETE FROM drafts;");
        for (const p of validated.products) await this.put(p);
      });
    });
  }
}
