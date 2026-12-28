import { cardSizeHeadings, defaultCardLabels, readBrandedCode, type CardLabel } from "./cardLabels.ts";
import { readOfferPrices } from "./cardOffers.ts";
import { cardPrices, normalizeCode, parseCard } from "./catalog.ts";
import type { ImageSample } from "./cardCrop.ts";
import type { PhotoBounds } from "./splitCards.ts";
import type { OcrResult, ProductPatch } from "./types.ts";

const tagPattern = /^(\d{2})\s*[-–—]\s*(\d{2}(?:[.,]5)?)$/;

function compactHeading(ocr: OcrResult, labels: readonly CardLabel[]) {
  const header = ocr.tokens.filter((token) => token.y < ocr.height * 0.14)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const text = header.map((token) => token.text).join(" ");
  const explicit = header.filter((token) => /^codigo\b/i.test(token.text.trim().normalize("NFD").replace(/\p{M}/gu, "")));
  if (explicit.length) {
    const { code } = parseCard(text);
    if (code && explicit.length === 1) {
      const { y, height } = explicit[0];
      return { code, brand: undefined, bottom: (y + height * 1.25) / ocr.height };
    }
    return;
  }

  const rows: typeof header[] = [];
  for (const token of header) {
    const row = rows.find(([first]) => Math.abs(first.y - token.y) <= first.height * 0.55);
    if (row) row.push(token);
    else rows.push([token]);
  }
  const candidates = rows.flatMap((row) => {
    const groups: typeof header[] = [];
    for (const token of row.sort((a, b) => a.x - b.x)) {
      const group = groups.at(-1);
      const previous = group?.at(-1);
      if (group && previous && token.x - previous.x - previous.width <= Math.max(token.height, previous.height) * 1.5) {
        group.push(token);
      } else groups.push([token]);
    }
    return groups.flatMap((group) => {
      const match = readBrandedCode(group.map((token) => token.text.trim()).join(" "), labels);
      if (!match) return [];
      const bottom = Math.max(...group.map((token) => token.y + token.height * 1.25)) / ocr.height;
      return [{ ...match, code: normalizeCode(match.code), bottom }];
    });
  });
  if (candidates.length === 1) return candidates[0];
}

