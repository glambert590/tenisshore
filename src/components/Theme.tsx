import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import * as FS from "expo-file-system/legacy";

export const palettes = {
  verde: { name: "Verde", ink: "#17382E", accent: "#08654F", bg: "#EFF6F1", muted: "#4E655A", border: "#C9DDD2", tint: "#E0F0E7" },
  rosa: { name: "Rosa", ink: "#472139", accent: "#A32E66", bg: "#FFF3F8", muted: "#735568", border: "#EACCDD", tint: "#FBE1EE" },
  azul: { name: "Azul", ink: "#163453", accent: "#185DB1", bg: "#F0F6FF", muted: "#4E647F", border: "#CBDCF2", tint: "#DFECFF" },
  violeta: { name: "Violeta", ink: "#352449", accent: "#6841A6", bg: "#F7F2FF", muted: "#665677", border: "#DDD0EF", tint: "#EDE3FC" },
  arena: { name: "Arena", ink: "#422B20", accent: "#86502E", bg: "#FBF4EA", muted: "#705A4B", border: "#E6D5C2", tint: "#F3E5D2" },
};

type Palette = keyof typeof palettes;
const location = FS.documentDirectory ? FS.documentDirectory + "palette.txt" : null;
const Theme = createContext({
  palette: "verde" as Palette,
  setPalette: async (_palette: Palette): Promise<void> => {},
});

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [palette, setCurrent] = useState<Palette>("verde");
  useEffect(() => {
    let active = true;
    if (location) {
      FS.readAsStringAsync(location).then((value) => {
        if (active && Object.hasOwn(palettes, value)) setCurrent(value as Palette);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, []);
  async function setPalette(value: Palette) {
    if (location) await FS.writeAsStringAsync(location, value);
    setCurrent(value);
  }
  return <Theme.Provider value={{ palette, setPalette }}>{children}</Theme.Provider>;
}

export function useTheme() {
  const { palette, setPalette } = useContext(Theme);
  return { palette, setPalette, colors: palettes[palette] };
}

export type PaletteColors = (typeof palettes)[Palette];
