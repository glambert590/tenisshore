import { AppState, Platform } from "react-native";
import { expect, jest, test } from "@jest/globals";
import type { CatalogRepository } from "../../src/data/repository";
import type { ImportDraft } from "../../src/domain/types";
import { listenBrandReview, pauseBrandReview, protectBrandReviewDraft, scheduleBrandReview } from "../../src/services/brandReview";

const vector = (dimension: number) => Array.from({ length: 1280 }, (_, index) => Number(index === dimension));
const mockBrandEmbedding = jest.fn(async (uri: string) => vector(uri.endsWith("adidas.jpg") ? 1 : 0));
jest.mock("../../modules/tenisshore-native", () => ({
  nativeApi: () => ({ brandEmbedding: mockBrandEmbedding }),
}));
jest.mock("../../src/services/cardPhotos", () => ({ detectCardBottom: async () => 0.6 }));
jest.mock("../../src/services/files", () => ({
  photoUri: (path: string) => `file:///catalog/${path}`,
  removeFile: async () => undefined,
}));
jest.mock("../../src/services/appDiagnostics", () => ({
  logAppError: jest.fn(),
  logDiagnostic: jest.fn(),
}));

test("rechecks only missing brands, yields to review, and saves completed cards", async () => {
  const os = Platform.OS;
  const state = AppState.currentState;
  Object.assign(Platform, { OS: "android" });
  AppState.currentState = "active";
  jest.useFakeTimers();
  const draft: ImportDraft = {
    id: "full", imageUri: "file:///catalog/full.jpg", kind: "card", reviewed: false,
    ocr: { width: 800, height: 1000, elapsedMs: 20, tokens: [] },
    columns: [], rows: [], cells: [],
    patch: { code: "41", variant: "02", priceCents: 3000, availableSizes: [40], photoPath: "photos/full.jpg" },
    splitProduct: true,
  };
  const incomplete = {
    ...draft, id: "incomplete", imageUri: "file:///catalog/printed.jpg",
    patch: { ...draft.patch, code: "42", priceCents: undefined, photoPath: "photos/sibling.jpg" },
  };
  const printed = { ...draft, id: "printed", imageUri: "file:///catalog/printed.jpg", patch: { ...draft.patch, brand: "Adidas", photoPath: "photos/printed.jpg" } };
  const drafts = [draft, incomplete, printed];
  const store = {
    listDrafts: async () => drafts,
    listCardLabels: async () => [],
    listOcrFormats: async () => [],
    list: async () => [
      { code: "39", brand: "Nike", photoPath: "photos/nike.jpg", brandReference: { brand: "Nike", photoPath: "photos/nike.jpg" } },
      { code: "51", brand: "Adidas", photoPath: "photos/adidas.jpg", brandReference: { brand: "Adidas", photoPath: "photos/adidas.jpg" } },
    ],
    saveCompleteCard: jest.fn(async (..._args: unknown[]) => { drafts.splice(drafts.indexOf(draft), 1); return "created"; }),
    replaceDraftIfUnchanged: jest.fn(async (previous: ImportDraft, next: ImportDraft) => {
      drafts.splice(drafts.indexOf(previous), 1, next);
      return true;
    }),
  };
  const repo = store as unknown as CatalogRepository;
  const changed = jest.fn();
  const unsubscribe = listenBrandReview(repo, changed);
  try {
    protectBrandReviewDraft(repo, draft.id);
    const resume = pauseBrandReview(repo);
    scheduleBrandReview(repo);
    await jest.runAllTimersAsync();
    expect(mockBrandEmbedding).not.toHaveBeenCalled();
    resume();
    await jest.runAllTimersAsync();
    expect(store.saveCompleteCard).not.toHaveBeenCalled();
    expect(store.replaceDraftIfUnchanged).toHaveBeenCalledWith(incomplete,
      expect.objectContaining({ patch: { ...incomplete.patch, brand: "Adidas" } }));
    expect(mockBrandEmbedding).not.toHaveBeenCalled();
    protectBrandReviewDraft(repo, null);
    await jest.runAllTimersAsync();
    expect(store.saveCompleteCard).toHaveBeenCalledWith(
      expect.objectContaining({ code: "41", variant: "02", brand: "Nike", availableSizes: [40], priceCents: 3000 }),
      expect.any(Function), draft, expect.any(Function));
    expect(changed).toHaveBeenCalledWith({ id: "full" });
    expect(mockBrandEmbedding.mock.calls.filter(([uri]) => uri === "file:///catalog/photos/full.jpg")).toHaveLength(1);
  } finally {
    unsubscribe();
    jest.useRealTimers();
    Object.assign(Platform, { OS: os });
    AppState.currentState = state;
  }
});

