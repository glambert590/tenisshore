export interface BrandReference {
  brand: string;
  photoPath: string;
}

export interface Product {
  code: string;
  variant?: string;
  brand: string | null;
  priceCents: number | null;
  photoPath: string | null;
  thumbnailPath: string | null;
  extraPhotoPaths?: string[];
  availableSizes: number[];
  sizeUnit?: "cm";
  availabilityKnown: boolean;
  verified?: boolean;
  brandReference?: BrandReference;
  updatedAt: string | null;
}
export type CellMark = "whole" | "half" | "empty" | "pending";
export interface AvailabilityRow {
  code: string;
  brand: string | null;
  baseSize: number;
  mark: CellMark;
  reviewed: boolean;
}
export interface OcrToken {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface OcrResult {
  width: number;
  height: number;
  tokens: OcrToken[];
  elapsedMs: number;
}
export interface TableColumn {
  code: string;
  brand: string | null;
  x: number;
}
export interface TableRow {
  size: number;
  y: number;
}
export interface TableProposal {
  columns: TableColumn[];
  rows: TableRow[];
  cells: AvailabilityRow[];
}
export interface ProductPatch {
  code: string;
  variant?: string;
  sizeUnit?: "cm";
  brand?: string | null;
  priceCents?: number | null;
  availableSizes?: number[];
  verified?: boolean;
  brandReference?: BrandReference;
  photoPath?: string | null;
  thumbnailPath?: string | null;
  extraPhotoPaths?: string[];
}
export interface ImportDiagnosticEvent {
  stage: "sampling" | "separation" | "label" | "sizes" | "price" | "format" | "save";
  outcome: "ok" | "unresolved" | "error";
  detail?: string;
  code?: string;
}
export interface ImportDraft {
  id: string;
  kind: "table" | "card";
  imageUri: string;
  ocr: OcrResult;
  columns: TableColumn[];
  rows: TableRow[];
  cells: AvailabilityRow[];
  patch: ProductPatch;
  priceText?: string;
  sizeText?: string;
  reviewed: boolean;
  splitProduct?: boolean;
  requiresVariant?: boolean;
  diagnostics?: ImportDiagnosticEvent[];
}
export interface BackupManifest {
  version: 1 | 2;
  products: Product[];
}

export type CompleteCard = Pick<Product, "code" | "variant" | "availableSizes" | "sizeUnit"> & {
  brand: string;
  priceCents: number;
};

export type SavedPhoto = { photoPath: string; thumbnailPath: string };
