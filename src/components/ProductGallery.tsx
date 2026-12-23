import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { Button, useUi } from "./ui";

export function ProductGallery({ uris, onShare, shareDisabled, title = "Fotos adicionales", onPhotoOptions }: {
  uris: string[];
  onShare?: (uri: string) => void;
  shareDisabled?: boolean;
  title?: string;
  onPhotoOptions?: (uri: string) => void;
}) {
  const { styles, colors } = useUi();
  const [selection, setSelection] = useState<string | null>(null);
  if (!uris.length) return null;
  const shown = selection && uris.includes(selection) ? selection : uris[0];
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>{title}</Text>
      <Image source={{ uri: shown }} style={{ width: "100%", aspectRatio: 1.16, borderRadius: 16, backgroundColor: colors.tint }}
        resizeMode="contain" accessibilityLabel="Foto adicional seleccionada" />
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
              <Image source={{ uri }} style={{ width: 60, height: 60, opacity: shown === uri ? 1 : 0.65 }}
                resizeMode="contain" />
            </Pressable>
          ))}
        </ScrollView>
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
