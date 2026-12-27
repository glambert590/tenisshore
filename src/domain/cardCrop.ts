import { cardSizeHeadings, defaultCardLabels, hasMultipleCardHeadings, readCardLabel } from "./cardLabels.ts";
import type { OcrResult } from "./types.ts";

export interface ImageSample {
  width: number;
  height: number;
  pixels: number[];
}

export function cardFooterLimit(ocr: OcrResult): number | undefined {
  const [heading] = cardSizeHeadings(ocr);
  if (!heading || ocr.height <= 0 || hasMultipleCardHeadings(ocr)) return;
  const unit = Math.max(heading.height, 2);
  const label = readCardLabel(ocr, defaultCardLabels);
  const nearbyDetails = ocr.tokens.filter((token) =>
    token.y >= heading.y - unit * 4 && token.y < heading.y &&
    (/^c[oó]digo\b/i.test(token.text.trim()) && Math.abs(token.x - heading.x) <= unit ||
      /^(?:\$\s*\d|\d+(?:[.,]\d+)?\s*USD\b|USD$)/i.test(token.text.trim()) && token.x > heading.x + heading.width),
  );
  const safeBottom = Math.min(heading.y - unit * 1.5, (label?.y ?? Infinity) - unit * 0.5,
    ...nearbyDetails.map((token) => token.y - unit * 0.5));
  const limit = safeBottom / ocr.height;
  if (limit >= 0.55 && limit <= 0.96) return limit;
}

export function findCardPhotoBottom(sample: ImageSample, footerLimit: number): number | undefined {
  const { width, height, pixels } = sample;
  if (!Number.isFinite(footerLimit) || footerLimit < 0.55 || footerLimit > 0.96) return;
  if (width < 16 || height < 40 || pixels.length !== width * height) return;
  const left = Math.floor(width * 0.075);
  const right = width - left;
  const scores = Array.from({ length: height }, (_, y) => {
    let light = 0;
    for (let x = left; x < right; x++) {
      const rgb = pixels[y * width + x];
      const r = (rgb >>> 16) & 255;
      const g = (rgb >>> 8) & 255;
      const b = rgb & 255;
      if (Math.min(r, g, b) >= 197 && Math.max(r, g, b) - Math.min(r, g, b) <= 36) light++;
    }
    return light / (right - left);
  });
  const end = Math.min(Math.floor(footerLimit * height), height - 6);
  const start = Math.max(Math.ceil(height * 0.43), end - Math.floor(height * 0.32));
  let contrastEdge: number | undefined;
  for (let y = end; y >= start; y--) {
    const after = scores.slice(y, y + 6);
    const before = scores.slice(y - 5, y - 1);
    // Require a sustained light panel and a clear horizontal transition from the photo.
    if (after.every((score) => score >= 0.88) && before.every((score) => score <= 0.58)) {
      while (y > start && scores[y - 1] >= 0.72) y--;
      contrastEdge = y / height;
      break;
    }
  }
  return findSubtlePanelEdge(sample, start, end, left, right, contrastEdge);
}

function findSubtlePanelEdge(
  { width, height, pixels }: ImageSample,
  start: number,
  end: number,
  left: number,
  right: number,
  contrastEdge?: number,
): number | undefined {
  // Compare the same columns across each row, in small sections so local
  // details like a shoelace or label cannot define an edge by themselves.
  const tracks = 8;
  const cells = Array.from({ length: height }, (_, y) =>
    Array.from({ length: tracks }, (_, track) => {
      const from = left + Math.floor((right - left) * track / tracks);
      const to = left + Math.floor((right - left) * (track + 1) / tracks);
      const rgb = [0, 0, 0];
      let texture = 0;
      let previous = pixels[y * width + from];
      for (let x = from; x < to; x++) {
        const color = pixels[y * width + x];
        for (const [channel, shift] of [16, 8, 0].entries()) {
          const current = (color >>> shift) & 255;
          rgb[channel] += current;
          texture += Math.abs(current - ((previous >>> shift) & 255));
        }
        previous = color;
      }
      return { rgb: rgb.map((value) => value / (to - from)), texture: texture / (3 * Math.max(1, to - from - 1)) };
    }),
  );
  const reference = cells[end - 1];
  const distance = (a: number[], b: number[]) =>
    Math.sqrt(a.reduce((sum, value, i) => sum + (value - b[i]) ** 2, 0) / 3);
  const seam = scanSeam();
  if (seam !== undefined || contrastEdge !== undefined) return seam ?? contrastEdge;
  let bandStart = end;
  for (let y = end - 1; y >= start; y--) {
    const matches = cells[y].filter((cell, i) => cell.texture <= Math.max(9, reference[i].texture + 3)
      && distance(cell.rgb, reference[i].rgb) <= 10).length;
    if (matches < 7) break;
    bandStart = y;
  }
  // The panel should remain consistent up to the OCR bounds.
  if (end - bandStart < Math.max(7, Math.ceil(height * 0.045)) || bandStart <= start + 3) return;
  const before = cells.slice(bandStart - 4, bandStart);
  const after = cells[bandStart];
  const sectionsWithEdge = after.filter((cell, i) =>
    before.filter((row) => distance(row[i].rgb, cell.rgb) >= 11 || row[i].texture - cell.texture >= 8).length >= 3,
  ).length;
  const panelColors = after.map(({ rgb }) => rgb);
  const uniformPanel = panelColors.every((rgb) =>
    Math.min(...rgb) >= 185 && distance(rgb, panelColors[0]) <= 20,
  );
  if (sectionsWithEdge >= 6 && uniformPanel) return bandStart / height;

  function scanSeam(): number | undefined {
    const matchesPanel = (cell: typeof reference[number], track: number) =>
      Math.min(...cell.rgb) >= 185 && distance(cell.rgb, reference[track].rgb) <= 12;
    const candidates: { y: number; score: number }[] = [];
    for (let y = start + 2; y <= end - 7; y++) {
      const panelRows = cells.slice(y + 2, end);
      if (panelRows.filter((row) => row.filter(matchesPanel).length >= 6).length < panelRows.length * 0.8) continue;
      const changes = cells[y].map((cell, track) => {
        const before = cells[y - 2][track];
        const after = cells[y + 2][track];
        if (!matchesPanel(after, track) ||
            distance(after.rgb, cells[y + 4][track].rgb) > 5 ||
            distance(before.rgb, cells[y - 3][track].rgb) > 6) return 0;
        const tone = distance(before.rgb, after.rgb);
        const texture = Math.abs(before.texture - after.texture);
        return tone >= 5.5 || texture >= 3 ? Math.max(tone, texture * 2) : 0;
      });
      if (changes.filter(Boolean).length >= 7) {
        const adjacent = cells[y - 1].map((cell, track) => {
          const next = cells[y][track];
          return Math.max(distance(cell.rgb, next.rgb), Math.abs(cell.texture - next.texture) * 2);
        });
        if (adjacent.filter((change) => change >= 3.5).length < 7) continue;
        candidates.push({ y, score: adjacent.reduce((sum, change) => sum + Math.min(change, 24), 0) });
      }
    }
    const best = candidates.sort((a, b) => b.score - a.score)[0];
    if (!best || best.score < 24 || candidates.some((candidate) =>
      Math.abs(candidate.y - best.y) > 4 && candidate.score >= best.score * 0.8)) return;
    return best.y / height;
  }
}