export function readCompactSheet(ocr: OcrResult, sample: ImageSample, labels = defaultCardLabels) {
  const { width, height, pixels } = sample;
  if (width < 32 || height < 64 || pixels.length !== width * height) return;
  const heading = compactHeading(ocr, labels);
  if (!heading) return;
  const { code, brand, bottom: belowHeader } = heading;
  const joined = ocr.tokens.flatMap((left) => {
    if (!/^\d{2}$/.test(left.text.trim()) || left.y < ocr.height * belowHeader) return [];
    const right = ocr.tokens.find((token) => /^\d{2}$/.test(token.text.trim()) &&
      Math.abs(left.y - token.y) <= left.height * 0.35 &&
      token.x > left.x + left.width && token.x - left.x - left.width <= left.height * 0.65);
    return right ? [{ ...left, text: `${left.text.trim()}-${right.text.trim()}`, width: right.x + right.width - left.x }] : [];
  });
  const tags = [...ocr.tokens, ...joined].flatMap((token) => {
    const match = token.text.trim().match(tagPattern);
    if (!match || token.y < ocr.height * belowHeader || token.y > ocr.height * 0.88) return [];
    return [{ variant: match[1], size: Number(match[2].replace(",", ".")),
      x: (token.x + token.width / 2) * width / ocr.width,
      y: (token.y + token.height / 2) * height / ocr.height }];
  });
  if (tags.length < 1 || tags.length > 12 ||
      tags.some(({ size }) => size < 15 || size > 55) ||
      new Set(tags.map(({ variant }) => variant)).size !== tags.length) return;

  const minPrice = Math.max(0.67, ...tags.map((tag) => tag.y / height + 0.02));
  const badges = findPriceBadges(sample, minPrice);
  const photoLimit = badges.length ? Math.min(0.9, ...badges.map((badge) => badge.top)) : 0.9;
  const regions = sheetPhotoRegions(sample, photoLimit, Math.max(0.05, belowHeader));
  const offer = readOfferPrices(ocr);
  const localOffers = offer?.filter(({ y }) => y < minPrice * ocr.height) ?? [];
  const adjusted = new Set<number>();
  // A promotion beside a photo can touch the frame and merge into its pixel region.
  for (const [index, box] of regions.entries()) {
    const tag = tags.find((tag) => tag.y >= box.top && tag.y < box.top + height * 0.1 &&
      tag.x >= box.left && tag.x <= box.right);
    if (!tag || !localOffers.some(({ x, y }) => x * width / ocr.width >= box.left &&
      x * width / ocr.width < box.right && y * height / ocr.height >= box.top && y * height / ocr.height < box.bottom)) continue;
    const peers = regions.filter((peer) => peer !== box && peer.top > box.bottom &&
      tag.x >= peer.left && tag.x <= peer.right && peer.right - peer.left < (box.right - box.left) * 0.72);
    if (peers.length !== 1) continue;
    const [peer] = peers;
    const masked = pixels.map((pixel, i) =>
      i % width >= peer.left && i % width < peer.right && Math.floor(i / width) < box.bottom ? pixel : pixels[1]);
    const replacement = sheetPhotoRegions({ ...sample, pixels: masked }, box.bottom / height, tag.y / height + 0.014);
    if (replacement.length === 1) {
      regions[index] = replacement[0];
      adjusted.add(index);
    }
  }

  const price = sharedFooterPrice(ocr, minPrice);
  const localPriceGroups = new Map<number, number[]>();
  for (const { x, y, cents } of localOffers) {
    const px = x * width / ocr.width, py = y * height / ocr.height;
    const aligned = regions.flatMap((box, index) => {
      const distance = Math.max(box.left - px, px - box.right, 0);
      return py >= box.top && py <= box.bottom && distance <= width * 0.27 ? [index] : [];
    });
    if (aligned.length === 1) localPriceGroups.set(aligned[0], [...(localPriceGroups.get(aligned[0]) ?? []), cents]);
  }
  const footer = offer?.filter(({ y }) => y >= minPrice * ocr.height);
  const offerFooterPrice = footer?.length === 1 && localPriceGroups.size === localOffers.length ? footer[0].cents : undefined;
  if (regions.length < tags.length || regions.length > 12) return;
  const assignments = new Map<number, typeof tags>();
  for (const tag of tags) {
    const candidates = regions.flatMap((box, index) => {
      const gap = Math.max(box.top - tag.y, tag.y - box.bottom);
      return tag.x >= box.left - width * 0.035 && tag.x <= box.right + width * 0.035 &&
        gap >= -height * 0.012 && gap <= height * 0.085 ? [index] : [];
    });
    if (candidates.length !== 1) continue;
    const index = candidates[0];
    assignments.set(index, [...(assignments.get(index) ?? []), tag]);
  }
  if (![...assignments.values()].some((group) => group.length === 1)) return;
  return regions.map((box, index): { patch: ProductPatch; bounds: PhotoBounds; labelBands: PhotoBounds[] } => {
    const group = assignments.get(index);
    const tag = group?.length === 1 ? group[0] : undefined;
    const { left, right, top, bottom } = box;
    // Low-contrast edges can disappear from the mask, especially beside a gray shoe.
    const neighbors = regions.filter((other) => other !== box && other.top < bottom && other.bottom > top);
    const leftLimit = Math.max(0, ...neighbors.filter((other) => other.right <= left)
      .map((other) => (other.right + left) / 2));
    const rightLimit = Math.min(width, ...neighbors.filter((other) => other.left >= right)
      .map((other) => (right + other.left) / 2));
    const padding = adjusted.has(index) ? 0 : width * 0.035;
    const bounds = {
      left: Math.max(leftLimit, left - padding) / width,
      right: Math.min(rightLimit, right + padding) / width,
      top: top / height,
      bottom: bottom / height,
    };
    const labelBands = tag ? [] : compactLabelBands(bounds, regions.map((region) => ({
      left: region.left / width, right: region.right / width, top: region.top / height, bottom: region.bottom / height,
    })), belowHeader, photoLimit);
    const local = localPriceGroups.get(index);
    const priceCents = local?.length === 1 ? local[0] : offerFooterPrice ?? price;
    const patch: ProductPatch = {
      code,
      ...(brand ? { brand } : {}),
      ...(tag ? { variant: tag.variant, availableSizes: [tag.size] } : {}),
      ...(priceCents !== undefined ? { priceCents } : {}),
    };
    return { patch, bounds, labelBands };
  });
}

