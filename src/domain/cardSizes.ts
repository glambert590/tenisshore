import { cardSizeHeadings } from "./cardLabels.ts";
import type { OcrResult } from "./types.ts";

const number = String.raw`\d{1,3}(?:[.,]5(?!\d))?`;

function normalizeSizeSeparators(value: string): string {
  return value.replace(/(?<=\d)\s+y\s+(?=\d)/gi, " ");
}

export function parseSizeList(value: string): number[] | undefined {
  const item = new RegExp(`^(${number})(?:(?:\\s*[-–—]\\s*|\\s+al\\s+)(${number}))?(?=$|[\\s,;])`, "i");
  let rest = normalizeSizeSeparators(value).trim();
  const sizes = new Set<number>();
  while (rest) {
    const match = rest.match(item);
    if (!match) return;
    const first = Number(match[1].replace(",", "."));
    const last = match[2] ? Number(match[2].replace(",", ".")) : first;
    if (first < 1 || last > 100 || first > last) return;
    sizes.add(first);
    for (let size = Math.ceil(first); size < last; size++) sizes.add(size);
    sizes.add(last);
    rest = rest.slice(match[0].length).replace(/^[\s,;]+/, "");
  }
  return sizes.size ? [...sizes].sort((a, b) => a - b) : undefined;
}

export function readCardSizes(ocr: OcrResult): number[] | undefined {
  return parseSizeList(readCardSizeText(ocr) ?? "");
}

export function readCardMeasurements(ocr: OcrResult, sharedCm = false): { availableSizes: number[]; sizeUnit?: "cm" } | undefined {
  const text = readCardSizeText(ocr) ?? "";
  const cm = sharedCm || /\bCM\s*$/i.test(text) ||
    /\bTALLAS?\s+EN\s+CM\b/i.test(ocr.tokens.map((token) => token.text).join(" "));
  if (cm) {
    const values = normalizeSizeSeparators(text).replace(/\bCM\s*$/i, "").trim().split(/[\s;]+/);
    if (values.some((value) => !/^\d+(?:[.,]\d{1,2})?$/.test(value))) return;
    const availableSizes = [...new Set(values.map((value) => Number(value.replace(",", "."))))].sort((a, b) => a - b);
    if (availableSizes.some((value) => value <= 0 || value > 40)) return;
    return { availableSizes, sizeUnit: "cm" };
  }
  const availableSizes = parseSizeList(text);
  if (availableSizes) return { availableSizes };
}

export function readCardSizeText(ocr: OcrResult): string | undefined {
  // Use geometry so a price in the adjacent column is never read as a shoe size.
  const headings = cardSizeHeadings(ocr);
  if (headings.length !== 1) return;
  const heading = headings[0];
  const inline = heading.text.trim().replace(/^tallas?\s*:?\s*/i, "");
  const tolerance = Math.max(heading.height * 0.6, 2);
  const priceColumn = ocr.tokens
    .filter((t) => /USD|\$/i.test(t.text) && t.x > heading.x + heading.width &&
      Math.abs(t.y - heading.y) <= heading.height * 3)
    .sort((a, b) => a.x - b.x)[0];
  const amount = priceColumn && /^USD\b/i.test(priceColumn.text.trim())
    ? ocr.tokens.filter((token) =>
        /^\d+(?:[.,]\d{1,2})?$/.test(token.text.trim()) &&
        Math.abs(token.y - priceColumn.y) <= tolerance &&
        token.x + token.width <= priceColumn.x &&
        priceColumn.x - token.x - token.width <= priceColumn.height,
      ).sort((a, b) => b.x - a.x)[0]
    : undefined;
  const cutoff = amount?.x ?? priceColumn?.x;
  const candidates = ocr.tokens.filter((t) =>
    t !== heading && t.y >= heading.y - tolerance &&
    t.height >= heading.height * 0.45 && t.height <= heading.height * 2 &&
    t.x >= heading.x - tolerance &&
    (cutoff === undefined || t.x < cutoff - tolerance) &&
    (t.y > heading.y + tolerance || t.x >= heading.x + heading.width - tolerance),
  ).sort((a, b) => a.y - b.y);
  const lines: typeof candidates[] = [[]];
  let baseline = heading.y;
  for (const token of candidates) {
    if (token.y - baseline > tolerance) {
      if (token.y - baseline > Math.max(heading.height, token.height) * 3) break;
      lines.push([]);
      baseline = token.y;
    }
    lines[lines.length - 1].push(token);
  }
  const sections = [inline];
  for (const line of lines) {
    const text = line.sort((a, b) => a.x - b.x).map((token) => token.text).join(" ").trim();
    if (/^(?:tienda|precio|antes|c[oó]digo)\b/i.test(text)) break;
    sections.push(text);
  }
  return sections.join(" ").trim();
}

// Limit a second pass to the size heading and its numeric rows.
export function sizeRetryBounds(ocr: OcrResult): [number, number, number, number] | undefined {
  const [heading, second] = cardSizeHeadings(ocr);
  if (!heading || second || !ocr.width || !ocr.height) return;
  const unit = heading.height;
  const values = ocr.tokens.filter((token) => /^\d+[.,]?\d*$/.test(token.text.trim()) &&
    token.y >= heading.y - unit * 0.6 && token.y <= heading.y + unit * 3 &&
    token.x >= heading.x - unit * 0.6 && token.x < ocr.width * 0.65);
  if (!values.some((token) => /^\d{3,}$/.test(token.text.trim()))) return;
  return [
    Math.max(0, heading.x - unit * 0.5) / ocr.width,
    Math.max(0, heading.y - unit * 0.45) / ocr.height,
    Math.min(ocr.width, Math.max(...values.map((token) => token.x + token.width)) + unit * 0.65) / ocr.width,
    Math.min(ocr.height, Math.max(...values.map((token) => token.y + token.height)) + unit * 0.45) / ocr.height,
  ];
}
