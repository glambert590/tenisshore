import { sheetPhotoRegions } from "./compactCards.ts";
import { cardSizeHeadings, readCardLabel, type CardLabel } from "./cardLabels.ts";
import { cardPrices, normalizeCode, parseCard, productKey } from "./catalog.ts";
import { readCardMeasurements } from "./cardSizes.ts";
import type { ImageSample } from "./cardCrop.ts";
import type { CompleteCard, OcrResult, ProductPatch } from "./types.ts";

export type PhotoBounds = { left: number; top: number; right: number; bottom: number };

export function readProductColumns(ocr: OcrResult, labels: readonly CardLabel[]) {
  if (ocr.width <= 0 || ocr.height <= 0) return;
  const headings = cardSizeHeadings(ocr).sort((a, b) => a.x - b.x);
  if (headings.length < 2 || headings.length > 4) return;
  const first = headings[0];
  const unit = Math.max(...headings.map((token) => token.height), 2);
  if (headings.some((heading, i) =>
    Math.abs(heading.y - first.y) > unit ||
    (i > 0 && heading.x - headings[i - 1].x < ocr.width * 0.16))) return;
  const text = ocr.tokens.map((token) => token.text).join(" ");
  const prices = cardPrices(text);
  const priceMarks = ocr.tokens.filter((token) => /\d.*USD\b|\bUSD\b|\$/i.test(token.text));
  const sharedPrice = !/\bANTES\b/i.test(text) && prices.length === 1 && priceMarks.length &&
    priceMarks.every((token) => token.y > Math.max(...headings.map((h) => h.y)) + unit * 1.5) ? prices[0] : undefined;
  const cutoffs = [0, ...headings.slice(1).map((heading, i) =>
    heading.x - Math.min(unit * 1.5, (heading.x - headings[i].x) * 0.18)), ocr.width];
  const footerCm = /TALLAS?\s+EN\s+CM\b/i.test(text);
  const headerRows: number[] = [];
  const cards = headings.map((heading, i) => {
    const tokens = ocr.tokens.filter((token) =>
      token.x >= cutoffs[i] && token.x + token.width <= cutoffs[i + 1] &&
      token.y >= heading.y - unit * 4 && token.y <= heading.y + unit * 4 &&
      !priceMarks.includes(token));
    const column = { ...ocr, tokens };
    const label = readCardLabel(column, labels);
    const legacy = parseCard(tokens.filter((token) => token.y < heading.y - unit * 0.65)
      .map((token) => token.text).join(" ")).code;
    headerRows.push(label?.y ?? Math.min(heading.y - unit * 1.5,
      ...tokens.filter((token) => /^c[oó]digo\b/i.test(token.text)).map((token) => token.y)));
    const measurements = readCardMeasurements(column, footerCm);
    const patch: ProductPatch = {
      code: label ? normalizeCode(label.code) : legacy ?? "",
      ...(label?.brand ? { brand: label.brand } : {}),
      ...(sharedPrice !== undefined ? { priceCents: sharedPrice } : {}),
      ...(footerCm ? { sizeUnit: "cm" as const } : {}),
      ...measurements,
    };
    return { patch, ocr: column };
  });
  return {
    cards, anchors: cutoffs.slice(1, -1).map((x) => x / ocr.width),
    photoLimit: (Math.min(...headerRows) - unit * 0.6) / ocr.height,
  };
}

export function completeSplitCard(patch: ProductPatch): CompleteCard | undefined {
  const { code, brand, priceCents, availableSizes, sizeUnit, variant } = patch;
  if (!code || !brand?.trim() || priceCents == null || !availableSizes?.length) return;
  return { code, brand, priceCents, availableSizes, ...(variant ? { variant } : {}), ...(sizeUnit ? { sizeUnit } : {}) };
}

export function readSharedPriceCards(ocr: OcrResult, labels: readonly CardLabel[]) {
  const plan = readProductColumns(ocr, labels);
  if (!plan) return;
  const cards = plan.cards.map(({ patch }) => completeSplitCard(patch));
  if (!cards.every((card) => card !== undefined)) return;
  if (cards.some((card) => card.sizeUnit) && cards.some((card) => !card.sizeUnit)) return;
  if (new Set(cards.map((card) => productKey(card.code, card.brand, card.variant))).size !== cards.length) return;
  return { ...plan, cards };
}

export function findSplitPhotoBounds(
  { width, height, pixels }: ImageSample,
  { anchors, photoLimit }: Pick<NonNullable<ReturnType<typeof readSharedPriceCards>>, "anchors" | "photoLimit">,
): PhotoBounds[] | undefined {
  if (width < 32 || height < 64 || pixels.length !== width * height || photoLimit <= 0.3 || photoLimit >= 0.85) return;
  const end = Math.floor(height * photoLimit);
  const channels = (pixel: number) => [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
  const background = [0, 1, 2].map((i) => {
    const values = pixels.slice((end - 3) * width, end * width).map((pixel) => channels(pixel)[i]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
  const foreground = pixels.slice(0, width * end).map((pixel) =>
    channels(pixel).some((value, i) => Math.abs(value - background[i]) > 22));
  if (foreground.slice(-3 * width).filter(Boolean).length > width * 0.18) return;
  const cuts = [0];
  for (const anchor of anchors) {
    const middle = Math.round(anchor * width);
    const radius = Math.max(2, Math.round(width * 0.10));
    const candidates = Array.from({ length: radius * 2 + 1 }, (_, i) => middle - radius + i)
      .filter((x) => x > cuts[cuts.length - 1] + width * 0.12 && x < width - 3)
      .sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    const x = candidates.find((column) =>
      Array.from({ length: end }, (_, y) => y * width + column)
        .every((i) => !foreground[i - 1] && !foreground[i]));
    if (x === undefined) return;
    cuts.push(x);
  }
  cuts.push(width);
  const bounds: PhotoBounds[] = [];
  for (let i = 1; i < cuts.length; i++) {
    const left = cuts[i - 1];
    const right = cuts[i];
    let top = end, bottom = 0, minX = right, maxX = left, count = 0;
    for (let y = 0; y < end; y++) {
      for (let x = left; x < right; x++) {
        if (!foreground[y * width + x]) continue;
        top = Math.min(top, y);
        bottom = y + 1;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x + 1);
        count++;
      }
    }
    if (count < (right - left) * end * 0.07 || bottom - top < height * 0.13 || bottom > end - 2) return;
    bounds.push({
      left: Math.max(left, minX - 2) / width, right: Math.min(right, maxX + 2) / width,
      top: Math.max(0, top - 2) / height, bottom: Math.min(end, bottom + 2) / height,
    });
  }
  return bounds;
}


export function findColumnPhotoBounds(sample: ImageSample, plan: NonNullable<ReturnType<typeof readProductColumns>>) {
  const direct = findSplitPhotoBounds(sample, plan);
  if (direct) return direct;
  const { width, height } = sample;
  const boxes = sheetPhotoRegions(sample, plan.photoLimit, 0, 21).sort((a, b) => a.left - b.left);
  if (boxes.length !== plan.cards.length || boxes.some((box, i) =>
    (i > 0 && box.left < boxes[i - 1].right) || box.bottom >= Math.floor(height * plan.photoLimit) ||
    box.right - box.left < width * 0.15)) return;
  return boxes.map((box) => ({
    left: Math.max(0, box.left - 1) / width, right: Math.min(width, box.right + 1) / width,
    top: Math.max(0, box.top - 1) / height, bottom: (box.bottom + 1) / height,
  }));
}