function compactLabelBands(box: PhotoBounds, all: PhotoBounds[], header: number, footer: number): PhotoBounds[] {
  const left = Math.max(0, box.left - 0.025), right = Math.min(1, box.right + 0.025);
  const adjacent = all.filter((b) => left < b.right && right > b.left);
  const top = Math.max(header, box.top - 0.085, ...adjacent.filter((b) => b.bottom <= box.top).map((b) => b.bottom));
  const bottom = Math.min(footer, box.bottom + 0.085, ...adjacent.filter((b) => b.top >= box.bottom).map((b) => b.top));
  return [
    { left, right, top, bottom: box.top + 0.007 },
    { left, right, top: box.bottom - 0.007, bottom },
  ].filter((band) => band.bottom - band.top >= 0.025);
}

export function readCompactLabel(ocr: OcrResult) {
  const rows: typeof ocr.tokens[] = [];
  for (const token of [...ocr.tokens].sort((a, b) => a.y - b.y)) {
    const row = rows.find(([first]) => Math.abs(first.y - token.y) <= Math.max(first.height, token.height) * 0.65);
    if (row) row.push(token);
    else rows.push([token]);
  }
  const labels = new Map<string, { variant: string; availableSizes: number[] }>();
  for (const row of rows) {
    const text = row.sort((a, b) => a.x - b.x).map((token) => token.text.trim()).join(" ");
    const match = text.match(tagPattern) ?? text.match(/^(\d{2})\s+(\d{2}(?:[.,]5)?)$/);
    if (!match) continue;
    const size = Number(match[2].replace(",", "."));
    if (size < 15 || size > 55) continue;
    labels.set(`${match[1]}:${size}`, { variant: match[1], availableSizes: [size] });
  }
  return labels.size === 1 ? labels.values().next().value : undefined;
}

export function hasCompetingPrices(ocr: OcrResult): boolean {
  const text = ocr.tokens.map((token) => token.text).join(" ");
  return /\b(?:ANTES|OFF|DESCUENTO)\b/i.test(text) || cardPrices(text).length > 1;
}

export function sharedFooterPrice(ocr: OcrResult, minTop: number): number | undefined {
  if (hasCompetingPrices(ocr)) return;
  const text = ocr.tokens.map((token) => token.text).join(" ");
  // A stylized zero in the currency badge can come back as O or Ø.
  const normalized = text.replace(/(?<![\p{L}\d])([\dOØ@]+)(?=\s*USD\b)/giu,
    (amount) => /\d/.test(amount) ? amount.replace(/[OØ@]/gi, "0") : amount);
  const prices = cardPrices(normalized);
  const marks = ocr.tokens.filter((token) => /USD|\$/i.test(token.text));
  if (prices.length === 1 && marks.length && marks.every((token) => token.y >= minTop * ocr.height)) return prices[0];
}

