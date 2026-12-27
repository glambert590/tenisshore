import { cardSizeHeadings, readCardLabel, type CardLabel } from "./cardLabels.ts";
import { readCardMeasurements } from "./cardSizes.ts";
import { normalizeCode, parseCard } from "./catalog.ts";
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
      const codeToken = printedCode.find((token) => /c[oó]digo\b/i.test(token.text));
      if (!code || (!reading && !codeToken)) return;
      const limit = Math.floor((reading?.y ?? codeToken!.y) * height / ocr.height);
      let run = 0, best = 0, top = 0, bottom = 0;
      for (let y = previousEnd; y < limit; y++) {
        let count = 0;
        for (let x = x0; x < x1; x++) if (foreground[y * width + x]) count++;
        run = count >= (x1 - x0) * 0.4 ? run + 1 : 0;
        if (run > best) { best = run; top = y + 1 - run; bottom = y + 1; }
      }
      if (best < height * 0.09 || limit - bottom > height * 0.065) return;
      let left = x1, right = x0;
      for (let x = x0; x < x1; x++) {
        let count = 0;
        for (let y = top; y < bottom; y++) if (foreground[y * width + x]) count++;
        if (count >= best * 0.3) { left = Math.min(left, x); right = x + 1; }
      }
      if (right - left < (x1 - x0) * 0.48) return;
      const patch: ProductPatch = { code: normalizeCode(code), ...(reading?.brand ? { brand: reading.brand } : {}), ...readCardMeasurements(cell) };
      regions.push({ patch, ocr: cell, bounds: {
        left: Math.max(x0, left - 1) / width, right: Math.min(x1, right + 1) / width,
        top: Math.max(previousEnd, top - 1) / height, bottom: bottom / height,
      } });
      previousEnd = Math.min(height, Math.ceil((heading.y + unit * 2) * height / ocr.height));
    }
  }
  return regions.sort((a, b) => {
    const dy = a.bounds.top - b.bounds.top;
    return Math.abs(dy) < 0.04 ? a.bounds.left - b.bounds.left : dy;
  });
}
