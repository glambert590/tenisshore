import React from "react";
import { beforeEach, expect, jest, test } from "@jest/globals";
import {
  renderAsync,
  screen,
  fireEventAsync,
  waitFor,
} from "@testing-library/react-native";
import { AccessibilityInfo, Alert } from "react-native";
import { router } from "expo-router";
import CatalogScreen from "../../app/index";
import ImportsScreen from "../../app/imports";
import type { AvailabilityRow, Product, ProductPatch, ImportDraft } from "../../src/domain/types";

const mockRepo = {
  list: jest.fn<() => Promise<Product[]>>(),
  listDrafts: jest.fn<() => Promise<ImportDraft[]>>(),
  listCardLabels: jest.fn<() => Promise<{ label: string; brand: string }[]>>(),
  deleteDrafts: jest.fn<(ids: string[]) => Promise<void>>(),
  deleteProducts: jest.fn<(keys: string[]) => Promise<void>>(),
  applyImport: jest.fn<(patches: ProductPatch[], rows: AvailabilityRow[], ids: string[]) => Promise<void>>(),
  saveDraft: jest.fn<(value: ImportDraft) => Promise<void>>(),
};
const mockRecognize = jest.fn();
const mockShareDiagnostic = jest.fn<(draft: ImportDraft) => Promise<void>>();
const mockSavePhoto = jest.fn<(uri: string) => Promise<{ photoPath: string; thumbnailPath: string }>>();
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
jest.mock("../../src/services/importDiagnostic", () => ({
  shareImportDiagnostic: (draft: ImportDraft) => mockShareDiagnostic(draft),
}));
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
  jest.spyOn(AccessibilityInfo, "isReduceMotionEnabled").mockResolvedValue(true);
  mockRepo.list.mockResolvedValue([
    product,
    { ...product, code: "64.10", brand: "Adidas", availableSizes: [36] },
  ]);
  mockRepo.listDrafts.mockResolvedValue([draft]);
  mockRepo.applyImport.mockResolvedValue(undefined);
  mockRepo.listCardLabels.mockResolvedValue([]);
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
  expect(screen.queryByLabelText(/Marca del lote/)).toBeNull();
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
  const first = await screen.findByRole("button", { name: "Ver ficha Nike 71.10" });
  expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  await fireEventAsync(first, "longPress");
  expect(screen.getByRole("checkbox", { name: "Seleccionar modelo 71.10", checked: true })).toBeTruthy();
  const second = screen.getByRole("checkbox", { name: "Seleccionar modelo 64.10", checked: false });
  await fireEventAsync.press(second);
  expect(screen.getByText("2 seleccionados")).toBeTruthy();
  await fireEventAsync.press(second);
  await fireEventAsync.press(
    screen.getByRole("button", { name: "Compartir por WhatsApp" }),
  );
  expect(router.push).toHaveBeenCalledWith({
    pathname: "/share",
    params: { codes: JSON.stringify([JSON.stringify(["71.10", "nike"])]) },
  });
});

test("compact filters preserve exact half sizes and can be cleared", async () => {
  await renderAsync(<CatalogScreen />);
  await screen.findByText("71.10");
  await fireEventAsync.press(screen.getByRole("button", { name: "Filtros" }));
  await fireEventAsync.changeText(
    screen.getByLabelText("Talla exacta"),
    "37.5",
  );
  expect(screen.getByText("71.10")).toBeTruthy();
  expect(screen.queryByText("64.10")).toBeNull();
  await fireEventAsync.press(screen.getByRole("button", { name: "Filtros" }));
  expect(screen.getByText("Talla 37.5")).toBeTruthy();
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

test("bulk deletion can be canceled and confirms only selected products", async () => {
  let confirm = false;
  const dialog = jest.spyOn(Alert, "alert").mockImplementation((_, __, buttons) => {
    buttons?.[confirm ? 1 : 0].onPress?.();
  });
  try {
    await renderAsync(<CatalogScreen />);
    await fireEventAsync(await screen.findByRole("button", { name: "Ver ficha Nike 71.10" }), "longPress");
    await fireEventAsync.press(screen.getByRole("button", { name: "Eliminar" }));
    expect(mockRepo.deleteProducts).not.toHaveBeenCalled();
    confirm = true;
    await fireEventAsync.press(screen.getByRole("button", { name: "Eliminar" }));
    expect(mockRepo.deleteProducts).toHaveBeenCalledWith([JSON.stringify(["71.10", "nike"])]);
    expect(screen.queryByText("71.10")).toBeNull();
    expect(screen.getByText("64.10")).toBeTruthy();
  } finally {
    dialog.mockRestore();
  }
});

test("discarding all pending cards preserves pending tables", async () => {
  const dialog = jest.spyOn(Alert, "alert").mockImplementation((_, __, buttons) => buttons?.[1].onPress?.());
  mockRepo.listDrafts.mockResolvedValue([draft, { ...draft, id: "second" }, { ...draft, id: "table", kind: "table" }]);
  try {
    await renderAsync(<ImportsScreen />);
    await fireEventAsync.press(await screen.findByRole("button", { name: "Descartar todas las fichas" }));
    expect(mockRepo.deleteDrafts).toHaveBeenCalledWith(["pending-1", "second"]);
    expect(screen.queryByText(/67.1 pendiente/)).toBeNull();
    expect(screen.getByText(/Tabla pendiente/)).toBeTruthy();
  } finally {
    dialog.mockRestore();
  }
});

test("an independent pending product shows its crop and can open the complete source", async () => {
  mockRepo.listDrafts.mockResolvedValue([{
    ...draft, splitProduct: true,
    patch: { ...draft.patch, variant: "01", photoPath: "photos/crop.jpg" },
  }]);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /67.1 · 01 pendiente/ }));
  expect(screen.getByLabelText("Foto recortada para el catálogo")).toBeTruthy();
  expect(screen.getByLabelText("Subcódigo")).toBeTruthy();
  await fireEventAsync.press(screen.getByRole("button", { name: "Ver imagen completa" }));
  expect(screen.getByLabelText("Foto 1 de 1")).toBeTruthy();
});

