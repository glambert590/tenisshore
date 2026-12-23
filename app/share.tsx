import { useCallback, useMemo, useState } from "react";
import { Image, Switch, Text, View } from "react-native";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCatalog } from "../src/data/context";
import { catalogPhotoBatches, shareBatches, productKey } from "../src/domain/catalog";
import type { Product } from "../src/domain/types";
import { openWhatsApp, prepareShare } from "../src/services/share";
import { Button, PageHeader, Panel, Screen, reportError, useUi } from "../src/components/ui";

export default function ShareScreen() {
  const { colors, styles } = useUi();
  const { codes } = useLocalSearchParams<{ codes?: string }>();
  const repo = useCatalog();
  const [products, setProducts] = useState<Product[]>([]),
    [excluded, setExcluded] = useState<Product[]>([]);
  const [index, setIndex] = useState(0),
    [busy, setBusy] = useState(false),
    [images, setImages] = useState<string[]>([]);
  const [includeAdditional, setIncludeAdditional] = useState(false);
  const batches = useMemo(() => catalogPhotoBatches(products, includeAdditional), [products, includeAdditional]);
  const hasAdditional = products.some((product) => product.extraPhotoPaths?.length);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      repo
        .list()
        .then((products) => {
          const keys = new Set<string>(JSON.parse(codes ?? "[]"));
          const result = shareBatches(products.filter((p) => keys.has(productKey(p.code, p.brand))));
          if (!active) return;
          setProducts(result.batches.flat());
          setExcluded(result.excluded);
        })
        .catch((error) => { if (active) reportError(error); });
      return () => { active = false; };
    }, [repo, codes]),
  );
  async function prepare() {
    const batch = batches[index];
    if (!batch) return;
    setBusy(true);
    try {
      setImages(await prepareShare(batch));
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function send() {
    setBusy(true);
    try {
      await openWhatsApp(images);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <PageHeader title="Compartir catálogo" detail={batches.length ? `Lote ${index + 1} de ${batches.length} · ${batches[index]?.length ?? 0} fotos` : undefined} />
      {excluded.length > 0 && (
        <View style={styles.card}>
          <Text style={styles.label}>
            Sin incluir: {excluded.map((p) => p.code).join(", ")}
          </Text>
          <Text style={styles.note}>
            Completa foto, marca, precio y disponibilidad antes de compartir
            estos modelos.
          </Text>
        </View>
      )}
      {hasAdditional && (
        <Panel title="Fotos del catálogo">
          <View style={styles.row}>
            <Text style={[styles.label, { flex: 1 }]}>Incluir fotos adicionales</Text>
            <Switch
              accessibilityLabel="Incluir fotos adicionales"
              value={includeAdditional}
              disabled={busy}
              trackColor={{ true: colors.accent }}
              onValueChange={(value) => {
                setIncludeAdditional(value);
                setIndex(0);
                setImages([]);
              }}
            />
          </View>
          <Text style={styles.note}>Cada imagen incluye la marca, el código, el precio y las tallas.</Text>
        </Panel>
      )}
      {!batches.length ? (
        <Text style={styles.subtitle}>
          No hay productos completos con disponibilidad para compartir.
        </Text>
      ) : (
        <Panel title="Vista previa">
          <Text style={styles.note}>Prepara las imágenes y elige el contacto en WhatsApp.</Text>
          <Button
            title={busy ? "Preparando…" : "Preparar imágenes de este lote"}
            onPress={prepare}
            disabled={busy}
          />
          {images.map((uri) => (
            <Image
              key={uri}
              source={{ uri }}
              style={{ width: "100%", height: 300 }}
              resizeMode="contain"
              accessibilityLabel="Vista previa del producto para compartir"
            />
          ))}
          <Button
            title="Abrir WhatsApp con este lote"
            onPress={send}
            disabled={busy || !images.length}
          />
          {index + 1 < batches.length && (
            <Button
              title="Pasar al siguiente lote"
              secondary
              onPress={() => {
                setIndex(index + 1);
                setImages([]);
              }}
              disabled={busy}
            />
          )}
          <Text style={styles.note}>
            Volver de WhatsApp no confirma que el mensaje se haya enviado o
            entregado.
          </Text>
        </Panel>
      )}
    </Screen>
  );
}
