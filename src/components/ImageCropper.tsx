import { useRef, useState } from "react";
import {
  Image, Modal, StyleSheet, Text, View, useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { nativeApi } from "../../modules/tenisshore-native";
import { Button, reportError, useUi } from "./ui";

type Frame = { left: number; top: number; right: number; bottom: number };
type Drag = {
  frame: Frame;
  startX: number;
  startY: number;
  horizontal: "left" | "right" | null;
  vertical: "top" | "bottom" | null;
};

const full: Frame = { left: 0, top: 0, right: 1, bottom: 1 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function ImageCropper({ uri, width, height, onApply, onCancel }: {
  uri: string;
  width: number;
  height: number;
  onApply: (uri: string) => Promise<void>;
  onCancel: () => void;
}) {
  const { styles, colors } = useUi();
  const screen = useWindowDimensions();
  const [frame, setFrame] = useState<Frame>(full);
  const [busy, setBusy] = useState(false);
  const drag = useRef<Drag | null>(null);
  const aspect = Math.max(1, width) / Math.max(1, height);
  const previewWidth = Math.min(Math.max(1, screen.width - 32), Math.max(1, screen.height - 220) * aspect);
  const previewHeight = previewWidth / aspect;

  function start(event: GestureResponderEvent) {
    const { locationX, locationY, pageX, pageY } = event.nativeEvent;
    const left = frame.left * previewWidth;
    const right = frame.right * previewWidth;
    const top = frame.top * previewHeight;
    const bottom = frame.bottom * previewHeight;
    const slop = 24;
    if (locationX < left - slop || locationX > right + slop ||
        locationY < top - slop || locationY > bottom + slop) return;
    const fromLeft = Math.abs(locationX - left);
    const fromRight = Math.abs(locationX - right);
    const fromTop = Math.abs(locationY - top);
    const fromBottom = Math.abs(locationY - bottom);
    drag.current = {
      frame, startX: pageX, startY: pageY,
      horizontal: Math.min(fromLeft, fromRight) <= slop ? (fromLeft <= fromRight ? "left" : "right") : null,
      vertical: Math.min(fromTop, fromBottom) <= slop ? (fromTop <= fromBottom ? "top" : "bottom") : null,
    };
  }

  function move(event: GestureResponderEvent) {
    const gesture = drag.current;
    if (!gesture) return;
    const { frame: old, horizontal, vertical, startX, startY } = gesture;
    const dx = (event.nativeEvent.pageX - startX) / previewWidth;
    const dy = (event.nativeEvent.pageY - startY) / previewHeight;
    if (!horizontal && !vertical) {
      const x = clamp(dx, -old.left, 1 - old.right);
      const y = clamp(dy, -old.top, 1 - old.bottom);
      setFrame({ left: old.left + x, right: old.right + x, top: old.top + y, bottom: old.bottom + y });
      return;
    }
    const minWidth = Math.min(1, Math.max(0.04, 44 / previewWidth, 32 / Math.max(1, width)));
    const minHeight = Math.min(1, Math.max(0.04, 44 / previewHeight, 32 / Math.max(1, height)));
    setFrame({
      left: horizontal === "left" ? clamp(old.left + dx, 0, old.right - minWidth) : old.left,
      right: horizontal === "right" ? clamp(old.right + dx, old.left + minWidth, 1) : old.right,
      top: vertical === "top" ? clamp(old.top + dy, 0, old.bottom - minHeight) : old.top,
      bottom: vertical === "bottom" ? clamp(old.bottom + dy, old.top + minHeight, 1) : old.bottom,
    });
  }

  async function apply() {
    setBusy(true);
    try {
      const { left, top, right, bottom } = frame;
      const result = await nativeApi().rectify(uri, [left, top, right, top, right, bottom, left, bottom]);
      await onApply(result.uri);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }

  const selectionWidth = (frame.right - frame.left) * previewWidth;
  const selectionHeight = (frame.bottom - frame.top) * previewHeight;
  return (
    <Modal visible animationType="slide" onRequestClose={() => { if (!busy) onCancel(); }}>
      <SafeAreaView style={[cropStyles.screen, { backgroundColor: colors.bg }]}>
        <View style={cropStyles.header}>
          <Text style={styles.title}>Recortar imagen</Text>
          <Text style={styles.note}>Arrastra el marco para moverlo. Ajusta el tamaño desde los bordes o las esquinas.</Text>
        </View>
        <View
          accessibilityLabel="Marco de recorte"
          style={{ width: previewWidth, height: previewHeight }}
          onStartShouldSetResponder={() => !busy}
          onResponderGrant={start}
          onResponderMove={move}
          onResponderRelease={() => { drag.current = null; }}
          onResponderTerminate={() => { drag.current = null; }}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="stretch" />
            <View style={[cropStyles.shade, { top: 0, left: 0, right: 0, height: frame.top * previewHeight }]} />
            <View style={[cropStyles.shade, { bottom: 0, left: 0, right: 0, height: (1 - frame.bottom) * previewHeight }]} />
            <View style={[cropStyles.shade, { top: frame.top * previewHeight, left: 0, width: frame.left * previewWidth, height: selectionHeight }]} />
            <View style={[cropStyles.shade, { top: frame.top * previewHeight, right: 0, width: (1 - frame.right) * previewWidth, height: selectionHeight }]} />
            <View style={[cropStyles.frame, {
              left: frame.left * previewWidth, top: frame.top * previewHeight,
              width: selectionWidth, height: selectionHeight,
            }]}>
              {[1 / 3, 2 / 3].map((fraction) => (
                <View key={fraction} style={StyleSheet.absoluteFill}>
                  <View style={[cropStyles.grid, { left: selectionWidth * fraction, top: 0, bottom: 0, width: 1 }]} />
                  <View style={[cropStyles.grid, { top: selectionHeight * fraction, left: 0, right: 0, height: 1 }]} />
                </View>
              ))}
              <View style={[cropStyles.handle, { top: 0, left: 0 }]} />
              <View style={[cropStyles.handle, { top: 0, right: 0 }]} />
              <View style={[cropStyles.handle, { bottom: 0, left: 0 }]} />
              <View style={[cropStyles.handle, { bottom: 0, right: 0 }]} />
            </View>
          </View>
        </View>
        <View style={[styles.row, cropStyles.actions]}>
          <Button title="Cancelar" secondary onPress={onCancel} disabled={busy} />
          <Button title="Restablecer" secondary onPress={() => setFrame(full)} disabled={busy} />
          <Button title={busy ? "Recortando…" : "Aplicar"} onPress={apply} disabled={busy} />
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const cropStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#F4F6F1", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  header: { alignSelf: "stretch", gap: 6 },
  actions: { alignSelf: "stretch", justifyContent: "center" },
  shade: { position: "absolute", backgroundColor: "#0009" },
  frame: { position: "absolute", borderColor: "#FFF", borderWidth: 1 },
  grid: { position: "absolute", backgroundColor: "#FFFFFF70" },
  handle: { position: "absolute", width: 12, height: 12, borderRadius: 6, backgroundColor: "#FFF" },
});
