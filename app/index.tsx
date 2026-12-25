import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  FlatList,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { PaletteColors } from "../src/components/Theme";
import { router, useFocusEffect } from "expo-router";
import { useCatalog } from "../src/data/context";
import type { Product } from "../src/domain/types";
import { filterProducts, productKey } from "../src/domain/catalog";
import { CatalogCard } from "../src/components/CatalogCard";
import { Button, PageHeader, Screen, useUi, reportError } from "../src/components/ui";

export default function CatalogScreen() {
  const { colors } = useUi();
  const home = useMemo(() => makeHome(colors), [colors]);
  const [menu, setMenu] = useState(false);
  function open(path: "/product" | "/imports" | "/settings" | "/invoices") {
    setMenu(false);
    router.push(path);
  }
  const repo = useCatalog();
  const { width, fontScale } = useWindowDimensions();
  const [drawerProgress] = useState(() => new Animated.Value(0));
  const [reduceMotion, setReduceMotion] = useState(true);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(enabled);
    }).catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => { active = false; subscription.remove(); };
  }, []);
  useEffect(() => {
    if (!menu || reduceMotion) {
      drawerProgress.setValue(menu ? 1 : 0);
      return;
    }
    const slide = Animated.timing(drawerProgress, {
      toValue: 1,
      duration: 230,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    slide.start();
    return () => slide.stop();
  }, [drawerProgress, menu, reduceMotion]);
  const drawerWidth = Math.min(width * 0.82, 360);
  const columns = width < 350 || fontScale >= 1.4 ? 1 : 2;
  const cardWidth = (width - 36 - (columns - 1) * 12) / columns;
  const [products, setProducts] = useState<Product[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [code, setCode] = useState(""),
    [brand, setBrand] = useState(""),
    [size, setSize] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  useFocusEffect(
    useCallback(() => {
      let active = true;
      Promise.all([repo.list(), repo.listDrafts()])
        .then(([models, drafts]) => {
          if (active) {
            setProducts(models);
            setPendingCount(drafts.length);
          }
        })
        .catch(reportError);
      return () => {
        active = false;
      };
    }, [repo]),
  );
  const sizeNumber = size.trim() ? Number(size.replace(",", ".")) : undefined;
  const invalidSize =
    sizeNumber !== undefined &&
    (!Number.isFinite(sizeNumber) ||
      sizeNumber <= 0 ||
      !Number.isInteger(sizeNumber * 2));
  const visible = useMemo(
    () =>
      invalidSize
        ? []
        : filterProducts(products, { code, brand, size: sizeNumber }),
    [products, code, brand, sizeNumber, invalidSize],
  );
  const brands = [
    ...new Set(products.map((p) => p.brand).filter((b): b is string => !!b)),
  ].sort();
  const selectedCodes = visible
    .filter((p) => selected.has(productKey(p.code, p.brand)))
    .map((p) => productKey(p.code, p.brand));
  const allSelected =
    visible.length > 0 && selectedCodes.length === visible.length;
  const hasFilters = !!(code || brand || size);
  function clearFilters() {
    setCode("");
    setBrand("");
    setSize("");
    setSelected(new Set());
  }
  function toggle(value: string) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }
  function share(codes: string[]) {
    router.push({
      pathname: "/share",
      params: { codes: JSON.stringify(codes) },
    });
  }
  return (
    <Screen scroll={false}>
      <SafeAreaView edges={["top"]} style={home.toolbar}>
        <Pressable accessibilityRole="button" accessibilityLabel="Abrir menú"
          onPress={() => setMenu(true)} style={home.menuButton}>
          <Text style={home.menuIcon}>☰</Text>
        </Pressable>
        <Text accessibilityRole="header" style={home.wordmark}>Tenisshore</Text>
      </SafeAreaView>
      <Modal visible={menu} transparent animationType="none"
        onRequestClose={() => setMenu(false)}>
        <View style={home.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setMenu(false)}
            accessibilityRole="button" accessibilityLabel="Cerrar menú" />
          <Animated.View style={[home.drawer, { width: drawerWidth, transform: [{
            translateX: drawerProgress.interpolate({ inputRange: [0, 1], outputRange: [-drawerWidth, 0] }),
          }] }]}>
            <SafeAreaView style={home.drawerContents} accessibilityViewIsModal>
              <View style={home.drawerHeader}>
                <Text style={home.title}>Tenisshore</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Cerrar menú lateral"
                  onPress={() => setMenu(false)} style={home.menuButton}>
                  <Text style={home.menuIcon}>×</Text>
                </Pressable>
              </View>
              <ScrollView contentContainerStyle={home.menuItems}>
                <Pressable accessibilityRole="button" onPress={() => open("/product")}
                  accessibilityLabel="Agregar producto"
                  android_ripple={{ color: "#FFFFFF30" }}
                  className="flex-row items-center gap-3 overflow-hidden rounded-2xl px-4 py-3"
                  style={{ backgroundColor: colors.accent }}>
                  <Text className="text-2xl font-bold text-white">+</Text>
                  <Text className="flex-shrink text-base font-bold text-white">Agregar producto</Text>
                </Pressable>
                <View className="gap-1 rounded-2xl border bg-white p-2" style={{ borderColor: colors.border }}>
                  {([
                    { label: "Importar fichas y tablas", icon: "↓", route: "/imports" },
                    { label: "Por revisar", icon: "◷", route: "/imports", count: pendingCount },
                    { label: "Facturas", icon: "▤", route: "/invoices" },
                    { label: "Ajustes", icon: "⚙", route: "/settings" },
                  ] as const).map((item) => (
                    <Pressable key={item.label} accessibilityRole="button"
                      accessibilityLabel={"count" in item ? `Revisar pendientes (${item.count})` : item.label}
                      className="min-h-14 flex-row items-center gap-3 overflow-hidden rounded-xl px-2 py-2"
                      android_ripple={{ color: colors.tint }}
                      onPress={() => open(item.route)}>
                      <View className="h-9 w-9 items-center justify-center rounded-xl"
                        style={{ backgroundColor: colors.tint }}>
                        <Text className="text-lg font-bold" style={{ color: colors.accent }}>{item.icon}</Text>
                      </View>
                      <Text className="flex-1 text-sm font-bold" style={{ color: colors.ink }}>{item.label}</Text>
                      {"count" in item ? (
                        <Text className="rounded-full px-2.5 py-1 text-sm font-bold"
                          style={{ backgroundColor: colors.tint, color: colors.accent }}>{item.count}</Text>
                      ) : (
                        <Text className="text-lg" style={{ color: colors.muted }}>›</Text>
                      )}
                    </Pressable>
                  ))}
                </View>
              </ScrollView>
            </SafeAreaView>
          </Animated.View>
        </View>
      </Modal>
      <FlatList
        key={columns}
        numColumns={columns}
        data={visible}
        keyExtractor={(p) => productKey(p.code, p.brand)}
        style={{ flex: 1 }}
        contentContainerStyle={home.list}
        columnWrapperStyle={columns > 1 ? { gap: 12 } : undefined}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListHeaderComponent={
          <View style={home.header}>
            <PageHeader title="Catálogo" />
            <View style={home.searchRow}>
              <TextInput
                accessibilityLabel="Buscar por código"
                placeholder="Buscar por código"
                placeholderTextColor={colors.muted}
                style={[home.input, { flex: 1 }]}
                value={code}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="done"
                onSubmitEditing={Keyboard.dismiss}
                onChangeText={(value) => {
                  setCode(value);
                  setSelected(new Set());
                }}
              />
              <TextInput
                accessibilityLabel="Talla exacta"
                placeholder="Talla"
                placeholderTextColor={colors.muted}
                style={[home.input, { width: 90 }]}
                value={size}
                keyboardType="decimal-pad"
                returnKeyType="done"
                onSubmitEditing={Keyboard.dismiss}
                onChangeText={(value) => {
                  setSize(value);
                  setSelected(new Set());
                }}
              />
            </View>
            {invalidSize && (
              <Text accessibilityRole="alert" style={home.warning}>
                Introduce una talla entera o media talla, por ejemplo 37.5.
              </Text>
            )}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={home.brands}
            >
              {["", ...brands].map((b) => (
                <Pressable
                  key={b || "all"}
                  accessibilityRole="button"
                  accessibilityState={{ selected: brand === b }}
                  onPress={() => {
                    setBrand(b);
                    setSelected(new Set());
                  }}
                  style={[home.brand, brand === b && home.activeBrand]}
                >
                  <Text
                    style={[home.brandText, brand === b && { color: "white" }]}
                  >
                    {b || "Todas las marcas"}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
            <View style={home.resultsRow}>
              <Text style={home.resultCount}>{visible.length} modelos</Text>
              {hasFilters && (
                <Pressable
                  accessibilityRole="button"
                  onPress={clearFilters}
                  style={home.textTarget}
                >
                  <Text style={home.textAction}>Limpiar filtros</Text>
                </Pressable>
              )}
              {visible.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setSelected(
                      allSelected
                        ? new Set()
                        : new Set(visible.map((p) => productKey(p.code, p.brand))),
                    )
                  }
                  style={home.textTarget}
                >
                  <Text style={home.textAction}>
                    {allSelected ? "Quitar selección" : "Seleccionar todos"}
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        }
        ListEmptyComponent={
          <View style={home.empty}>
            <Text style={home.emptyTitle}>
              {products.length
                ? "No encontramos modelos"
                : "Tu catálogo empieza aquí"}
            </Text>
            <Text style={home.emptyText}>
              {products.length
                ? "Prueba otra marca o talla, o limpia los filtros."
                : "Toca + para agregar tu primer producto."}
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <CatalogCard
            product={item}
            selected={selected.has(productKey(item.code, item.brand))}
            width={cardWidth}
            onOpen={() =>
              router.push({ pathname: "/product", params: { code: item.code, identity: productKey(item.code, item.brand) } })
            }
            onSelect={() => toggle(productKey(item.code, item.brand))}
            onShare={() => share([productKey(item.code, item.brand)])}
          />
        )}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Agregar producto"
        style={[home.fab, selectedCodes.length > 0 && { bottom: 84 }]}
        onPress={() => open("/product")}>
        <Text className="text-[38px] font-medium leading-[42px] text-white">+</Text>
      </Pressable>
      {selectedCodes.length > 0 && (
        <View style={home.selectionBar}>
          <View style={{ flex: 1 }}>
            <Button
              title={`Compartir ${selectedCodes.length} por WhatsApp`}
              onPress={() => share(selectedCodes)}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Quitar selección"
            onPress={() => setSelected(new Set())}
            style={home.clearSelection}
          >
            <Text style={home.textAction}>Quitar</Text>
          </Pressable>
        </View>
      )}
    </Screen>
  );
}

const makeHome = (colors: PaletteColors) => StyleSheet.create({
  list: { padding: 18, gap: 12, paddingBottom: 96 },
  header: { gap: 12, paddingBottom: 6 },
  toolbar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingBottom: 8, gap: 9 },
  wordmark: { fontSize: 31, fontWeight: "900", letterSpacing: -1.25, color: colors.ink },
  title: { fontSize: 25, fontWeight: "700", color: colors.ink },
  menuButton: { width: 48, height: 48, backgroundColor: colors.tint, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  menuIcon: { fontSize: 25, color: colors.ink },
  overlay: { flex: 1, backgroundColor: "#14203177" },
  drawer: {
    flex: 1, backgroundColor: colors.bg, elevation: 14,
    borderTopRightRadius: 26, borderBottomRightRadius: 26,
    shadowColor: colors.ink, shadowOpacity: 0.24, shadowRadius: 14,
    shadowOffset: { width: 6, height: 0 },
  },
  drawerContents: { flex: 1, overflow: "hidden", borderTopRightRadius: 26, borderBottomRightRadius: 26 },
  drawerHeader: { paddingHorizontal: 18, paddingVertical: 12, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  menuItems: { padding: 18, gap: 12 },
  fab: { position: "absolute", right: 20, bottom: 20, width: 60, height: 60, borderRadius: 30, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", elevation: 9, shadowColor: colors.ink, shadowOpacity: 0.26, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, zIndex: 1 },
  searchRow: { flexDirection: "row", gap: 10 },
  input: {
    height: 48,
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 13,
    paddingHorizontal: 13,
    fontSize: 15,
    color: colors.ink,
  },
  warning: { fontSize: 12, color: "#8A4B08" },
  brands: { gap: 8 },
  brand: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: "center",
    backgroundColor: "white",
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 22,
  },
  activeBrand: { backgroundColor: colors.accent, borderColor: colors.accent },
  brandText: { fontSize: 12, color: colors.ink, fontWeight: "500" },
  resultsRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    columnGap: 12,
  },
  resultCount: {
    fontSize: 14,
    fontWeight: "600",
    color: colors.ink,
    marginRight: "auto",
  },
  textTarget: { minHeight: 44, justifyContent: "center" },
  textAction: { color: colors.accent, fontSize: 12, fontWeight: "600" },
  empty: {
    padding: 24,
    backgroundColor: "white",
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
  },
  emptyTitle: { fontSize: 18, fontWeight: "600", color: colors.ink },
  emptyText: { fontSize: 14, lineHeight: 22, color: colors.muted },
  selectionBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "white",
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderColor: colors.border,
  },
  clearSelection: {
    minWidth: 48,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
});
