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
  masthead: {
    backgroundColor: colors.ink, overflow: "hidden",
    borderRadius: 24, padding: 22, gap: 8,
  },
  mastheadRing: {
    position: "absolute", top: -65, right: -70, width: 215, height: 215,
    borderRadius: 108, borderWidth: 26, borderColor: "#FFFFFF18",
  },
  mastheadTitle: { color: "white", fontSize: 30, letterSpacing: -0.9, fontWeight: "800" },
  mastheadDetail: { color: "#FFFFFFD9", fontSize: 14, lineHeight: 21 },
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
export function PageHeader({ title, detail }: { title: string; detail?: string }) {
  const { styles } = useUi();
  return (
    <View style={styles.masthead}>
      <View pointerEvents="none" style={styles.mastheadRing} />
      <Text accessibilityRole="header" style={styles.mastheadTitle}>{title}</Text>
      {detail && <Text style={styles.mastheadDetail}>{detail}</Text>}
    </View>
  );
}

export function Panel({ title, children }: { title: string; children: ReactNode }) {
  const { styles } = useUi();
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text>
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
      style={({ pressed }) => ({
        backgroundColor: destructive ? "#FFF0F2" : secondary ? colors.tint : accent,
        borderWidth: 1,
        borderColor: destructive ? "#F0C9D0" : secondary ? colors.border : accent,
        padding: 13,
        borderRadius: 14,
        minHeight: 48,
        opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
      })}
    >
      <Text
        style={{
          color: secondary || destructive ? accent : "white",
          fontSize: 15,
          fontWeight: "600",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
    </Pressable>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { styles } = useUi();
  return (
    <View style={{ gap: 5 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor="#738279"
        style={styles.input}
        autoCorrect={false}
        {...props}
      />
    </View>
  );
}
export function reportError(error: unknown) {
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
