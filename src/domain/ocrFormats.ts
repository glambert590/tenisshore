import { cardSizeHeadings, hasMultipleCardHeadings, labelKey, readBrandedCode, type CardLabel } from "./cardLabels.ts";
import { readOfferPrices } from "./cardOffers.ts";
import { cardPrices, normalizeCode, parseCard } from "./catalog.ts";
import { readCardMeasurements } from "./cardSizes.ts";
import { hasCompactLabels } from "./compactCards.ts";
import type { ImportDraft, OcrResult, OcrToken, ProductPatch } from "./types.ts";

export type OcrFormatField = "code" | "sizes" | "price";
export type OcrFormatBounds = [number, number, number, number];
export interface OcrFormat {
  aspect: number;
  heading: { x: number; y: number; height: number };
  zones: Partial<Record<OcrFormatField, OcrFormatBounds>>;
}

function rows(tokens: OcrToken[]): OcrToken[][] {
  const result: OcrToken[][] = [];
  for (const token of [...tokens].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = result.find(([first]) => Math.abs(first.y - token.y) <= Math.max(first.height, token.height) * 0.65);
    if (row) row.push(token);
    else result.push([token]);
  }
  return result.map((row) => row.sort((a, b) => a.x - b.x));
}

const rowText = (tokens: OcrToken[]) => tokens.map(({ text }) => text).join(" ").trim();

