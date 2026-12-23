import { useState } from "react";
import { Image, Pressable, ScrollView, Text, View } from "react-native";
import { Button, useUi } from "./ui";

export function ProductGallery({ uris, onShare, shareDisabled }: {
  uris: string[];
  onShare?: (uri: string) => void;
  shareDisabled?: boolean;
}) {
  const { styles } = useUi();
  const [selection, setSelection] = useState<string | null>(null);
  if (!uris.length) return null;
  const shown = selection && uris.includes(selection) ? selection : uris[0];
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.label}>Fotos adicionales</Text>
      <Image source={{ uri: shown }} style={{ width: "100%", height: 180 }}
        resizeMode="contain" accessibilityLabel="Foto adicional seleccionada" />
      {uris.length > 1 && (
        <ScrollView horizontal contentContainerStyle={{ gap: 8 }}>
          {uris.map((uri, index) => (
            <Pressable key={uri} accessibilityRole="button"
              accessibilityLabel={`Ver foto adicional ${index + 1}`}
              accessibilityState={{ selected: shown === uri }}
              onPress={() => setSelection(uri)}>
              <Image source={{ uri }} style={{ width: 60, height: 60, opacity: shown === uri ? 1 : 0.65 }}
                resizeMode="contain" />
            </Pressable>
          ))}
        </ScrollView>
      )}
      {onShare && (
        <Button title="Compartir esta foto" secondary
          onPress={() => onShare(shown)} disabled={shareDisabled} />
      )}
    </View>
  );
}
