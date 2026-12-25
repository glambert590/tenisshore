import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { PhotoViewer } from "./PhotoViewer";
import { Button, useUi } from "./ui";

export function ProductGallery({ uris, onShare, shareDisabled, title = "Fotos adicionales", onPhotoOptions, fullscreen = false, previews, onCrop, canCrop }: {
  uris: string[];
  previews?: ReadonlyMap<string, string>;
  canCrop?: (uri: string) => boolean;
  onCrop?: (uri: string) => void;
  onShare?: (uri: string) => void;
  shareDisabled?: boolean;
  title?: string;
  fullscreen?: boolean;
  onPhotoOptions?: (uri: string) => void;
}) {
  const { styles, colors } = useUi();
  const [selection, setSelection] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  if (!uris.length) return null;
  const shown = selection && uris.includes(selection) ? selection : uris[0];
  const preview = (
    <Image source={{ uri: previews?.get(shown) ?? shown }} className="aspect-[1.16] w-full rounded-3xl"
      style={{ backgroundColor: colors.tint }} resizeMode="contain"
      accessibilityLabel="Foto adicional seleccionada" />
  );
  return (
    <View className="gap-3">
      <Text style={styles.label}>{title}</Text>
      {fullscreen ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Abrir foto a pantalla completa"
          onPress={() => setExpanded(true)}>
          {preview}
          <Text className="absolute bottom-3 right-3 rounded-full bg-neutral-950/75 px-3 py-1.5 text-xs font-bold text-white">Ampliar</Text>
        </Pressable>
      ) : preview}
      {expanded && (
        <PhotoViewer uris={uris} initialIndex={uris.indexOf(shown)} onClose={() => setExpanded(false)} />
      )}
      {uris.length > 1 && (
        <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
          {uris.map((uri, index) => (
            <Pressable key={uri} accessibilityRole="button"
              accessibilityLabel={`Ver foto adicional ${index + 1}`}
              accessibilityState={{ selected: shown === uri }}
              onPress={() => setSelection(uri)}
              style={{ borderWidth: 2, borderRadius: 12, overflow: "hidden",
                borderColor: shown === uri ? colors.accent : colors.border,
                backgroundColor: colors.tint }}>
              <Image source={{ uri: previews?.get(uri) ?? uri }} style={{ width: 60, height: 60, opacity: shown === uri ? 1 : 0.65 }}
                resizeMode="contain" />
            </Pressable>
          ))}
        </ScrollView>
      )}
      {onCrop && (canCrop?.(shown) ?? true) && (
        <Button title="Recortar esta foto" secondary onPress={() => onCrop(shown)} disabled={shareDisabled} />
      )}
      {onPhotoOptions && (
        <Button title="Opciones de esta foto" secondary
          onPress={() => onPhotoOptions(shown)} disabled={shareDisabled} />
      )}
      {onShare && (
        <Button title="Compartir esta foto" secondary
          onPress={() => onShare(shown)} disabled={shareDisabled} />
      )}
    </View>
  );
}