function readCodeLine(text: string, labels: readonly CardLabel[]): Pick<ProductPatch, "code" | "brand"> | undefined {
  const flat = text.normalize("NFD").replace(/\p{M}/gu, "");
  if (/^CODIGO\s*[:#-]?\s*\d+[\w.,]*$/i.test(flat)) {
    const { code } = parseCard(flat);
    if (code) return { code };
  }
  const reading = readBrandedCode(text, labels);
  return reading && { ...reading, code: normalizeCode(reading.code) };
}

function zone(tokens: OcrToken[], ocr: OcrResult): OcrFormatBounds {
  const padX = Math.max(6, ocr.width * 0.025);
  const padY = Math.max(4, ocr.height * 0.012);
  return [
    Math.max(0, Math.min(...tokens.map((t) => t.x)) - padX) / ocr.width,
    Math.max(0, Math.min(...tokens.map((t) => t.y)) - padY) / ocr.height,
    Math.min(ocr.width, Math.max(...tokens.map((t) => t.x + t.width)) + padX) / ocr.width,
    Math.min(ocr.height, Math.max(...tokens.map((t) => t.y + t.height)) + padY) / ocr.height,
  ];
}

export function learnOcrFormat(draft: ImportDraft, confirmed: ProductPatch, labels: readonly CardLabel[]): OcrFormat | undefined {
  const { ocr } = draft;
  const [heading, second] = cardSizeHeadings(ocr);
  if (draft.kind !== "card" || draft.splitProduct || !heading || second ||
      !ocr.width || !ocr.height || heading.y < ocr.height * 0.42 ||
      hasMultipleCardHeadings(ocr) || hasCompactLabels(ocr, labels)) return;

  const zones: OcrFormat["zones"] = {};
  const grouped = rows(ocr.tokens);
  const headings = grouped.filter(([t]) => t.y < heading.y - heading.height * 0.6 &&
    t.y >= heading.y - ocr.height * 0.2 && Math.abs(t.x - heading.x) < ocr.width * 0.06)
    .flatMap((row) => {
      const reading = readCodeLine(rowText(row), labels);
      return reading && (!reading.brand || labelKey(reading.brand) === labelKey(confirmed.brand ?? "")) ? [{ row, reading }] : [];
    });
  const exact = headings.filter(({ reading }) => reading.code === confirmed.code);
  const matching = exact.length ? exact : headings;
  // A single labeled row can teach its position even when its OCR value was corrected.
  if (matching.length === 1) zones.code = zone(matching[0].row, ocr);

  const currency = grouped.flatMap((row) => {
    const text = rowText(row);
    const prices = cardPrices(text);
    if (/\bANTES\b/i.test(text) || prices.length !== 1 || prices[0] !== confirmed.priceCents ||
        row[0].y < heading.y - ocr.height * 0.12) return [];
    const mark = row.findIndex(({ text }) => /USD|\$/i.test(text));
    if (mark < 0) return [];
    const previous = row[mark - 1];
    return [previous && /^USD$/i.test(row[mark].text) && /^\d+(?:[.,]\d+)?$/.test(previous.text)
      ? [previous, row[mark]] : [row[mark]]];
  });
  if (currency.length === 1) zones.price = zone(currency[0], ocr);

  if (confirmed.availableSizes?.length) {
    const priceX = currency[0]?.[0].x ?? ocr.width;
    const adjacentPrice = currency[0] && Math.abs(currency[0][0].y - heading.y) <= heading.height * 3 &&
      priceX > heading.x + heading.width;
    const sizes = ocr.tokens.filter((t) => t !== heading && t.y >= heading.y - heading.height * 0.65 &&
      t.y <= heading.y + heading.height * 4 && t.x >= heading.x - heading.height &&
      (!adjacentPrice || t.x + t.width <= priceX) &&
      /^(?:[\d.,;\s–—-]+|AL|CM)$/i.test(t.text.trim()));
    const measured = readCardMeasurements(ocr);
    if (sizes.length || measured?.availableSizes.length) zones.sizes = zone([heading, ...sizes], ocr);
  }
  if (!Object.keys(zones).length) return;
  const round = (n: number) => Number(n.toFixed(3));
  for (const field of Object.keys(zones) as OcrFormatField[]) {
    zones[field] = zones[field]!.map(round) as OcrFormatBounds;
  }
  return {
    aspect: round(ocr.width / ocr.height),
    heading: { x: round(heading.x / ocr.width), y: round(heading.y / ocr.height), height: round(heading.height / ocr.height) },
    zones,
  };
}

export function planOcrFormatRetries(draft: ImportDraft, formats: readonly OcrFormat[], labels: readonly CardLabel[]) {
  const { ocr, patch } = draft;
  const [heading, second] = cardSizeHeadings(ocr);
  if (!formats.length || draft.kind !== "card" || draft.reviewed || draft.splitProduct || !heading || second ||
      !ocr.width || !ocr.height || heading.y < ocr.height * 0.42 ||
      hasMultipleCardHeadings(ocr) || hasCompactLabels(ocr, labels)) return [];
  const fields: OcrFormatField[] = [];
  if (!patch.code || !patch.brand?.trim()) fields.push("code");
  if (!patch.availableSizes?.length && draft.sizeText === undefined) fields.push("sizes");
  if (patch.priceCents == null && draft.priceText === undefined) {
    const prices = readOfferPrices(ocr)?.map(({ cents }) => cents) ?? cardPrices(ocr.tokens.map(({ text }) => text).join(" "));
    if (new Set(prices).size <= 1) fields.push("price");
  }
  if (!fields.length) return [];

  const x = heading.x / ocr.width, y = heading.y / ocr.height, h = heading.height / ocr.height;
  const matches = formats.flatMap((profile) => {
    const dx = x - profile.heading.x, dy = y - profile.heading.y, scale = h / profile.heading.height;
    return Math.abs(ocr.width / ocr.height - profile.aspect) < 0.12 && Math.abs(dx) <= 0.12 &&
      Math.abs(dy) <= 0.15 && scale >= 0.5 && scale <= 1.9
      ? [{ profile, dx, dy, scale, distance: Math.abs(dx) + Math.abs(dy) + Math.abs(Math.log(scale)) * 0.08 }]
      : [];
  }).sort((a, b) => a.distance - b.distance);

  // Use only the nearest learned format per field. Coordinate scaling is relative to TALLA.
  const clip = (n: number) => Number(Math.min(1, Math.max(0, n)).toFixed(3));
  return fields.flatMap((field) => {
    const match = matches.find(({ profile }) => profile.zones[field]);
    if (!match) return [];
    const { profile } = match;
    const [left, top, right, bottom] = profile.zones[field]!;
    const scale = Math.min(1.5, Math.max(0.75, match.scale));
    let bounds: OcrFormatBounds = [
      clip(left + match.dx - (field === "code" ? 0.02 : 0)),
      clip(y + (top - profile.heading.y) * scale - (field === "code" ? 0.02 : 0)),
      clip(right + match.dx + (field === "price" ? 0.015 : 0.075)),
      clip(field === "code" ? Math.min(y - h * 0.15, y + (bottom - profile.heading.y) * scale + 0.025)
        : y + (bottom - profile.heading.y) * scale),
    ];
    if (field === "sizes") {
      const priceX = Math.min(ocr.width, ...ocr.tokens.filter((t) => /USD|\$/i.test(t.text) &&
        t.x > heading.x + heading.width && Math.abs(t.y - heading.y) <= heading.height * 3).map((t) => t.x));
      const sizeTokens = ocr.tokens.filter((t) => t.y >= heading.y - heading.height * 0.65 &&
        t.y <= heading.y + heading.height * 3.6 && t.x >= heading.x - heading.height &&
        t.x + t.width <= priceX && t.x < heading.x + ocr.width * 0.6 &&
        /^(?:[\d.,;\s–—-]+|AL|CM)$/i.test(t.text.trim()));
      const visible = zone([heading, ...sizeTokens], ocr);
      bounds = [
        Math.min(bounds[0], visible[0]),
        Math.min(bounds[1], visible[1]),
        clip(Math.min(priceX / ocr.width, Math.max(bounds[2], visible[2]))),
        clip(Math.max(bounds[3], visible[3], y + h * 3.3)),
      ];
    }
    return bounds[2] - bounds[0] > 0.025 && bounds[3] - bounds[1] > 0.01 ? [{ field, bounds }] : [];
  });
}

export function readOcrFormatZone(
  field: OcrFormatField, ocr: OcrResult, patch: ProductPatch, labels: readonly CardLabel[],
): Partial<ProductPatch> | undefined {
  if (field === "sizes") {
    const result = readCardMeasurements(ocr, patch.sizeUnit === "cm");
    if (!result || (!result.sizeUnit && result.availableSizes.some((size) => size < 15 || size > 60))) return;
    return result;
  }
  if (field === "price") {
    const text = ocr.tokens.map(({ text }) => text).join(" ");
    const offers = readOfferPrices(ocr);
    if (!offers && /\bANTES\b/i.test(text)) return;
    const prices = new Set(offers?.map(({ cents }) => cents) ?? cardPrices(text));
    if (prices.size === 1) return { priceCents: prices.values().next().value };
    return;
  }
  const codes = rows(ocr.tokens).flatMap((row) => {
    const reading = readCodeLine(rowText(row), labels);
    return reading ? [reading] : [];
  });
  if (codes.length !== 1) return;
  const [reading] = codes;
  if (patch.code && patch.code !== reading.code || patch.brand && reading.brand && labelKey(patch.brand) !== labelKey(reading.brand)) return;
  return patch.brand ? { code: reading.code } : reading;
}

export function agreesWithVisibleSizes(original: OcrResult, patch: Partial<ProductPatch>): boolean {
  if (!patch.availableSizes) return false;
  const visible = original.tokens.flatMap(({ text }) => {
    const numericText = text.trim().replace(/^TALLAS?\s*:?\s*/i, "").replace(/\s*CM$/i, "");
    if (!/^(?:[\d.,;\s–—-]|AL)+$/i.test(numericText)) return [];
    return [...numericText.matchAll(/\d+(?:[.,]5(?!\d))?/g)]
      .map(([value]) => Number(value.replace(",", ".")))
      .filter((value) => value >= (patch.sizeUnit === "cm" ? 1 : 15) && value <= (patch.sizeUnit === "cm" ? 40 : 60));
  });
  return visible.every((value) => patch.availableSizes!.includes(value));
}

export function cropOcrTokens(ocr: OcrResult, bounds: OcrFormatBounds): OcrResult {
  const [left, top, right, bottom] = bounds;
  const x = left * ocr.width, y = top * ocr.height;
  return {
    ...ocr,
    width: Math.round((right - left) * ocr.width),
    height: Math.round((bottom - top) * ocr.height),
    tokens: ocr.tokens.filter((t) => t.x + t.width / 2 >= x && t.x + t.width / 2 <= right * ocr.width &&
      t.y + t.height / 2 >= y && t.y + t.height / 2 <= bottom * ocr.height)
      .map((t) => ({ ...t, x: t.x - x, y: t.y - y })),
  };
}
