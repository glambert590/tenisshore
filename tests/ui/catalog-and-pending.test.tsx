import React from "react";
import { beforeEach, expect, jest, test } from "@jest/globals";
import {
  renderAsync,
  screen,
  fireEventAsync,
  waitFor,
} from "@testing-library/react-native";
import { router } from "expo-router";
import CatalogScreen from "../../app/index";
import ProductScreen from "../../app/product";
import ImportsScreen from "../../app/imports";
import type { Product, ImportDraft } from "../../src/domain/types";

const mockRoute: { autoPick: string; code?: string } = { autoPick: "card" };
const mockRepo = {
  list: jest.fn<() => Promise<Product[]>>(),
  listDrafts: jest.fn<() => Promise<ImportDraft[]>>(),
  saveDraft: jest.fn<(value: ImportDraft) => Promise<void>>(),
};
const mockRecognize = jest.fn();
const mockSavePhoto = jest.fn<(uri: string) => Promise<{ photoPath: string; thumbnailPath: string }>>();
const mockPick = jest.fn<() => Promise<{ canceled: true; assets: null }>>();

jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    router: { push: jest.fn(), replace: jest.fn() },
    useLocalSearchParams: () => mockRoute,
    useFocusEffect: (effect: () => void | (() => void)) =>
      React.useEffect(effect, [effect]),
  };
});
jest.mock("../../src/data/context", () => ({ useCatalog: () => mockRepo }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("../../src/services/share", () => ({ shareProductPhotos: jest.fn() }));
jest.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: (...args: unknown[]) => mockPick(...(args as [])),
}));
jest.mock("../../modules/tenisshore-native", () => ({ nativeApi: () => ({ recognize: mockRecognize }) }));
jest.mock("../../src/services/files", () => ({
  savePhoto: (uri: string) => mockSavePhoto(uri),
  photoUri: (path: string | null) => (path ? `file:///catalog/${path}` : null),
}));
jest.mock("../../src/components/ImageCropper", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Button } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    ImageCropper: ({ onApply }: { onApply: (uri: string) => Promise<void> }) =>
      React.createElement(Button, {
        title: "Aplicar recorte de prueba",
        onPress: () => onApply("file:///cropped.jpg"),
      }),
  };
});
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView:
    jest.requireActual<typeof import("react-native")>("react-native").View,
}));

const product: Product = {
  code: "71.10",
  brand: "Nike",
  priceCents: 3500,
  photoPath: "photos/nike.jpg",
  thumbnailPath: null,
  availableSizes: [37.5],
  availabilityKnown: true,
  updatedAt: null,
};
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

beforeEach(() => {
  jest.clearAllMocks();
  delete mockRoute.code;
  mockRepo.list.mockResolvedValue([
    product,
    { ...product, code: "64.10", brand: "Adidas", availableSizes: [36] },
  ]);
  mockRepo.listDrafts.mockResolvedValue([draft]);
  mockPick.mockResolvedValue({ canceled: true, assets: null });
});

test("entering pending photos restores drafts without opening the gallery, including old autoPick links", async () => {
  await renderAsync(<ImportsScreen />);
  expect(await screen.findByText(/67.1 pendiente/)).toBeTruthy();
  await waitFor(() => expect(mockRepo.listDrafts).toHaveBeenCalledTimes(1));
  expect(mockPick).not.toHaveBeenCalled();
});

test("the gallery opens only after the user presses add photos", async () => {
  await renderAsync(<ImportsScreen />);
  await screen.findByText(/67.1 pendiente/);
  await fireEventAsync.press(
    screen.getByRole("button", { name: /Cargar varios modelos|Añadir fotos/ }),
  );
  await waitFor(() => expect(mockPick).toHaveBeenCalledTimes(1));
  expect(screen.getByText(/67.1 pendiente/)).toBeTruthy();
});

test("the main screen shows pending imports and opens them without launching the gallery", async () => {
  await renderAsync(<CatalogScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: "Abrir menú" }));
  const pending = await screen.findByRole("button", {
    name: "Revisar pendientes (1)",
  });
  await fireEventAsync.press(pending);
  expect(router.push).toHaveBeenCalledWith("/imports");
  expect(mockPick).not.toHaveBeenCalled();
});

test("catalog selection sends only the selected model to WhatsApp", async () => {
  await renderAsync(<CatalogScreen />);
  const select = await screen.findByRole("checkbox", {
    name: "Seleccionar modelo 71.10",
  });
  await fireEventAsync.press(select);
  await fireEventAsync.press(
    screen.getByRole("button", { name: "Compartir 1 por WhatsApp" }),
  );
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/share",
    params: { codes: JSON.stringify([JSON.stringify(["71.10", "nike"])]) },
  });
});

test("compact filters preserve exact half sizes and can be cleared", async () => {
  await renderAsync(<CatalogScreen />);
  await screen.findByText("71.10");
  await fireEventAsync.changeText(
    screen.getByLabelText("Talla exacta"),
    "37.5",
  );
  expect(screen.getByText("71.10")).toBeTruthy();
  expect(screen.queryByText("64.10")).toBeNull();
  await fireEventAsync.press(
    screen.getByRole("button", { name: "Limpiar filtros" }),
  );
  expect(await screen.findByText("64.10")).toBeTruthy();
});

test("cropping a product photo updates the catalog photo without rerunning OCR", async () => {
  const photos = { photoPath: "photos/crop.jpg", thumbnailPath: "photos/crop-thumb.jpg" };
  mockSavePhoto.mockResolvedValue(photos);
  mockRepo.saveDraft.mockResolvedValue(undefined);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /67.1 pendiente/ }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Recortar foto para el catálogo" }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Aplicar recorte de prueba" }));
  expect(mockSavePhoto).toHaveBeenCalledWith("file:///cropped.jpg");
  expect(mockRepo.saveDraft).toHaveBeenCalledWith({
    ...draft,
    patch: { ...draft.patch, ...photos },
  });
  expect(mockRecognize).not.toHaveBeenCalled();
  expect(await screen.findByLabelText("Foto recortada para el catálogo")).toBeTruthy();
});

test("table drafts keep the uploaded image and offer no catalog photo crop", async () => {
  mockRepo.listDrafts.mockResolvedValue([{ ...draft, kind: "table" }]);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /Tabla pendiente/ }));
  expect(screen.getByLabelText("Imagen original de la importación")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Recortar/ })).toBeNull();
});

test("the floating add button opens the product form from the catalog", async () => {
  await renderAsync(<CatalogScreen />);
  await screen.findByText("71.10");
  expect(screen.queryByRole("button", { name: /Revisar pendientes/ })).toBeNull();
  await fireEventAsync.press(screen.getByRole("button", { name: "Agregar producto" }));
  expect(router.push).toHaveBeenCalledWith("/product");
});

test("a saved product opens for browsing and offers separate photo and edit actions", async () => {
  mockRoute.code = product.code;
  await renderAsync(<ProductScreen />);
  const edit = await screen.findByRole("button", { name: "Editar producto" });
  expect(screen.getByText("37.5")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Guardar modelo" })).toBeNull();
  await fireEventAsync.press(screen.getByRole("button", { name: "Abrir foto a pantalla completa" }));
  await fireEventAsync.press(await screen.findByRole("button", { name: "Cerrar galería" }));
  await fireEventAsync.press(edit);
  expect(screen.getByRole("button", { name: "Guardar modelo" })).toBeTruthy();
});
