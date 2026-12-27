import type {
  AvailabilityRow,
  BackupManifest,
  CellMark,
  Product,
} from "./types.ts";

export function normalizeCode(raw: string): string {
  const code = raw.trim().replace(/,/g, ".");
  if (!code || code.length > 80 || !/^[\p{L}\p{N}._-]+$/u.test(code))
    throw new Error("Introduce un código válido, sin espacios.");
  return code;
}

export function productKey(code: string, brand?: string | null, variant?: string): string {
  const identity = [normalizeCode(code), brand?.trim().replace(/\s+/g, " ").normalize("NFC").toLowerCase() ?? ""];
  if (variant) identity.push(normalizeCode(variant));
  return JSON.stringify(identity);
}

export function displayCode({ code, variant }: { code: string; variant?: string }): string {
  return variant ? `${code} · ${variant}` : code;
}

export function parsePrice(raw: string): number {
  const value = raw
    .trim()
    .replace(/USD|\$/gi, "")
    .trim()
    .replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(value))
    throw new Error("Introduce un precio en USD con hasta dos decimales.");
  const [whole, decimals = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  if (!Number.isSafeInteger(cents))
    throw new Error("El precio es demasiado grande.");
  return cents;
}

export function parseMark(text: string): CellMark {
  const compact = text.toUpperCase().replace(/\s/g, "");
  if (compact === "") return "empty";
  if (/^X(?:½|1\/2)$/.test(compact)) return "half";
  if (compact === "X") return "whole";
  return "pending";
}

export function reviewIssues(rows: AvailabilityRow[]): string[] {
  const issues: string[] = [];
  const seen = new Map<string, string>();
  for (const row of rows) {
    try {
      normalizeCode(row.code);
    } catch {
      issues.push("Hay un código inválido.");
    }
    if (
      !Number.isInteger(row.baseSize) ||
      row.baseSize <= 0 ||
      row.baseSize > 100
    )
      issues.push("Hay una fila de talla inválida.");
    if (!row.reviewed || row.mark === "pending")
      issues.push(`Revisa ${row.code}, talla ${row.baseSize}.`);
    const key = `${productKey(row.code, row.brand)}\0${row.baseSize}`;
    const previous = seen.get(key);
    if (previous && previous !== row.mark)
      issues.push(`Conflicto en ${row.code}, talla ${row.baseSize}.`);
    seen.set(key, row.mark);
  }
  return [...new Set(issues)];
}

export function applyRows(
  product: Product,
  rows: AvailabilityRow[],
  at: string,
): Product {
  const ownRows = rows.filter((r) => normalizeCode(r.code) === product.code);
  const issues = reviewIssues(ownRows);
  if (issues.length) throw new Error(issues.join("\n"));
  if (product.sizeUnit === "cm") return product;
  const sizes = new Set(product.availableSizes);
  for (const row of ownRows) {
    sizes.delete(row.baseSize);
    sizes.delete(row.baseSize + 0.5);
    if (row.mark === "whole") sizes.add(row.baseSize);
    if (row.mark === "half") sizes.add(row.baseSize + 0.5);
  }
  return {
    ...product,
    availableSizes: [...sizes].sort((a, b) => a - b),
    availabilityKnown: product.availabilityKnown || ownRows.length > 0,
    updatedAt: ownRows.length ? at : product.updatedAt,
  };
}

export function filterProducts(
  products: Product[],
  filters: { brand?: string; size?: number; code?: string },
): Product[] {
  return products.filter(
    (p) =>
      (!filters.brand ||
        p.brand?.toLocaleLowerCase() === filters.brand.toLocaleLowerCase()) &&
      (!filters.code ||
        p.code
          .toLocaleLowerCase()
          .includes(
            filters.code.trim().replace(",", ".").toLocaleLowerCase(),
          )) &&
      (filters.size === undefined ||
        (p.sizeUnit !== "cm" && p.availabilityKnown && p.availableSizes.includes(filters.size))),
  );
}

export function missingFields(p: Product): string[] {
  return [
    !p.brand && "marca",
    !p.photoPath && "foto",
    p.priceCents === null && "precio",
    !p.availabilityKnown && "disponibilidad",
    p.availabilityKnown &&
      p.availableSizes.length === 0 &&
      "tallas disponibles",
  ].filter((s): s is string => typeof s === "string");
}

export function shareBatches(products: Product[]): {
  batches: Product[][];
  excluded: Product[];
} {
  const valid = products.filter((p) => missingFields(p).length === 0);
  const batches: Product[][] = [];
  for (let i = 0; i < valid.length; i += 20)
    batches.push(valid.slice(i, i + 20));
  return {
    batches,
    excluded: products.filter((p) => missingFields(p).length > 0),
  };
}

export interface CatalogSharePhoto {
  product: Product;
  path: string;
}

