import { expect, jest, test } from "@jest/globals";
import { renderAsync, screen, fireEventAsync } from "@testing-library/react-native";
import ProductScreen from "../../app/product";
import type { Product } from "../../src/domain/types";

const mockRepo = { list: jest.fn<() => Promise<Product[]>>() };
jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ code: "71.10" }),
}));
jest.mock("../../src/data/context", () => ({ useCatalog: () => mockRepo }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("../../src/services/share", () => ({ shareProductPhotos: jest.fn() }));
jest.mock("../../src/services/files", () => ({
  photoUri: (path: string | null) => path ? `file:///catalog/${path}` : null,
}));
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual<typeof import("react-native")>("react-native").View,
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