export function sheetPhotoRegions(
  { width, height, pixels }: ImageSample, photoLimit = 0.87, topLimit = 0.11, contrast = 33,
) {
  const rgb = (pixel: number) => [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
  const background = [0, 1, 2].map((channel) => {
    const values = Array.from({ length: Math.floor(height * photoLimit) }, (_, y) => rgb(pixels[y * width + 1])[channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)];
  });
  const foreground = pixels.map((pixel, i) => {
    const y = i / width;
    return y >= height * topLimit && y < height * photoLimit &&
      rgb(pixel).some((value, channel) => Math.abs(value - background[channel]) > contrast);
  });
  const neighbors = (i: number) => [i, i % width > 0 ? i - 1 : -1,
    i % width < width - 1 ? i + 1 : -1, i - width, i + width];
  const grow = (mask: boolean[]) => mask.map((_, i) => neighbors(i).some((next) => mask[next]));
  const shrink = (mask: boolean[]) => mask.map((_, i) => neighbors(i).every((next) => mask[next]));
  const clean = width > 100 ? grow(grow(shrink(shrink(foreground)))) : foreground;
  const mask = width > 100 ? shrink(shrink(grow(grow(clean)))) : shrink(grow(clean));
  const regions: { left: number; top: number; right: number; bottom: number }[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const queue = [i];
    mask[i] = false;
    let left = width, right = 0, top = height, bottom = 0;
    for (let j = 0; j < queue.length; j++) {
      const pixel = queue[j], x = pixel % width, y = Math.floor(pixel / width);
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
      for (const next of [x > 0 ? pixel - 1 : -1, x + 1 < width ? pixel + 1 : -1, pixel - width, pixel + width]) {
        if (!mask[next]) continue;
        mask[next] = false; queue.push(next);
      }
    }
    if (right - left >= width * 0.17 && bottom - top >= height * 0.085 &&
        queue.length >= (right - left) * (bottom - top) * 0.28) regions.push({ left, right, top, bottom });
  }
  return regions;
}

export function hasCompactLabels(ocr: OcrResult, labels = defaultCardLabels): boolean {
  if (cardSizeHeadings(ocr).length) return false;
  const heading = compactHeading(ocr, labels);
  return !!heading && ocr.tokens.some((token) =>
    token.y >= heading.bottom * ocr.height && tagPattern.test(token.text.trim()));
}

export function findPriceBadges({ width, height, pixels }: ImageSample, minTop: number): PhotoBounds[] {
  const warm = (rgb: number) => {
    const r = (rgb >>> 16) & 255, g = (rgb >>> 8) & 255, b = rgb & 255;
    return r - g >= 24 && g - b >= 13 && r >= 95 && r <= 220;
  };
  const start = Math.floor(height * minTop);
  const allRows: { y: number; left: number; right: number }[][] = [];
  const gap = Math.max(1, Math.floor(width * 0.027));
  for (let y = start; y < height; y++) {
    let left = -1, right = -1, count = 0;
    const append = () => {
      if (count < width * 0.13 || right - left > width * 0.58 || count < (right - left) * 0.59) return;
      const group = allRows.find((rows) => {
        const last = rows[rows.length - 1];
        return y - last.y === 1 && Math.min(last.right, right) - Math.max(last.left, left) >=
          Math.min(last.right - last.left, right - left) * 0.6;
      });
      const row = { y, left, right };
      if (group) group.push(row);
      else allRows.push([row]);
    };
    for (let x = 0; x < width; x++) {
      if (!warm(pixels[y * width + x])) continue;
      if (left < 0 || x - right > gap) {
        if (left >= 0) append();
        left = x; count = 0;
      }
      right = x + 1; count++;
    }
    if (left >= 0) append();
  }
  return allRows.filter((group) => group.length >= height * 0.027 && group.length <= height * 0.12).map((badge) => ({
    left: Math.max(0, Math.min(...badge.map((row) => row.left)) - 2) / width,
    right: Math.min(width, Math.max(...badge.map((row) => row.right)) + 2) / width,
    top: Math.max(start, badge[0].y - 2) / height,
    bottom: Math.min(height, badge[badge.length - 1].y + 3) / height,
  }));
}
