import { useState } from "react";
import { Alert, Linking, Pressable, Text, View } from "react-native";
import * as Picker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { palettes, useTheme } from "../src/components/Theme";
import config from "../app.json";
import { useCatalog } from "../src/data/context";
import { exportBackup, restoreBackup } from "../src/services/backup";
import {
  Button,
  Screen,
  confirm,
  reportError,
  useUi,
} from "../src/components/ui";
const releases = "https://github.com/glambert590/tenisshore/releases";
const version = config.expo.version;

function newerVersion(tag: string) {
  if (!/^v?\d+\.\d+\.\d+$/.test(tag)) return false;
  const current = version.split(".").map(Number);
  const next = tag.replace(/^v/, "").split(".").map(Number);
  const difference = next.map((part, index) => part - current[index]).find((part) => part !== 0);
  return (difference ?? 0) > 0;
}

export default function SettingsScreen() {
  const { styles, colors } = useUi();
  const { palette, setPalette } = useTheme();
  const repo = useCatalog();
  const [busy, setBusy] = useState(false);
  async function checkUpdate() {
    setBusy(true);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(
        "https://api.github.com/repos/glambert590/tenisshore/releases/latest",
        { signal: controller.signal },
      );
      if (response.status === 404) {
        Alert.alert("Actualizaciones", "Todavía no hay una versión pública disponible.");
        return;
      }
      if (!response.ok) throw new Error("No se pudo consultar GitHub.");
      const release: { tag_name: string; assets: { name: string }[] } = await response.json();
      if (!newerVersion(release.tag_name)) {
        Alert.alert("Actualizaciones", "Tu versión está al día.");
        return;
      }
      if (!release.assets.some((asset) => asset.name.endsWith(".apk"))) {
        Alert.alert("Actualizaciones", "La versión nueva aún no tiene un APK publicado.");
        return;
      }
      if (await confirm("Actualización disponible", `La versión ${release.tag_name} está lista. ¿Abrir la descarga?`)) {
        await Linking.openURL(`${releases}/tag/${release.tag_name}`);
      }
    } catch (error) {
      reportError(error);
    } finally {
      clearTimeout(timeout);
      setBusy(false);
    }
  }
  async function backup() {
    setBusy(true);
    try {
      const uri = await exportBackup(repo);
      if (!(await Sharing.isAvailableAsync()))
        throw new Error(
          "No hay una aplicación disponible para guardar o compartir la copia.",
        );
      await Sharing.shareAsync(uri, {
        mimeType: "application/zip",
        dialogTitle: "Guardar copia de Tenisshore",
      });
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function restore() {
    try {
      const result = await Picker.getDocumentAsync({
        type: [
          "application/zip",
          "application/x-zip-compressed",
          "application/octet-stream",
        ],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      if (
        !(await confirm(
          "Sustituir el catálogo",
          "La copia elegida sustituirá todos los modelos y descartará los borradores de importación. Exporta primero una copia del catálogo actual si quieres conservarlo.",
        ))
      )
        return;
      setBusy(true);
      const count = await restoreBackup(repo, result.assets[0].uri);
      Alert.alert(
        "Copia restaurada",
        `Se recuperaron ${count} modelos con sus fotos.`,
      );
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <Text style={styles.title}>Ajustes</Text>
      <View style={styles.card}>
        <Text style={styles.label}>Paleta de colores</Text>
        <View style={styles.row}>
          {(Object.keys(palettes) as (keyof typeof palettes)[]).map((key) => (
            <Pressable key={key} accessibilityRole="radio"
              accessibilityState={{ checked: key === palette }}
              onPress={() => { void setPalette(key).catch(reportError); }}
              style={{ minHeight: 48, padding: 10, gap: 7, borderRadius: 12,
                flexDirection: "row", alignItems: "center", borderWidth: 1,
                borderColor: key === palette ? colors.accent : colors.border,
                backgroundColor: key === palette ? colors.tint : "white" }}>
              <View style={{ width: 17, height: 17, borderRadius: 9, backgroundColor: palettes[key].accent }} />
              <Text style={styles.label}>{palettes[key].name}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      <Text style={styles.label}>Versión {version}</Text>
      <Button title="Buscar actualización" onPress={checkUpdate} disabled={busy} />
      <Text style={styles.label}>Copias de seguridad</Text>
      <Text style={styles.subtitle}>
        Los datos están en este teléfono. Guarda una copia fuera de la app antes
        de cambiar de teléfono o desinstalarla.
      </Text>
      <Button
        title={busy ? "Procesando…" : "Exportar copia con fotos"}
        onPress={backup}
        disabled={busy}
      />
      <Button
        title="Restaurar una copia"
        secondary
        onPress={restore}
        disabled={busy}
      />
      <Text style={styles.note}>
        La restauración valida los datos y las fotos antes de sustituir el
        catálogo. Cancelar el selector de compartir no guarda una copia.
      </Text>
    </Screen>
  );
}
