import { useFocusEffect } from "expo-router";
import type { CardLabel } from "../src/domain/cardLabels";
import { labelKey } from "../src/domain/cardLabels";
import { useCallback, useState } from "react";
import { Alert, Platform, Pressable, Text, View } from "react-native";
import * as Picker from "expo-document-picker";
import * as Sharing from "expo-sharing";
import { palettes, useTheme } from "../src/components/Theme";
import { nativeApi } from "../modules/tenisshore-native";
import { findAppUpdate, prepareApkUpdate } from "../src/services/appUpdate";
import { useCatalog } from "../src/data/context";
import { appVersion as version, isPreview, readSupportWhatsApp, saveSupportWhatsApp, shareAppDiagnostics } from "../src/services/appDiagnostics";
import { exportBackup, restoreBackup } from "../src/services/backup";
import {
  Button,
  Field,
  PageHeader,
  Panel,
  Screen,
  confirm,
  reportError,
  useUi,
} from "../src/components/ui";
export default function SettingsScreen() {
  const { styles, colors } = useUi();
  const { palette, setPalette } = useTheme();
  const repo = useCatalog();
  const [supportNumber, setSupportNumber] = useState("");
  const [savedSupportNumber, setSavedSupportNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [updateStatus, setUpdateStatus] = useState("");
  const [readyApk, setReadyApk] = useState<string | null>(null);
  const [labels, setLabels] = useState<CardLabel[]>([]);
  const [label, setLabel] = useState("");
  const [brand, setBrand] = useState("");
  useFocusEffect(useCallback(() => {
    let active = true;
    try {
      const number = readSupportWhatsApp();
      setSavedSupportNumber(number);
      setSupportNumber(number ? `+${number}` : "");
    } catch (error) {
      reportError(error);
    }
    repo.listCardLabels().then((entries) => { if (active) setLabels(entries); }).catch(reportError);
    return () => { active = false; };
  }, [repo]));
  async function saveLabel() {
    setBusy(true);
    try {
      const existing = labels.find((entry) => labelKey(entry.label) === labelKey(label));
      if (existing && labelKey(existing.brand) !== labelKey(brand) &&
          !(await confirm("Cambiar marca de la etiqueta", `${existing.label} se usa para ${existing.brand}. ¿Asignarla a ${brand.trim()}?`))) return;
      await repo.saveCardLabel(label, brand);
      setLabels(await repo.listCardLabels());
      setLabel("");
      setBrand("");
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function openInstaller(uri: string) {
    if (await nativeApi().installUpdateApk(uri)) {
      setUpdateStatus("Confirma la actualización en el instalador de Android.");
      return;
    }
    setUpdateStatus("Autoriza a Tenisshore a instalar aplicaciones y vuelve a tocar «Instalar actualización».");
    if (await confirm(
      "Permiso de Android",
      "Activa «Permitir desde esta fuente» para Tenisshore. Al volver podrás instalar la APK descargada.",
    )) {
      await nativeApi().openUpdatePermission();
    }
  }
  async function checkUpdate() {
    setBusy(true);
    setReadyApk(null);
    setUpdateStatus("Buscando una actualización…");
    try {
      if (Platform.OS !== "android") throw new Error("Las actualizaciones por APK están disponibles en Android.");
      nativeApi();
      const release = await findAppUpdate(version);
      if (!release) {
        setUpdateStatus(release === null ? "Todavía no hay una versión pública disponible." : "Tu versión está al día.");
        return;
      }
      setUpdateStatus(`Descargando Tenisshore ${release.version}…`);
      const uri = await prepareApkUpdate(release, (percent) => {
        setUpdateStatus(percent >= 100
          ? `Tenisshore ${release.version} descargada y verificada.`
          : `Descargando Tenisshore ${release.version} · ${percent} %`);
      });
      setReadyApk(uri);
      await openInstaller(uri);
    } catch (error) {
      setUpdateStatus("");
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function retryInstall(uri: string) {
    setBusy(true);
    try {
      await openInstaller(uri);
    } catch (error) {
      setReadyApk(null);
      setUpdateStatus("");
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  function saveSupportNumber() {
    try {
      const number = saveSupportWhatsApp(supportNumber);
      setSavedSupportNumber(number);
      setSupportNumber(`+${number}`);
    } catch (error) {
      reportError(error);
    }
  }
  async function sendReport(channel: "whatsapp" | "other") {
    setBusy(true);
    try {
      await shareAppDiagnostics(channel, await repo.listDrafts());
    } catch (error) {
      Alert.alert("Reporte de diagnóstico", error instanceof Error ? error.message : String(error));
    } finally {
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
      <PageHeader title="Ajustes" detail={`Versión ${version}`} />
      <Panel title="Paleta de colores">
        <View style={styles.row}>
          {(Object.keys(palettes) as (keyof typeof palettes)[]).map((key) => (
            <Pressable key={key} accessibilityRole="radio"
              accessibilityState={{ checked: key === palette }}
              onPress={() => { void setPalette(key).catch(reportError); }}
              style={{ minHeight: 48, padding: 10, gap: 7, borderRadius: 12,
                flexDirection: "row", alignItems: "center", borderWidth: 1,
                borderColor: key === palette ? colors.accent : colors.border,
                backgroundColor: key === palette ? colors.tint : "white" }}>
              <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: palettes[key].accent }} />
              <Text style={styles.label}>{palettes[key].name}</Text>
            </Pressable>
          ))}
        </View>
      </Panel>
      <Panel title="Marcas y abreviaciones">
        <Text style={styles.note}>Agrega la etiqueta que aparece junto al código en las fotos. Toca una existente para cambiar su marca.</Text>
        <Field label="Etiqueta en la foto" placeholder="Ej. NB" value={label} onChangeText={setLabel} editable={!busy} />
        <Field label="Marca" placeholder="Ej. New Balance" value={brand} onChangeText={setBrand} editable={!busy} />
        <Button title="Guardar etiqueta" onPress={saveLabel} disabled={busy || !label.trim() || !brand.trim()} />
        <View style={styles.row}>
          {labels.map((entry) => (
            <Button key={labelKey(entry.label)} secondary disabled={busy}
              title={entry.label === entry.brand.toUpperCase() ? entry.brand : `${entry.label} · ${entry.brand}`}
              onPress={() => { setLabel(entry.label); setBrand(entry.brand); }} />
          ))}
        </View>
      </Panel>
      {isPreview ? (
        <Panel title="Compilación de prueba">
          <Text style={styles.note}>Esta aplicación usa un catálogo propio. Instala una APK de prueba más reciente para actualizarla.</Text>
        </Panel>
      ) : (
        <Panel title="Actualizaciones">
          {readyApk && (
            <Button title="Instalar actualización" onPress={() => retryInstall(readyApk)} disabled={busy} />
          )}
          <Button title="Actualizar" onPress={checkUpdate} secondary={!!readyApk} disabled={busy} />
          {!!updateStatus && <Text accessibilityLiveRegion="polite" style={styles.note}>{updateStatus}</Text>}
        </Panel>
      )}
      <Panel title="Diagnóstico">
        <Text style={styles.note}>El reporte incluye el historial de fallos y las fotos de las fichas en revisión.</Text>
        <Field
          label="WhatsApp de soporte"
          placeholder="+ código de país y número"
          value={supportNumber}
          onChangeText={setSupportNumber}
          keyboardType="phone-pad"
          editable={!busy}
        />
        <Button title="Guardar número" secondary onPress={saveSupportNumber}
          disabled={busy || !supportNumber.trim() || supportNumber === `+${savedSupportNumber}`} />
        <Button title="Enviar reporte por WhatsApp" onPress={() => sendReport("whatsapp")}
          disabled={busy || !savedSupportNumber || supportNumber !== `+${savedSupportNumber}`} />
        <Button title="Otras opciones de envío" secondary onPress={() => sendReport("other")} disabled={busy} />
      </Panel>
      <Panel title="Copias de seguridad">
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
      </Panel>
    </Screen>
  );
}
