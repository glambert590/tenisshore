import { useMemo, type ReactNode } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { logAppError } from "../services/appDiagnostics";
import { useTheme, type PaletteColors } from "./Theme";

const makeStyles = (colors: PaletteColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  backdrop: { ...StyleSheet.absoluteFillObject, overflow: "hidden" },
  backdropTop: {
    position: "absolute", top: -155, right: -130, width: 380, height: 380,
    borderRadius: 190, backgroundColor: colors.tint, opacity: 0.65,
  },
  backdropBottom: {
    position: "absolute", bottom: -190, left: -170, width: 420, height: 420,
    borderRadius: 210, borderWidth: 34, borderColor: colors.tint, opacity: 0.55,
  },
  body: { padding: 18, gap: 18, paddingBottom: 48 },
  title: { fontSize: 32, letterSpacing: -1.1, fontWeight: "800", color: colors.ink },
  subtitle: { fontSize: 16, color: colors.muted, lineHeight: 23 },
  label: { fontSize: 14, fontWeight: "600", color: colors.ink },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.bg,
    borderRadius: 14,
    padding: 13,
    color: colors.ink,
    minHeight: 48,
    fontSize: 16,
  },
  row: {
    flexDirection: "row",
    gap: 10,
    alignItems: "center",
    flexWrap: "wrap",
  },
  card: {
    backgroundColor: "white",
    padding: 16,
    gap: 13,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sectionTitle: { fontSize: 19, fontWeight: "700", letterSpacing: -0.35, color: colors.ink },
  note: { fontSize: 13, lineHeight: 20, color: colors.muted },
});
export function useUi() {
  const { colors } = useTheme();
  return { colors, styles: useMemo(() => makeStyles(colors), [colors]) };
}
export function Screen({
  children,
  scroll = true,
}: {
  children: ReactNode;
  scroll?: boolean;
}) {
  const { styles } = useUi();
  return (
    <SafeAreaView style={styles.screen} edges={["bottom", "left", "right"]}>
      <View pointerEvents="none" importantForAccessibility="no-hide-descendants" style={styles.backdrop}>
        <View style={styles.backdropTop} />
        <View style={styles.backdropBottom} />
      </View>
      {scroll ? (
        <ScrollView
          contentContainerStyle={styles.body}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      ) : (
        children
      )}
    </SafeAreaView>
  );
}
export function PageHeader({ title, detail, compact = false }: { title: string; detail?: string; compact?: boolean }) {
  const { colors } = useUi();
  if (compact) {
    return (
      <View className="gap-1 border-b pb-3" style={{ borderColor: colors.border }}>
        <Text accessibilityRole="header" className="text-[25px] font-extrabold tracking-tight" style={{ color: colors.ink }}>{title}</Text>
        {detail && <Text className="text-sm leading-5" style={{ color: colors.muted }}>{detail}</Text>}
      </View>
    );
  }
  return (
    <View className="relative min-h-28 justify-center gap-2 overflow-hidden rounded-[28px] px-6 py-5"
      style={{ backgroundColor: colors.ink }}>
      <View pointerEvents="none"
        className="absolute -right-12 -top-20 h-56 w-56 rotate-12 rounded-[48px] border-[24px] border-white/10" />
      <View pointerEvents="none"
        className="absolute -bottom-20 -right-12 h-44 w-44 rotate-12 rounded-[40px] opacity-40"
        style={{ backgroundColor: colors.accent }} />
      <Text accessibilityRole="header" className="text-3xl font-black tracking-tight text-white">{title}</Text>
      {detail && <Text className="text-sm leading-5 text-white/80">{detail}</Text>}
    </View>
  );
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const { colors, styles } = useUi();
  return (
    <View className="gap-4 rounded-[24px] border bg-white p-4" style={{ borderColor: colors.border }}>
      <View className="flex-row items-center gap-3">
        <View className="h-5 w-1 rounded-full" style={{ backgroundColor: colors.accent }} />
        <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

export function Button({
  title,
  onPress,
  disabled,
  secondary = false,
  destructive = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  destructive?: boolean;
}) {
  const { colors } = useUi();
  const accent = destructive ? "#A1263D" : colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: secondary || destructive ? "#00000016" : "#FFFFFF35" }}
      style={{
        minHeight: 48,
        justifyContent: "center",
        borderRadius: 16,
        borderWidth: 1,
        paddingHorizontal: 16,
        paddingVertical: 12,
        overflow: "hidden",
        backgroundColor: disabled ? colors.bg : destructive ? "#FFF0F2" : secondary ? colors.tint : accent,
        borderColor: disabled ? colors.border : destructive ? "#F0C9D0" : secondary ? colors.border : accent,
      }}
    >
      <Text className="text-center text-[15px] font-bold"
        style={{ color: disabled ? colors.muted : secondary || destructive ? accent : "white" }}>
        {title}
      </Text>
    </Pressable>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { styles, colors } = useUi();
  return (
    <View className="gap-1.5">
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={styles.input}
        autoCorrect={false}
        {...props}
      />
    </View>
  );
}
export function reportError(error: unknown) {
  logAppError("action.error", error);
  Alert.alert(
    "No se pudo completar",
    error instanceof Error ? error.message : String(error),
  );
}
export function confirm(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: "Cancelar", onPress: () => resolve(false), style: "cancel" },
        { text: "Confirmar", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}
