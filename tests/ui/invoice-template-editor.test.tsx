import { expect, jest, test } from "@jest/globals";
import { fireEventAsync, renderAsync, screen, waitFor } from "@testing-library/react-native";
import InvoicesScreen from "../../app/invoices";
import { palettes } from "../../src/components/Theme";
import type { InvoiceTemplate } from "../../src/domain/invoices";

const mockRepo = {
  listInvoiceTemplates: async () => [],
  listInvoices: async () => [],
  listDrafts: async () => [],
  saveInvoiceTemplate: jest.fn<(template: InvoiceTemplate) => Promise<void>>(),
};

jest.mock("../../src/data/context", () => ({ useCatalog: () => mockRepo }));
jest.mock("../../src/components/AppDrawer", () => ({ AppDrawer: () => null, MenuControl: () => null }));
jest.mock("../../src/services/share", () => ({ shareInvoiceText: jest.fn() }));
jest.mock("expo-clipboard", () => ({ setStringAsync: jest.fn() }));
jest.mock("expo-router", () => {
  const React = jest.requireActual<typeof import("react")>("react");
  return {
    Stack: { Screen: () => null },
    useFocusEffect: (effect: () => void | (() => void)) => React.useEffect(effect, [effect]),
  };
});
jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: jest.requireActual<typeof import("react-native")>("react-native").View,
}));

test("an empty template shows only a placeholder and highlights typed and inserted variables", async () => {
  mockRepo.saveInvoiceTemplate.mockResolvedValue(undefined);
  await renderAsync(<InvoicesScreen />);
  await fireEventAsync.press(screen.getByRole("tab", { name: "Plantillas" }));
  await fireEventAsync.press(screen.getByRole("button", { name: "Nueva plantilla" }));
  const editor = screen.getByLabelText("Texto de la plantilla");
  expect(editor.props.placeholder).toContain("{Fecha}");
  expect(screen.queryByText("{Fecha}")).toBeNull();

  await fireEventAsync.changeText(screen.getByLabelText("Nombre de la plantilla"), "Venta");
  await fireEventAsync.changeText(editor, "👋 Hola, {Nombre}\nTotal: ");
  expect(screen.getByText("{Nombre}")).toHaveStyle({ color: palettes.verde.accent });
  await fireEventAsync.press(screen.getByRole("button", { name: "+ Precio total" }));
  expect(screen.getByText("{Precio total}")).toHaveStyle({ color: palettes.verde.accent });

  await fireEventAsync.press(screen.getByRole("button", { name: "Guardar plantilla" }));
  await waitFor(() => expect(mockRepo.saveInvoiceTemplate).toHaveBeenCalledWith(expect.objectContaining({
    name: "Venta",
    body: "👋 Hola, {Nombre}\nTotal: {Precio total}",
  })));
});
