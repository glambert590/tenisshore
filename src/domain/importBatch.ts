import { importError } from "./importDiagnostics.ts";
import { hasCompactLabels } from "./compactCards.ts";
import { readSharedPriceCards } from "./splitCards.ts";
import { hasMultipleCardHeadings, defaultCardLabels, readCardLabel } from "./cardLabels.ts";
import type { CardLabel } from "./cardLabels.ts";
import { readOfferPrices } from "./cardOffers.ts";
import { cardPrices, normalizeCode, parseCard } from "./catalog.ts";
import { readCardMeasurements, sizeRetryBounds } from "./cardSizes.ts";
import { proposeTable } from "./table.ts";
import type { CompleteCard, ImportDiagnosticEvent, ImportDraft, OcrResult, Product } from "./types.ts";

const brands = [
  "Nike", "Timberland", "Puma", "Vans", "Converse", "Balenciaga",
  "New Balance", "Adidas",
];

function brandKey(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function suggestBrand(
  text: string,
  catalog: readonly Product[] = [],
  photoBrands: readonly string[] = [],
): string | undefined {
  const names = new Map<string, string>();
  for (const name of [...brands, ...catalog.flatMap((p) => p.brand ? [p.brand] : [])]) {
    const key = brandKey(name);
    if (key) names.set(key, name);
  }
  const words = ` ${brandKey(text)} `;
  const matches = [...names.keys()].filter((key) => words.includes(` ${key} `));
  // Prefer a longer stored name only when it accounts for every occurrence of the shorter name.
  const textKeys = matches.filter((key) => {
    let remainder = words;
    for (const longer of matches) {
      if (longer !== key && ` ${longer} `.includes(` ${key} `)) {
        remainder = remainder.replaceAll(longer, " ");
      }
    }
    return remainder.includes(` ${key} `);
  });
  const candidates = new Map(textKeys.map((key) => [key, names.get(key)!]));
  for (const name of photoBrands) {
    candidates.set(brandKey(name), name);
  }
  return candidates.size === 1 ? candidates.values().next().value : undefined;
}

export function readOcrBrand(ocr: OcrResult): string | undefined {
  return suggestBrand(ocr.tokens.map(({ text }) => text).join(" "), []);
}

export type PhotoSignature = { aspect: number; pixels: number[] };

export function samePhoto(a: PhotoSignature, b: PhotoSignature): boolean {
  if (Math.abs(Math.log(a.aspect / b.aspect)) > 0.03 ||
      a.pixels.length !== 768 || b.pixels.length !== 768) return false;
  let total = 0;
  let different = 0;
  for (let i = 0; i < a.pixels.length; i++) {
    const delta = Math.abs(a.pixels[i] - b.pixels[i]);
    total += delta;
    if (delta > 24) different++;
  }
  return total / 768 <= 7 && different <= 38;
}

interface SelectedImage {
  uri: string;
  width: number;
  height: number;
}
export interface ImageImportPorts {
  pick(options: {
    mediaTypes: "images"[];
    allowsMultipleSelection: boolean;
    allowsEditing: boolean;
    selectionLimit: number;
    quality: number;
  }): Promise<{ canceled: boolean; assets: SelectedImage[] | null }>;
  keepImage(image: SelectedImage): Promise<string>;
  recognize(uri: string): Promise<OcrResult>;
  recognizeSizeRegion?(uri: string, bounds: [number, number, number, number]): Promise<OcrResult | undefined>;
  listCatalog?(): Promise<Product[]>;
  photoSignature?(uri: string): Promise<PhotoSignature>;
  referenceUri?(product: Product): string | null;
  applyVerifiedStock?(code: string, priceCents?: number, sizes?: number[], brand?: string): Promise<boolean>;
  saveCompleteCard?(card: CompleteCard, uri: string, ocr: OcrResult): Promise<"created" | "updated">;
  saveSplitCards?(uri: string, plan: NonNullable<ReturnType<typeof readSharedPriceCards>>): Promise<("created" | "updated")[] | undefined>;
  saveIndependentCards?(uri: string, ocr: OcrResult, labels: readonly CardLabel[], diagnostics: ImportDiagnosticEvent[]): Promise<{
    outcomes: ("created" | "updated")[]; drafts: ImportDraft[];
  } | undefined>;
  repairMatchingPhoto?(code: string, brand: string, image: string, ocr: OcrResult): Promise<void>;
  discardImage?(uri: string): Promise<void>;
  makeId(): string;
  saveDraft(draft: ImportDraft): Promise<void>;
  onDraft(draft: ImportDraft): void;
  onDiagnostic?(event: string, details: Record<string, unknown>): void;
  onProgress(index: number, total: number): void;
}

export async function pickAndImportImages(
  kind: ImportDraft["kind"],
  ports: ImageImportPorts,
  labels: readonly CardLabel[] = defaultCardLabels,
): Promise<{ imported: number; created: number; updated: number; errors: string[]; notices: string[] }> {
  const selected = await ports.pick({
    mediaTypes: ["images"],
    allowsMultipleSelection: true,
    allowsEditing: false,
    selectionLimit: 0,
    quality: 1,
  });
  if (selected.canceled || !selected.assets?.length)
    return { imported: 0, created: 0, updated: 0, errors: [], notices: [] };
  ports.onDiagnostic?.("import.start", { kind, total: selected.assets.length });
  const catalog = kind === "card" ? (await ports.listCatalog?.()) ?? [] : [];
  let references: { brand: string; signature: PhotoSignature }[] | undefined;
  async function matchingPhotoBrands(uri: string): Promise<string[]> {
    const signatureFor = ports.photoSignature;
    if (!signatureFor || !ports.referenceUri || !catalog.some((p) => p.brand && p.photoPath)) return [];
    const signature = await signatureFor(uri).catch(() => null);
    if (!signature) return [];
    if (!references) {
      references = [];
      for (const product of catalog) {
        const path = ports.referenceUri(product);
        if (!product.brand || !path) continue;
        const signature = await signatureFor(path).catch(() => null);
        if (signature) references.push({ brand: product.brand, signature });
      }
    }
    return references.filter((ref) => samePhoto(signature, ref.signature)).map((ref) => ref.brand);
  }
  let imported = 0;
  let created = 0;
  let updated = 0;
  const notices: string[] = [];
  const errors: string[] = [];
  // Keep only one full-resolution image in processing at a time, regardless of batch size.
  for (const [index, asset] of selected.assets.entries()) {
    ports.onProgress(index + 1, selected.assets.length);
    const diagnostics: ImportDiagnosticEvent[] = [];
    let stage = "keepImage";
    let ocrInfo: Record<string, number> | undefined;
    let pending: string[] | undefined;
    try {
      const imageUri = await ports.keepImage(asset);
      stage = "ocr";
      const ocr = await ports.recognize(imageUri);
      ocrInfo = { width: ocr.width, height: ocr.height, tokens: ocr.tokens.length, elapsedMs: ocr.elapsedMs };
      stage = "process";
      const proposal =
        kind === "table"
          ? proposeTable(ocr)
          : { columns: [], rows: [], cells: [] };
      const text = ocr.tokens.map((t) => t.text).join(" ");
      const fields = parseCard(text);
      const normalized = text.normalize("NFD").replace(/\p{M}/gu, "");
      const explicitCode = normalized.match(/\bCODIGO\s*[:#-]?\s*([\w]+(?:[.,][\w]+)*)(?=\s|$)/i);
      const prices = readOfferPrices(ocr)?.map(({ cents }) => cents) ?? cardPrices(normalized);
      const price = prices.length && prices.every((n) => n === prices[0]) ? prices[0] : undefined;
      const multiple = kind === "card" && (hasMultipleCardHeadings(ocr) || hasCompactLabels(ocr, labels));
      if (multiple && ports.saveIndependentCards) {
        try {
          const result = await ports.saveIndependentCards(imageUri, ocr, labels, diagnostics);
          if (result) {
            created += result.outcomes.filter((outcome) => outcome === "created").length;
            updated += result.outcomes.filter((outcome) => outcome === "updated").length;
            imported += result.drafts.length;
            for (const draft of result.drafts) ports.onDraft(draft);
            if (!result.drafts.length) await ports.discardImage?.(imageUri).catch(() => undefined);
            continue;
          }
        } catch (error) {
          if (diagnostics.at(-1)?.outcome !== "error") diagnostics.push(importError("separation", error));
        }
      }
      if (multiple && ports.saveSplitCards) {
        try {
          const plan = readSharedPriceCards(ocr, labels);
          const saved = plan && await ports.saveSplitCards(imageUri, plan);
          if (saved) {
            created += saved.filter((outcome) => outcome === "created").length;
            updated += saved.filter((outcome) => outcome === "updated").length;
            await ports.discardImage?.(imageUri).catch(() => undefined);
            continue;
          }
        } catch (error) {
          diagnostics.push(importError("separation", error));
        }
      }
      const legacy = explicitCode && (normalized.match(/\bCODIGO\b/gi) ?? []).length === 1
        ? normalizeCode(explicitCode[1]) : undefined;
      const header = kind === "card" && !multiple && !legacy ? readCardLabel(ocr, labels) : undefined;
      const code = kind === "card" && !multiple ? (legacy ?? (header ? normalizeCode(header.code) : fields.code) ?? "") : "";
      const brand = kind === "card" && !multiple
        ? header?.brand || suggestBrand(text, catalog, await matchingPhotoBrands(imageUri))
        : undefined;
      if (multiple) notices.push(`Imagen ${index + 1}: hay varias fichas. Separa los recuadros en fotos distintas para importarlos.`);
      const trustedIdentity = !!(legacy || header?.brand);
      let measurements = kind === "card" && !multiple ? readCardMeasurements(ocr) : undefined;
      const retryBounds = !measurements && trustedIdentity && sizeRetryBounds(ocr);
      if (retryBounds && ports.recognizeSizeRegion) {
        try {
          const retry = await ports.recognizeSizeRegion(imageUri, retryBounds);
          if (retry) measurements = readCardMeasurements(retry);
          diagnostics.push({ stage: "sizes", outcome: measurements ? "ok" : "unresolved" });
        } catch (error) {
          diagnostics.push(importError("sizes", error));
        }
      }
      const availableSizes = measurements?.availableSizes;
      if (brand && code && trustedIdentity && price !== undefined && availableSizes?.length && ports.saveCompleteCard) {
        try {
          const outcome = await ports.saveCompleteCard({ code, brand, priceCents: price, availableSizes, sizeUnit: measurements?.sizeUnit }, imageUri, ocr);
          if (outcome === "created") created++;
          else {
            updated++;
            await ports.repairMatchingPhoto?.(code, brand, imageUri, ocr).catch(() => undefined);
          }
          await ports.discardImage?.(imageUri).catch(() => undefined);
          continue;
        } catch (error) {
          diagnostics.push(importError("save", error));
          notices.push(`Imagen ${index + 1}: no se pudo guardar automáticamente. La ficha quedó en revisión.`);
        }
      } else if (
        brand && code && trustedIdentity && !measurements?.sizeUnit &&
        (price !== undefined || availableSizes !== undefined) &&
        await ports.applyVerifiedStock?.(code, price, availableSizes, brand)
      ) {
        updated++;
        await ports.repairMatchingPhoto?.(code, brand, imageUri, ocr).catch(() => undefined);
        if (price === undefined || availableSizes === undefined) {
          const missing = [availableSizes === undefined && "tallas", price === undefined && "precio"].filter(Boolean);
          notices.push(`${code}: se conservaron los datos anteriores de ${missing.join(" y ")}.`);
        }
        await ports.discardImage?.(imageUri).catch(() => undefined);
        continue;
      }
      pending = [
        ...(multiple ? ["separation"] : []),
        ...(!code && !multiple ? ["code"] : []),
        ...(!brand && !multiple ? ["brand"] : []),
        ...(price === undefined ? ["price"] : []),
        ...(!availableSizes?.length && !multiple ? ["sizes"] : []),
        ...(!trustedIdentity && !multiple ? ["identity"] : []),
      ];
      stage = "saveDraft";
      const draft: ImportDraft = {
        id: ports.makeId(),
        kind,
        imageUri,
        ocr,
        ...proposal,
        patch: {
          code,
          ...(brand ? { brand } : {}),
          ...(!multiple ? measurements : {}),
          ...(kind === "card" && !multiple && fields.priceCents !== null
            ? { priceCents: fields.priceCents }
            : {}),
        },
        reviewed: false,
        ...(diagnostics.length ? { diagnostics } : {}),
      };
      await ports.saveDraft(draft);
      ports.onDraft(draft);
      imported++;
    } catch (error) {
      const failure = importError("save", error);
      ports.onDiagnostic?.("import.error", {
        image: index + 1,
        stage,
        error: failure.detail,
        code: failure.code,
        ocr: ocrInfo,
      });
      errors.push(
        `Imagen ${index + 1}: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      if (pending || diagnostics.length) {
        ports.onDiagnostic?.("import.image", {
          image: index + 1, ocr: ocrInfo, pending, events: diagnostics,
        });
      }
    }
  }
  ports.onDiagnostic?.("import.finish", { imported, created, updated, errors: errors.length });
  return { imported, created, updated, errors, notices };
}