// The printed specifications box provides an independent anchor when light
// product photography looks similar to the pale paper underneath it.
export function findFramedCardBottom(ocr: OcrResult, sample: ImageSample): number | undefined {
  const limit = cardFooterLimit(ocr);
  if (limit === undefined || sample.width < 120 || sample.height < 180) return;
  const { width, height, pixels } = sample;
  const [heading] = cardSizeHeadings(ocr);
  const header = readCardLabel(ocr, defaultCardLabels);
  const code = ocr.tokens.find((token) => /^c[oó]digo\b/i.test(token.text.trim()) &&
    token.y < heading.y && heading.y - token.y < heading.height * 4 &&
    Math.abs(token.x - heading.x) <= heading.height);
  const headerY = header?.y ?? code?.y;
  if (headerY === undefined) return;
  const labelY = Math.round(headerY * height / ocr.height);
  const sizeY = Math.round(heading.y * height / ocr.height);
  const startX = Math.max(0, Math.floor((heading.x - heading.height * 1.45) * width / ocr.width));
  const endX = Math.min(width, Math.floor(heading.x * width / ocr.width + width * 0.34));
  const rgb = (pixel: number) => [(pixel >>> 16) & 255, (pixel >>> 8) & 255, pixel & 255];
  const light = (x: number, y: number) => (pixels[y * width + x] >>> 8) & 255;
  const frameRows: number[] = [];
  for (let y = Math.max(3, labelY - Math.ceil(height * 0.055)); y < Math.min(height - 3, sizeY); y++) {
    let strokes = 0;
    for (let x = startX; x < endX; x++) {
      const center = light(x, y);
      if (Math.min(light(x, y - 2), light(x, y + 2)) - center >= 16) strokes++;
    }
    if (strokes >= (endX - startX) * 0.72) frameRows.push(y);
  }
  const frame = frameRows.find((y) => y < labelY && frameRows.some((line) => line > labelY && line - y >= height * 0.015));
  if (frame === undefined || frame < height * 0.54) return;

  const margin = Math.round(width * 0.07);
  const tracks = 8;
  const mean = (top: number, bottom: number, track: number) => {
    const left = margin + Math.floor((width - 2 * margin) * track / tracks);
    const right = margin + Math.floor((width - 2 * margin) * (track + 1) / tracks);
    const sums = [0, 0, 0];
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const channels = rgb(pixels[y * width + x]);
        for (let i = 0; i < 3; i++) sums[i] += channels[i];
      }
    }
    return sums.map((value) => value / ((right - left) * (bottom - top)));
  };
  const distance = (a: number[], b: number[]) => Math.hypot(...a.map((value, i) => value - b[i])) / Math.sqrt(3);
  const reference = Array.from({ length: tracks }, (_, i) => mean(frame - 9, frame - 3, i));
  const candidates: { y: number; strength: number }[] = [];
  for (let y = Math.max(Math.ceil(height * 0.42), frame - Math.round(height * 0.24));
    y <= frame - Math.ceil(height * 0.035); y++) {
    const jumps = [];
    for (let i = 0; i < tracks; i++) {
      const before = mean(y - 3, y - 1, i);
      const after = mean(y + 1, y + 3, i);
      if (Math.min(...after) < 190 || distance(after, reference[i]) > 3.7 ||
          distance(before, mean(y - 6, y - 4, i)) > 3.5) continue;
      const jump = distance(before, after);
      if (jump < 2.8 || distance(mean(y - 2, y, i), mean(y, y + 2, i)) < 2.2) continue;
      jumps.push(jump);
    }
    if (jumps.length >= 7) candidates.push({ y, strength: jumps.sort((a, b) => a - b)[3] });
  }
  const edge = candidates.sort((a, b) => b.strength - a.strength)[0];
  return (edge?.y ?? frame - 2) / height;
}
