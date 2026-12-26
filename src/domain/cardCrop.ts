import { cardSizeHeadings } from "./cardLabels.ts";
import type { OcrResult } from "./types.ts";

export interface ImageSample {
  width: number;
  height: number;
  pixels: number[];
}

export function cardFooterLimit(ocr: OcrResult): number | undefined {
  const [heading, second] = cardSizeHeadings(ocr);
  if (!heading || second || ocr.height <= 0) return;
  const limit = (heading.y - heading.height * 1.5) / ocr.height;
  if (limit >= 0.55 && limit <= 0.96) return limit;
}

export function findCardPhotoBottom(sample: ImageSample, footerLimit: number): number | undefined {
  const { width, height, pixels } = sample;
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
  for (let y = end; y >= start; y--) {
    const after = scores.slice(y, y + 6);
    const before = scores.slice(y - 5, y - 1);
    // Require a sustained light panel and a clear horizontal transition from the photo.
    if (after.every((score) => score >= 0.88) && before.every((score) => score <= 0.58)) {
      while (y > start && scores[y - 1] >= 0.72) y--;
      return y / height;
    }
  }
}
