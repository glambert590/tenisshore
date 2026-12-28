import "../global.css";
import { BrandMark } from "../src/components/BrandMark";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { CatalogProvider } from "../src/data/context";
import { ThemeProvider, useTheme } from "../src/components/Theme";

import { installAppErrorLogging } from "../src/services/appDiagnostics";

installAppErrorLogging();

export default function Layout() {
  return <ThemeProvider><Navigation /></ThemeProvider>;
}

function Navigation() {
  const { colors } = useTheme();
  return (
    <CatalogProvider>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          animation: "slide_from_right",
          headerTitle: BrandMark,
          headerShadowVisible: false,
          headerTintColor: colors.ink,
          headerStyle: { backgroundColor: colors.bg },
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen
          name="product"
          options={{ title: "Ficha del producto" }}
        />
        <Stack.Screen name="invoices" options={{ title: "Facturas" }} />
        <Stack.Screen name="imports" options={{ title: "Importaciones" }} />
        <Stack.Screen
          name="settings"
          options={{ title: "Ajustes" }}
        />
        <Stack.Screen
          name="share"
          options={{ title: "Compartir por WhatsApp" }}
        />
      </Stack>
    </CatalogProvider>
  );
}
