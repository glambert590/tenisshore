import { expect, jest, test } from "@jest/globals";
import { renderAsync, screen, fireEventAsync } from "@testing-library/react-native";
import { Image } from "react-native";
import ProductScreen from "../../app/product";
import type { Product } from "../../src/domain/types";

const mockRepo = {
  list: jest.fn<() => Promise<Product[]>>(),
  save: jest.fn<(value: Product) => Promise<void>>(),
};
jest.mock("expo-router", () => ({
  router: { back: jest.fn() },
  useLocalSearchParams: () => ({ code: "71.10" }),
}));
jest.mock("../../src/data/context", () => ({ useCatalog: () => mockRepo }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("../../src/services/share", () => ({ shareProductPhotos: jest.fn() }));
jest.mock("../../src/services/files", () => ({
  removeFile: async () => {},
  photoUri: (path: string | null) => path ? `file:///catalog/${path}` : null,
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual<typeof import("react-native")>("react-native").View,
}));

jest.mock("../../src/services/gallery", () => ({
  withGalleryPhotos: async (uris: string[], save: (paths: string[]) => Promise<void>) =>
    save(uris.map(() => "photos/cropped.jpg")),
}));
jest.mock("../../src/components/ImageCropper", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  const { Button } = jest.requireActual<typeof import("react-native")>("react-native");
  return {
    ImageCropper: ({ onApply }: { onApply: (uri: string) => Promise<void> }) =>
      React.createElement(Button, {
        title: "Aplicar recorte de prueba",
        onPress: () => onApply("file:///cache/cropped.jpg"),
      }),
  };
});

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
test("a saved product opens for browsing and offers separate photo and edit actions", async () => {
  mockRepo.list.mockResolvedValue([product]);
  await renderAsync(<ProductScreen />);
  const edit = await screen.findByRole("button", { name: "Editar producto" });
  expect(screen.getByText("37.5")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Guardar modelo" })).toBeNull();
  await fireEventAsync.press(screen.getByRole("button", { name: "Abrir foto a pantalla completa" }));
  await fireEventAsync.press(await screen.findByRole("button", { name: "Cerrar galería" }));
  await fireEventAsync.press(edit);
  expect(screen.getByRole("button", { name: "Guardar modelo" })).toBeTruthy();
});

test("saving a crop replaces the primary photo and retains catalog data and extra photos", async () => {
  jest.spyOn(Image, "getSize").mockImplementation(async () => ({ width: 960, height: 1280 }));
  const original = {
    ...product,
    thumbnailPath: "photos/nike-thumb.jpg",
    extraPhotoPaths: ["photos/side.jpg"],
  };
  mockRepo.list.mockResolvedValue([original]);
  mockRepo.save.mockResolvedValue(undefined);
  await renderAsync(<ProductScreen />);
  await fireEventAsync.press(await screen.findByRole("button", { name: "Editar producto" }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Recortar esta foto" }));
  await fireEventAsync.press(await screen.findByRole("button", { name: "Aplicar recorte de prueba" }));
  expect(mockRepo.save).not.toHaveBeenCalled();
  await fireEventAsync.press(screen.getByRole("button", { name: "Guardar modelo" }));
  expect(mockRepo.save).toHaveBeenCalledWith({
    ...original, verified: true, photoPath: "photos/cropped.jpg", thumbnailPath: null,
  }, JSON.stringify(["71.10", "nike"]));
});
