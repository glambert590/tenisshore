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
  const incomplete = { ...draft, id: "incomplete", patch: { ...draft.patch, code: "42", priceCents: undefined } };
  const printed = { ...draft, id: "printed", patch: { ...draft.patch, brand: "Adidas", photoPath: "photos/printed.jpg" } };
  const drafts = [draft, incomplete, printed];
  const store = {
    listDrafts: async () => drafts,
    listCardLabels: async () => [],
    list: async () => [
      { brand: "Nike", photoPath: "photos/nike.jpg", brandReference: { brand: "Nike", photoPath: "photos/nike.jpg" } },
      { brand: "Adidas", photoPath: "photos/adidas.jpg", brandReference: { brand: "Adidas", photoPath: "photos/adidas.jpg" } },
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
      expect.objectContaining({ patch: { ...incomplete.patch, brand: "Nike" } }));
    expect(mockBrandEmbedding).not.toHaveBeenCalledWith("file:///catalog/photos/printed.jpg", null);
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