test("rechecks known-brand drafts with learned OCR zones and saves the completed ficha", async () => {
  const os = Platform.OS;
  const state = AppState.currentState;
  Object.assign(Platform, { OS: "android" });
  AppState.currentState = "active";
  jest.useFakeTimers();
  mockBrandEmbedding.mockClear();
  const draft: ImportDraft = {
    id: "missing-code", imageUri: "file:///catalog/ocr.jpg", kind: "card", reviewed: false,
    ocr: { width: 960, height: 1280, elapsedMs: 20, tokens: [
      { text: "ADIDAS", x: 101, y: 805, width: 107, height: 22 },
      { text: "51", x: 227, y: 805, width: 33, height: 22 },
      { text: "TALLA", x: 92, y: 899, width: 86, height: 21 },
    ] },
    columns: [], rows: [], cells: [],
    patch: { code: "", brand: "Adidas", priceCents: 3500, availableSizes: [42, 44.5], photoPath: "photos/ocr.jpg" },
  };
  const store = {
    listDrafts: async () => [draft],
    listCardLabels: async () => [{ label: "ADIDAS", brand: "Adidas" }],
    listOcrFormats: async () => [{
      aspect: 0.75,
      heading: { x: 0.124, y: 0.766, height: 0.016 },
      zones: { code: [0.114, 0.68, 0.329, 0.721] },
    }],
    list: jest.fn(async () => []),
    saveCompleteCard: jest.fn(async (..._args: unknown[]) => "created"),
  };
  const repo = store as unknown as CatalogRepository;
  try {
    scheduleBrandReview(repo);
    await jest.runAllTimersAsync();
    expect(store.saveCompleteCard).toHaveBeenCalledWith(
      expect.objectContaining({ code: "51", brand: "Adidas", availableSizes: [42, 44.5], priceCents: 3500 }),
      expect.any(Function), draft, expect.any(Function));
    expect(store.list).not.toHaveBeenCalled();
    expect(mockBrandEmbedding).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
    Object.assign(Platform, { OS: os });
    AppState.currentState = state;
  }
});

test("uses the brand read from the original split sheet without starting visual inference", async () => {
  const os = Platform.OS;
  const state = AppState.currentState;
  Object.assign(Platform, { OS: "android" });
  AppState.currentState = "active";
  jest.useFakeTimers();
  mockBrandEmbedding.mockClear();
  const draft: ImportDraft = {
    id: "nike-80-01", imageUri: "file:///catalog/80.jpg", kind: "card", reviewed: false, splitProduct: true,
    ocr: { width: 810, height: 1080, elapsedMs: 20, tokens: [
      { text: "CÓDIGO 80", x: 332, y: 15, width: 133, height: 26 },
      { text: "NIKE", x: 189, y: 380, width: 92, height: 29 },
      { text: "01-36", x: 429, y: 718, width: 70, height: 20 },
    ] },
    columns: [], rows: [], cells: [],
    patch: { code: "80", variant: "01", priceCents: 3000, availableSizes: [36], photoPath: "photos/80-01.jpg" },
  };
  const store = {
    listDrafts: async () => [draft],
    listCardLabels: async () => [],
    listOcrFormats: async () => [],
    list: jest.fn(async () => []),
    saveCompleteCard: jest.fn(async (..._args: unknown[]) => "created"),
  };
  try {
    scheduleBrandReview(store as unknown as CatalogRepository);
    await jest.runAllTimersAsync();
    expect(store.saveCompleteCard).toHaveBeenCalledWith(
      expect.objectContaining({ code: "80", variant: "01", brand: "Nike" }),
      expect.any(Function), draft, expect.any(Function));
    expect(store.list).not.toHaveBeenCalled();
    expect(mockBrandEmbedding).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
    Object.assign(Platform, { OS: os });
    AppState.currentState = state;
  }
});
