import { render, screen } from "@testing-library/react-native";
import { expect, test } from "@jest/globals";
import { Button } from "../../src/components/ui";
import { palettes } from "../../src/components/Theme";

test("a primary action has an opaque accent surface behind its white label", () => {
  render(<Button title="Buscar actualización" onPress={() => {}} />);
  expect(screen.getByRole("button", { name: "Buscar actualización" })).toHaveStyle({
    backgroundColor: palettes.verde.accent,
    borderColor: palettes.verde.accent,
  });
  expect(screen.getByText("Buscar actualización")).toHaveStyle({ color: "white" });
});
