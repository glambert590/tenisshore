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

test("disabled buttons keep their labels readable", () => {
  render(<Button title="Guardando…" onPress={() => {}} disabled />);
  expect(screen.getByRole("button", { name: "Guardando…" })).toHaveStyle({
    backgroundColor: palettes.verde.bg,
  });
  expect(screen.getByText("Guardando…")).toHaveStyle({ color: palettes.verde.muted });
});

function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g)!.map((part) => parseInt(part, 16) / 255);
  const [red, green, blue] = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

test.each(Object.values(palettes))("$name keeps action and placeholder text above 4.5:1", (colors) => {
  for (const [foreground, background] of [
    ["#FFFFFF", colors.accent],
    [colors.accent, colors.tint],
    [colors.ink, colors.bg],
    [colors.muted, colors.bg],
    [colors.muted, "#FFFFFF"],
  ]) {
    const levels = [luminance(foreground), luminance(background)];
    expect((Math.max(...levels) + 0.05) / (Math.min(...levels) + 0.05)).toBeGreaterThanOrEqual(4.5);
  }
});