test("an inline review saves only the selected ficha and collapses after success", async () => {
  const complete = { ...draft, patch: { code: "67.1", brand: "Nike", priceCents: 2500,
    availableSizes: [39], photoPath: "photos/crop.jpg" } };
  mockRepo.listDrafts.mockResolvedValue([complete, { ...draft, id: "next", patch: { code: "67.2" } }]);
  const view = await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /67.1 pendiente/ }));
  const tree = JSON.stringify(view.toJSON());
  expect(tree.indexOf("67.1 pendiente")).toBeLessThan(tree.indexOf("Código de la ficha"));
  expect(tree.indexOf("Confirmar revisión de ficha")).toBeLessThan(tree.indexOf("67.2 pendiente"));
  await fireEventAsync.press(screen.getByRole("button", { name: "Confirmar revisión de ficha" }));
  expect(mockRepo.applyImport).toHaveBeenCalledWith([{ ...complete.patch, verified: true }], [], [complete.id]);
  expect(screen.queryByLabelText("Código de la ficha")).toBeNull();
  expect(screen.queryByText(/67.1 pendiente/)).toBeNull();
  expect(screen.getByText(/67.2 pendiente/)).toBeTruthy();
  expect(screen.getByText("Ficha 67.1 guardada en el catálogo.")).toBeTruthy();
});

test("keeps the inline editor and draft open when saving fails", async () => {
  const dialog = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  mockRepo.applyImport.mockRejectedValueOnce(new Error("No se pudo guardar"));
  mockRepo.listDrafts.mockResolvedValue([{ ...draft, patch: {
    code: "67.1", brand: "Nike", priceCents: 2500, availableSizes: [39], photoPath: "photos/crop.jpg",
  } }]);
  try {
    await renderAsync(<ImportsScreen />);
    await fireEventAsync.press(await screen.findByRole("button", { name: /67.1 pendiente/ }));
    await fireEventAsync.press(screen.getByRole("button", { name: "Confirmar revisión de ficha" }));
    expect(dialog).toHaveBeenCalled();
    expect(screen.getByLabelText("Código de la ficha")).toBeTruthy();
    expect(screen.getByText(/67.1 pendiente/)).toBeTruthy();
  } finally {
    dialog.mockRestore();
  }
});


test("the next sibling editor opens with the already confirmed brand", async () => {
  const shared = {
    ...draft, splitProduct: true,
    patch: { code: "69", variant: "01", brand: "Nike", priceCents: 2500, availableSizes: [40], photoPath: "photos/one.jpg" },
  };
  const next = { ...shared, id: "next", patch: { ...shared.patch, variant: "02", brand: undefined, priceCents: undefined, availableSizes: undefined } };
  mockRepo.listDrafts.mockResolvedValue([shared, next]);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /69 · 01 pendiente/ }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Confirmar revisión de ficha" }));
  expect(screen.getByText(/Datos compartidos completados en 1 ficha pendiente/)).toBeTruthy();
  await fireEventAsync.press(screen.getByRole("button", { name: /69 · 02 pendiente/ }));
  expect(screen.getByDisplayValue("Nike")).toBeTruthy();
  expect(screen.getByDisplayValue("25.00")).toBeTruthy();
});

test("confirmation saves complete siblings and prefills only the incomplete siblings", async () => {
  const shared: ImportDraft = {
    ...draft, splitProduct: true,
    patch: { code: "69", variant: "01", brand: "Nike", priceCents: 2500, availableSizes: [40], photoPath: "photos/one.jpg" },
  };
  const ready = { ...shared, id: "ready", patch: { ...shared.patch, variant: "02", brand: undefined, priceCents: undefined, photoPath: "photos/two.jpg" } };
  const pending = { ...shared, id: "pending", patch: { ...shared.patch, variant: "03", brand: undefined, priceCents: undefined, availableSizes: undefined } };
  mockRepo.listDrafts.mockResolvedValue([shared, ready, pending]);
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /69 · 01 pendiente/ }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Confirmar revisión de ficha" }));
  expect(mockRepo.applyImport).toHaveBeenCalledWith([
    { ...shared.patch, verified: true }, { ...ready.patch, brand: "Nike", priceCents: 2500, verified: true },
  ], [], [shared.id, ready.id], { source: shared, brand: "Nike", priceCents: 2500 });
  expect(screen.queryByText(/69 · 02 pendiente/)).toBeNull();
  expect(screen.getByText(/Se guardaron 2 fichas/)).toBeTruthy();
  await fireEventAsync.press(screen.getByRole("button", { name: /69 · 03 pendiente/ }));
  expect(screen.getByDisplayValue("Nike")).toBeTruthy();
  expect(screen.getByDisplayValue("25.00")).toBeTruthy();
});

test("shares only the selected pending card for diagnosis and leaves it pending", async () => {
  await renderAsync(<ImportsScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: /67.1 pendiente/ }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Compartir diagnóstico" }));
  expect(mockShareDiagnostic).toHaveBeenCalledWith(draft);
  expect(mockRepo.applyImport).not.toHaveBeenCalled();
  expect(screen.getByText(/67.1 pendiente/)).toBeTruthy();
});
