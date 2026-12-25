import { useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, Animated, Easing, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { BrandMark } from "./BrandMark";
import { useTheme, type PaletteColors } from "./Theme";

export function MenuControl({ onPress, back = false, disabled = false }: {
  onPress: () => void;
  back?: boolean;
  disabled?: boolean;
}) {
  const { colors } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={back ? "Volver" : "Abrir menú"}
      disabled={disabled} onPress={onPress}
      className="mr-2 h-11 w-11 items-center justify-center rounded-xl"
      android_ripple={{ color: colors.border }}
      style={{ backgroundColor: colors.tint }}>
      <Text className="text-xl font-semibold" style={{ color: disabled ? colors.muted : colors.ink }}>
        {back ? "←" : "☰"}
      </Text>
    </Pressable>
  );
}

export function AppDrawer({ visible, pendingCount, onClose, current }: {
  visible: boolean;
  pendingCount: number;
  onClose: () => void;
  current: "/" | "/invoices";
}) {
  const { colors } = useTheme();
  const drawer = useMemo(() => makeDrawer(colors), [colors]);
  const { width } = useWindowDimensions();
  function open(path: "/" | "/product" | "/imports" | "/settings" | "/invoices") {
    onClose();
    if (path === current) return;
    if (path === "/" || path === "/invoices") router.navigate(path);
    else router.push(path);
  }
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
    if (!visible || reduceMotion) {
      drawerProgress.setValue(visible ? 1 : 0);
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
  }, [drawerProgress, visible, reduceMotion]);
  const drawerWidth = Math.min(width * 0.82, 360);
  return (
    <Modal visible={visible} transparent animationType="none"
        onRequestClose={() => onClose()}>
        <View style={drawer.overlay}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => onClose()}
            accessibilityRole="button" accessibilityLabel="Cerrar menú" />
          <Animated.View style={[drawer.drawer, { width: drawerWidth, transform: [{
            translateX: drawerProgress.interpolate({ inputRange: [0, 1], outputRange: [-drawerWidth, 0] }),
          }] }]}>
            <SafeAreaView style={drawer.drawerContents} accessibilityViewIsModal>
              <View style={drawer.drawerHeader}>
                <BrandMark />
                <Pressable accessibilityRole="button" accessibilityLabel="Cerrar menú lateral"
                  onPress={() => onClose()} style={drawer.menuButton}>
                  <Text style={drawer.menuIcon}>×</Text>
                </Pressable>
              </View>
              <ScrollView contentContainerStyle={drawer.menuItems}>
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
                    { label: "Catálogo", icon: "▦", route: "/" },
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
  );
}

const makeDrawer = (colors: PaletteColors) => StyleSheet.create({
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
});
