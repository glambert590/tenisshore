import { cardSizeHeadings, readCardLabel, type CardLabel } from "./cardLabels.ts";
import { readCardMeasurements } from "./cardSizes.ts";
import { cardPrices, normalizeCode, parseCard } from "./catalog.ts";
import type { ImageSample } from "./cardCrop.ts";
import type { PhotoBounds } from "./splitCards.ts";
import type { OcrResult, ProductPatch } from "./types.ts";

export function readGridCards(ocr: OcrResult, sample: ImageSample, labels: readonly CardLabel[]) {
  const headings = cardSizeHeadings(ocr);
  if (headings.length < 3 || headings.length > 12 || !ocr.width || !ocr.height) return;
  const { width, height, pixels } = sample;
  if (width < 32 || height < 64 || pixels.length !== width * height) return;
  const tracks: typeof headings[] = [];
  for (const heading of [...headings].sort((a, b) => a.x - b.x)) {
    const track = tracks.find((group) => Math.abs(group[0].x - heading.x) <= ocr.width * 0.1);
    if (track) track.push(heading);
    else tracks.push([heading]);
  }
  if (tracks.length < 2 || tracks.length > 4 || !tracks.some((track) => track.length > 1)) return;
  const cutoffs = [0, ...tracks.slice(1).map((track, i) => track[0].x - (track[0].x - tracks[i][0].x) * 0.13), ocr.width];
  const rgb = (pixel: number) => [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
  const background = [0, 1, 2].map((channel) => {
    const values = pixels.map((pixel) => rgb(pixel)[channel]).sort((a, b) => a - b);
    return values[Math.floor(values.length * 0.78)];
  });
  const foreground = pixels.map((pixel) => rgb(pixel).some((value, i) => Math.abs(value - background[i]) > 33));
  function readRegions(loose: boolean) {
    const regions: { patch: ProductPatch; bounds: PhotoBounds; ocr: OcrResult }[] = [];
    for (const [index, track] of tracks.entries()) {
      const x0 = Math.floor(cutoffs[index] * width / ocr.width);
      const x1 = Math.floor(cutoffs[index + 1] * width / ocr.width);
      let previousEnd = 0;
      for (const heading of track.sort((a, b) => a.y - b.y)) {
        const unit = Math.max(heading.height, 2);
        const tokens = ocr.tokens.filter((token) => token.x >= cutoffs[index] && token.x + token.width <= cutoffs[index + 1] &&
          token.y >= heading.y - unit * 4 && token.y <= heading.y + unit * 3.6);
        const cell = { ...ocr, tokens };
        const reading = readCardLabel(cell, labels);
        const printedCode = tokens.filter((token) => token.y < heading.y - unit * 0.65)
          .sort((a, b) => a.x - b.x);
        const code = reading?.code ?? parseCard(printedCode.map((token) => token.text).join(" ")).code;
        const codeToken = printedCode.find((token) => /codigo\b/i.test(token.text.normalize("NFD").replace(/\p{M}/gu, "")));
        if (!code || (!reading && !codeToken)) return;
        const limit = Math.floor((reading?.y ?? codeToken!.y) * height / ocr.height);
        if (loose && !reading?.brand) return;
        let runTop = -1, lastActive = -1, best = 0, top = 0, bottom = 0;
        const maxGap = loose ? Math.ceil(height * 0.025) : 1;
        for (let y = previousEnd; y < limit; y++) {
          let count = 0;
          for (let x = x0; x < x1; x++) if (foreground[y * width + x]) count++;
          if (count < (x1 - x0) * (loose ? 0.08 : 0.4)) continue;
          if (y - lastActive > maxGap || runTop === -1) runTop = y;
          lastActive = y;
          const run = y + 1 - runTop;
          if (run > best) { best = run; top = runTop; bottom = y + 1; }
        }
        if (best < height * 0.09 || limit - bottom > height * (loose ? 0.11 : 0.065)) return;
        let left = x1, right = x0;
        for (let x = x0; x < x1; x++) {
          let count = 0;
          for (let y = top; y < bottom; y++) if (foreground[y * width + x]) count++;
          if (count >= best * (loose ? 0.06 : 0.3)) { left = Math.min(left, x); right = x + 1; }
        }
        if (right - left < (x1 - x0) * 0.48) return;
        const prices = new Set(cardPrices(tokens.map((token) => token.text).join(" ")));
        const priceCents = prices.size === 1 ? prices.values().next().value : undefined;
        const patch: ProductPatch = { ...(priceCents !== undefined ? { priceCents } : {}), code: normalizeCode(code), ...(reading?.brand ? { brand: reading.brand } : {}), ...readCardMeasurements(cell) };
        // Several separate views can belong to a single specifications box.
        const padX = loose ? Math.ceil(width * 0.025) : 1;
        const padY = loose ? Math.ceil(height * 0.025) : 1;
        regions.push({ patch, ocr: cell, bounds: {
          left: Math.max(x0, left - padX) / width, right: Math.min(x1, right + padX) / width,
          top: Math.max(previousEnd, top - padY) / height,
          bottom: (loose ? Math.min(limit, bottom + padY) : bottom) / height,
        } });
        const detailsEnd = Math.max(heading.y + unit * 2, ...tokens.map((token) => token.y + token.height));
        previousEnd = Math.min(height, Math.ceil(detailsEnd * height / ocr.height));
      }
    }
    if (loose && new Set(regions.map(({ patch }) => `${patch.brand}:${patch.code}`)).size !== regions.length) return;
    return regions.sort((a, b) => {
      const dy = a.bounds.top - b.bounds.top;
      return Math.abs(dy) < 0.04 ? a.bounds.left - b.bounds.left : dy;
    });
  }
  return readRegions(false) ?? readRegions(true);
}
