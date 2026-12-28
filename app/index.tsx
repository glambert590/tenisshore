import { useCallback, useMemo, useState } from "react";
import { listenBrandReview } from "../src/services/brandReview";
import {
  BackHandler,
  FlatList,
  Keyboard,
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
import { AppDrawer, MenuControl } from "../src/components/AppDrawer";
import { BrandMark } from "../src/components/BrandMark";
import { CatalogCard } from "../src/components/CatalogCard";
import { Button, PageHeader, Screen, useUi, reportError, confirm } from "../src/components/ui";

export default function CatalogScreen() {
  const { colors } = useUi();
  const home = useMemo(() => makeHome(colors), [colors]);
  const [menu, setMenu] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  function open(path: "/product" | "/imports" | "/settings" | "/invoices") {
    setMenu(false);
    router.push(path);
  }
  const repo = useCatalog();
  const { width, fontScale } = useWindowDimensions();
  const columns = width < 350 || fontScale >= 1.4 ? 1 : 2;
  const cardWidth = (width - 36 - (columns - 1) * 12) / columns;
  const [products, setProducts] = useState<Product[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [code, setCode] = useState(""),
    [brand, setBrand] = useState(""),
    [size, setSize] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const leaveSelection = useCallback(() => {
    setSelecting(false);
    setSelected(new Set());
  }, []);
  useFocusEffect(useCallback(() => {
    if (!selecting) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (!deleting) leaveSelection();
      return true;
    });
    return () => back.remove();
  }, [selecting, deleting, leaveSelection]));
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let revision = 0;
      function refresh() {
        const request = ++revision;
        Promise.all([repo.list(), repo.listDrafts()])
          .then(([models, drafts]) => {
            if (active && revision === request) {
              setProducts(models);
              setPendingCount(drafts.length);
            }
          })
          .catch(reportError);
      }
      refresh();
      const unsubscribe = listenBrandReview(repo, refresh);
      return () => {
        active = false;
        unsubscribe();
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
    .filter((p) => selected.has(productKey(p.code, p.brand, p.variant)))
    .map((p) => productKey(p.code, p.brand, p.variant));
  const allSelected =
    visible.length > 0 && selectedCodes.length === visible.length;
  const activeFilters = [size.trim() && `Talla ${size.trim()}`, brand].filter(Boolean);
  const hasFilters = !!(code || brand || size);
  function clearFilters() {
    setCode("");
    setBrand("");
    setSize("");
    leaveSelection();
  }
  function toggle(value: string) {
    setSelected((old) => {
      const next = new Set(old);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  }
  async function deleteSelection() {
    const keys = selectedCodes;
    if (!keys.length || deleting) return;
    setDeleting(true);
    try {
      if (!(await confirm("Eliminar productos", `¿Estás seguro de que quieres eliminar ${keys.length} ${keys.length === 1 ? "producto" : "productos"} del catálogo?`))) return;
      await repo.deleteProducts(keys);
      const deleted = new Set(keys);
      setProducts((old) => old.filter((product) => !deleted.has(productKey(product.code, product.brand, product.variant))));
      leaveSelection();
    } catch (error) {
      reportError(error);
    } finally {
      setDeleting(false);
    }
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
        <MenuControl onPress={() => setMenu(true)} />
        <BrandMark />
      </SafeAreaView>
      <AppDrawer visible={menu} pendingCount={pendingCount} current="/" onClose={() => setMenu(false)} />
      <FlatList
        key={columns}
        numColumns={columns}
        data={visible}
        keyExtractor={(p) => productKey(p.code, p.brand, p.variant)}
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
            <PageHeader title="Catálogo" compact />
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
              <Pressable accessibilityRole="button" accessibilityLabel="Filtros"
                accessibilityState={{ expanded: filtersOpen }}
                accessibilityHint={activeFilters.length ? activeFilters.join(", ") : undefined}
                onPress={() => setFiltersOpen((open) => !open)}
                android_ripple={{ color: colors.border }}
                style={[home.filterButton, (filtersOpen || activeFilters.length > 0) && { backgroundColor: colors.tint }]}>
                <View style={home.filterIcon} importantForAccessibility="no-hide-descendants">
                  {[22, 15, 8].map((width) => (
                    <View key={width} style={{ width, height: 2, borderRadius: 1, backgroundColor: colors.accent }} />
                  ))}
                </View>
                {activeFilters.length > 0 && (
                  <Text style={home.filterCount}>{activeFilters.length}</Text>
                )}
              </Pressable>
            </View>
            {filtersOpen && (
              <View style={home.filterPanel}>
                <Text style={home.filterLabel}>Talla</Text>
                <TextInput
                  accessibilityLabel="Talla exacta"
                  placeholder="Ej. 37.5"
                  placeholderTextColor={colors.muted}
                  style={home.input}
                  value={size}
                  keyboardType="decimal-pad"
                  returnKeyType="done"
                  onSubmitEditing={Keyboard.dismiss}
                  onChangeText={(value) => {
                    setSize(value);
                    setSelected(new Set());
                  }}
                />
                {invalidSize && (
                  <Text accessibilityRole="alert" style={home.warning}>
                    Introduce una talla entera o media talla, por ejemplo 37.5.
                  </Text>
                )}
                <Text style={home.filterLabel}>Marca</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}
                  contentContainerStyle={home.brands}>
                  {["", ...brands].map((b) => (
                    <Pressable key={b || "all"} accessibilityRole="button"
                      accessibilityState={{ selected: brand === b }}
                      onPress={() => {
                        setBrand(b);
                        setSelected(new Set());
                      }}
                      style={[home.brand, brand === b && home.activeBrand]}>
                      <Text style={[home.brandText, brand === b && { color: "white" }]}>
                        {b || "Todas las marcas"}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            )}
            {!filtersOpen && activeFilters.length > 0 && (
              <Text style={invalidSize ? home.warning : home.activeFilters}>
                {invalidSize ? "Revisa la talla en Filtros." : activeFilters.join(" · ")}
              </Text>
            )}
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
              {selecting && visible.length > 0 && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setSelected(
                      allSelected
                        ? new Set()
                        : new Set(visible.map((p) => productKey(p.code, p.brand, p.variant))),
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
            selecting={selecting}
            selected={selected.has(productKey(item.code, item.brand, item.variant))}
            width={cardWidth}
            onOpen={() => {
              const key = productKey(item.code, item.brand, item.variant);
              if (selecting) {
                if (!deleting) toggle(key);
              } else {
                router.push({ pathname: "/product", params: { code: item.code, identity: key } });
              }
            }}
            onLongPress={() => {
              setSelecting(true);
              setSelected(new Set([productKey(item.code, item.brand, item.variant)]));
            }}
            onShare={() => share([productKey(item.code, item.brand, item.variant)])}
          />
        )}
      />
      {!selecting && (
        <Pressable accessibilityRole="button" accessibilityLabel="Agregar producto"
          style={home.fab} onPress={() => open("/product")}>
          <Text className="text-[38px] font-medium leading-[42px] text-white">+</Text>
        </Pressable>
      )}
      {selecting && (
        <View style={home.selectionBar}>
          <View style={home.resultsRow}>
            <Text style={home.resultCount} accessibilityLiveRegion="polite">{selectedCodes.length} seleccionados</Text>
            <Pressable accessibilityRole="button" onPress={leaveSelection} disabled={deleting} style={home.clearSelection}>
              <Text style={home.textAction}>Salir de selección</Text>
            </Pressable>
          </View>
          <View style={home.selectionActions}>
            <View style={{ flex: 1 }}>
              <Button title="Compartir por WhatsApp" onPress={() => share(selectedCodes)}
                disabled={!selectedCodes.length || deleting} />
            </View>
            <Button title="Eliminar" onPress={deleteSelection} destructive
              disabled={!selectedCodes.length || deleting} />
          </View>
        </View>
      )}
    </Screen>
  );
}

const makeHome = (colors: PaletteColors) => StyleSheet.create({
  list: { padding: 18, gap: 12, paddingBottom: 96 },
  header: { gap: 12, paddingBottom: 6 },
  toolbar: { flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingBottom: 2, gap: 4 },
  fab: { position: "absolute", right: 20, bottom: 20, width: 60, height: 60, borderRadius: 30, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", elevation: 9, shadowColor: colors.ink, shadowOpacity: 0.26, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, zIndex: 1 },
  filterButton: {
    minWidth: 50, height: 48, borderRadius: 13, borderWidth: 1, borderColor: colors.border,
    backgroundColor: "white", justifyContent: "center", alignItems: "center",
  },
  filterIcon: { alignItems: "center", gap: 4 },
  filterCount: {
    position: "absolute", right: 2, top: 2, backgroundColor: colors.accent, color: "white",
    borderRadius: 9, paddingHorizontal: 4, fontSize: 10, fontWeight: "700",
  },
  filterPanel: {
    padding: 12, gap: 8, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.bg, borderRadius: 16,
  },
  filterLabel: { color: colors.ink, fontSize: 13, fontWeight: "700" },
  activeFilters: { color: colors.accent, fontSize: 13, fontWeight: "700" },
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
  selectionActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  selectionBar: {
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