export function catalogPhotoBatches(products: Product[], includeAdditional: boolean): CatalogSharePhoto[][] {
  const photos = products.flatMap((product) => {
    if (!product.photoPath) return [];
    const paths = new Set([
      product.photoPath,
      ...(includeAdditional ? product.extraPhotoPaths ?? [] : []),
    ]);
    return [...paths].map((path) => ({ product, path }));
  });
  const batches: CatalogSharePhoto[][] = [];
  for (let start = 0; start < photos.length; start += 20)
    batches.push(photos.slice(start, start + 20));
  return batches;
}

export function cardPrices(text: string): number[] {
  return [...text.matchAll(/(?:\$\s*(\d+(?:[.,]\d{1,2})?)(?![\d.,])|(?<![\w.,-])(\d+(?:[.,]\d{1,2})?)\s*USD\b)/gi)]
    .map((match) => parsePrice(match[1] ?? match[2]));
}

export function parseCard(text: string): {
  code: string | null;
  priceCents: number | null;
} {
  const normalized = text.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const codeMatch = normalized.match(
    /\bCODIGO\s*[:#-]?\s*([\w]+(?:[.,][\w]+)*)/i,
  );
  const priceMatch =
    normalized.match(/(\d+(?:[.,]\d{1,2})?)\s*USD/i) ??
    normalized.match(/\$\s*(\d+(?:[.,]\d{1,2})?)/);
  return {
    code: codeMatch ? normalizeCode(codeMatch[1]) : null,
    priceCents: priceMatch ? parsePrice(priceMatch[1]) : null,
  };
}

export function blankProduct(code: string): Product {
  return {
    code: normalizeCode(code),
    brand: null,
    priceCents: null,
    photoPath: null,
    thumbnailPath: null,
    availableSizes: [],
    availabilityKnown: false,
    updatedAt: null,
  };
}

export function validateProduct(p: Product): Product {
  if (p.verified !== undefined && typeof p.verified !== "boolean")
    throw new Error("Verificación inválida.");
  if (p.variant !== undefined && normalizeCode(p.variant) !== p.variant) throw new Error("Subcódigo inválido.");
  if (normalizeCode(p.code) !== p.code)
    throw new Error("Código sin normalizar.");
  if (p.brand !== null && (typeof p.brand !== "string" || !p.brand.trim()))
    throw new Error("Marca inválida.");
  if (
    p.priceCents !== null &&
    (!Number.isSafeInteger(p.priceCents) || p.priceCents < 0)
  )
    throw new Error("Precio inválido.");
  if (p.sizeUnit !== undefined && p.sizeUnit !== "cm") throw new Error("Unidad de talla inválida.");
  if (
    !Array.isArray(p.availableSizes) ||
    p.availableSizes.some(
      (s) =>
        !Number.isFinite(s) || s <= 0 || (p.sizeUnit === "cm" ? s > 40 : s > 100 || !Number.isInteger(s * 2)),
    ) ||
    new Set(p.availableSizes).size !== p.availableSizes.length
  )
    throw new Error("Tallas inválidas.");
  if (
    typeof p.availabilityKnown !== "boolean" ||
    (!p.availabilityKnown && p.availableSizes.length > 0)
  )
    throw new Error("Disponibilidad inválida.");
  if (
    p.updatedAt !== null &&
    (typeof p.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(p.updatedAt)))
  )
    throw new Error("Fecha inválida.");
  if (
    p.extraPhotoPaths !== undefined &&
    (!Array.isArray(p.extraPhotoPaths) ||
      p.extraPhotoPaths.some((path) => typeof path !== "string") ||
      new Set(p.extraPhotoPaths).size !== p.extraPhotoPaths.length)
  )
    throw new Error("Fotos adicionales inválidas.");
  for (const path of [p.photoPath, p.thumbnailPath, ...(p.extraPhotoPaths ?? [])]) {
    if (
      path !== null &&
      (typeof path !== "string" ||
        !/^photos\/[a-zA-Z0-9_-]+\.(jpg|jpeg|png)$/.test(path))
    )
      throw new Error("Ruta de foto inválida.");
  }
  return p;
}

export function validateBackup(value: unknown): BackupManifest {
  if (
    !value ||
    typeof value !== "object" ||
    !("version" in value) ||
    (value.version !== 1 && value.version !== 2) ||
    !("products" in value) ||
    !Array.isArray(value.products)
  )
    throw new Error("Copia incompatible. Se necesita formato versión 1 o 2.");
  const seen = new Set<string>();
  const products = value.products.map((raw) => {
    if (!raw || typeof raw !== "object") throw new Error("Producto inválido.");
    const p = validateProduct(raw as Product);
    const key = productKey(p.code, p.brand, p.variant);
    if (seen.has(key)) throw new Error(`Código y marca duplicados: ${p.code}.`);
    seen.add(key);
    return p;
  });
  return { version: value.version, products };
}
