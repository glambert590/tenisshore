import React from "react";
import { expect, jest, test } from "@jest/globals";
import {
  renderAsync,
  screen,
  fireEventAsync,
  waitFor,
} from "@testing-library/react-native";
import ImportsScreen from "../../app/imports";
import type { ImportDraft } from "../../src/domain/types";

const mockRepo = {
  list: async () => [],
  listCardLabels: async () => [],
  listDrafts: jest.fn<() => Promise<ImportDraft[]>>(),
  saveDraft: jest.fn<(value: ImportDraft) => Promise<void>>(),
};
const mockRecognize = jest.fn();
const mockChooseExtra = jest.fn<() => Promise<string[]>>();
const mockPick = jest.fn<() => Promise<{ canceled: true; assets: null }>>();

jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    router: { push: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => ({ autoPick: "card" }),
    useFocusEffect: (effect: () => void | (() => void)) =>
      React.useEffect(effect, [effect]),
  };
});
jest.mock("../../src/data/context", () => ({ useCatalog: () => mockRepo }));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: (...args: unknown[]) => mockPick(...(args as [])),
}));
jest.mock("../../modules/tenisshore-native", () => ({ nativeApi: () => ({ recognize: mockRecognize }) }));
jest.mock("../../src/services/gallery", () => ({
  chooseGalleryPhotos: () => mockChooseExtra(),
  withGalleryPhotos: async (_uris: string[], save: (paths: string[]) => Promise<unknown>) =>
    save(["photos/angle.jpg"]),
}));
jest.mock("../../src/services/files", () => ({
  photoUri: (path: string | null) => (path ? `file:///catalog/${path}` : null),
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView:
    jest.requireActual<typeof import("react-native")>("react-native").View,
}));

const draft: ImportDraft = {
  id: "pending-1",
  kind: "card",
  imageUri: "file:///pending.jpg",
  ocr: { width: 800, height: 1000, elapsedMs: 1, tokens: [] },
  columns: [],
  rows: [],
  cells: [],
  patch: { code: "67.1" },
  reviewed: false,
};

test("reviewing a card attaches additional photos to its draft without OCR", async () => {
  mockRepo.listDrafts.mockResolvedValue([draft]);
  mockChooseExtra.mockResolvedValue(["file:///angle.jpg"]);
  mockRepo.saveDraft.mockResolvedValue(undefined);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", {name: /67.1 pendiente/}));
  await fireEventAsync.press(screen.getByRole("button", {name: "Añadir fotos adicionales"}));
  await waitFor(() => expect(mockRepo.saveDraft).toHaveBeenCalledWith({
    ...draft,
    patch: { ...draft.patch, extraPhotoPaths: ["photos/angle.jpg"] },
  }));
  expect(await screen.findByLabelText("Foto adicional seleccionada")).toBeTruthy();
  expect(mockRecognize).not.toHaveBeenCalled();
});
