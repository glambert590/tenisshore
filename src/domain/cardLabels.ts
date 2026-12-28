import type { OcrResult } from "./types.ts";

export type CardLabel = { label: string; brand: string };

export const defaultCardLabels: readonly CardLabel[] = [
  { label: "NB", brand: "New Balance" },
  { label: "NEW BALANCE", brand: "New Balance" },
  { label: "S-CH-T", brand: "Chancletas" },
  { label: "NIÑOS", brand: "Niños" },
  ...["Balenciaga", "Converse", "Vans", "Puma", "Nike", "Adidas", "Timberland"]
    .map((brand) => ({ label: brand.toUpperCase(), brand })),
];

export function labelKey(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function cardSizeHeadings(ocr: OcrResult) {
  return ocr.tokens.filter((t) =>
    /^tallas?(?=\s*[:\d]|\s*$)/i.test(t.text.trim()) &&
    !ocr.tokens.some((next) => /^EN$/i.test(next.text.trim()) &&
      Math.abs(next.y - t.y) <= t.height * 0.6 &&
      next.x >= t.x + t.width - 2 && next.x - t.x - t.width <= t.height * 1.5));
}

const labeledCode = /^(\p{L}[\p{L}\d -]*?)(?:\s*[:#]\s*|\s+)(\d+(?:[.,]\d+)*[A-Z]?)$/iu;

export function readBrandedCode(text: string, labels: readonly CardLabel[]) {
  const match = text.trim().match(labeledCode);
  const brand = match && labels.find((entry) => labelKey(entry.label) === labelKey(match[1]))?.brand;
  if (match && brand) return { code: match[2], brand };
  const joined = text.trim().match(/^(.*?)(\d+(?:[.,]\d+)*[A-Z]?)$/iu);
  if (!joined || /\s$/.test(joined[1])) return;
  const known = labels.find((entry) => labelKey(entry.label) === labelKey(joined[1]));
  if (known) return { code: joined[2], brand: known.brand };
}

export function hasMultipleCardHeadings(ocr: OcrResult): boolean {
  const headings = cardSizeHeadings(ocr);
  if (headings.length > 1) return true;
  const text = ocr.tokens.map((token) => token.text).join(" ").normalize("NFKD").replace(/\p{M}/gu, "");
  if ((text.match(/\bCODIGO\b/gi) ?? []).length > 1) return true;
  const heading = headings[0];
  const firstLabel = heading && readCardLabel(ocr, defaultCardLabels);
  if (!firstLabel) return false;
  const unit = Math.max(heading.height, 2);
  const row = ocr.tokens.filter((token) => Math.abs(token.y - firstLabel.y) <= unit * 0.55)
    .sort((a, b) => a.x - b.x);
  const groups: string[] = [];
  let right = -Infinity;
  for (const token of row) {
    if (token.x - right > unit * 2) groups.push(token.text.trim());
    else groups[groups.length - 1] += " " + token.text.trim();
    right = token.x + token.width;
  }
  return groups.filter((group) => labeledCode.test(group)).length > 1;
}

export function readCardLabel(ocr: OcrResult, labels: readonly CardLabel[]) {
  const [heading, second] = cardSizeHeadings(ocr);
  if (!heading || second) return;
  const unit = Math.max(heading.height, 2);
  const tokens = ocr.tokens.filter((t) =>
    t.y < heading.y - unit * 0.65 && t.y >= heading.y - unit * 6 &&
    t.x >= heading.x - unit && t.height >= unit * 0.45 && t.height <= unit * 2
  );
  const anchors = tokens.filter((t) => Math.abs(t.x - heading.x) <= unit)
    .sort((a, b) => b.y - a.y);
  function readRow(anchor: typeof heading) {
    const row = tokens.filter((t) => Math.abs(t.y - anchor.y) <= unit * 0.55)
      .sort((a, b) => a.x - b.x);
    let line = anchor.text.trim();
    let right = anchor.x + anchor.width;
    for (const token of row.slice(row.indexOf(anchor) + 1)) {
      if (token.x - right > unit * 1.5) break;
      line += " " + token.text.trim();
      right = token.x + token.width;
    }
    return line;
  }

  const nearby = anchors.find((t) => t.y >= heading.y - unit * 4);
  if (nearby) {
    const line = readRow(nearby);
    const known = readBrandedCode(line, labels);
    if (known) return { ...known, y: nearby.y };
    const match = line.match(labeledCode);
    if (match) {
      const key = labelKey(match[1]);
      if (!["CODIGO", "TALLA", "TALLAS", "PRECIO", "TIENDA", "USD", "CM"].includes(key)) {
        return { code: match[2], y: nearby.y, brand: labels.find((entry) => labelKey(entry.label) === key)?.brand };
      }
    }
  }

  // A taller specifications box can put the brand and code farther above TALLA.
  const candidates = anchors.flatMap((anchor) => {
    if (anchor.y >= heading.y - unit * 4) return [];
    const match = readBrandedCode(readRow(anchor), labels);
    return match ? [{ ...match, y: anchor.y }] : [];
  });
  if (candidates.length === 1) return candidates[0];
}
