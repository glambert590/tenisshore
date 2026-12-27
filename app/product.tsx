import { useEffect, useRef, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { Alert, Image, Switch, Text, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { shareProductPhotos } from "../src/services/share";
import { useCatalog } from "../src/data/context";
import { blankProduct, displayCode, normalizeCode, parsePrice, productKey } from "../src/domain/catalog";
import type { Product } from "../src/domain/types";
import { ImageCropper } from "../src/components/ImageCropper";
import { ProductGallery } from "../src/components/ProductGallery";
import { chooseGalleryPhotos, withGalleryPhotos } from "../src/services/gallery";
import { photoUri, removeFile } from "../src/services/files";
import {
  Button,
  PageHeader,
  Panel,
  confirm,
  Field,
  Screen,
  reportError,
  useUi,
} from "../src/components/ui";

export default function ProductScreen() {
  const { colors, styles } = useUi();
  const { code: existingCode, identity } = useLocalSearchParams<{ code?: string; identity?: string }>();
  const [editing, setEditing] = useState(!existingCode);
  const [copied, setCopied] = useState(false);
  const repo = useCatalog();
  const [original, setOriginal] = useState<Product | null>(null);
  const [code, setCode] = useState(""),
    [brand, setBrand] = useState(""),
    [price, setPrice] = useState(""),
    [sizes, setSizes] = useState("");
  const [known, setKnown] = useState(false),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(!existingCode);
  const [pendingPhotos, setPendingPhotos] = useState<string[]>([]);
  const [removedPhotos, setRemovedPhotos] = useState<string[]>([]);
  const [previews, setPreviews] = useState(new Map<string, string>());
  const [crop, setCrop] = useState<{ key: string; uri: string; width: number; height: number } | null>(null);
  const temporaryCrops = useRef(new Set<string>());
  useEffect(() => {
    const files = temporaryCrops.current;
    return () => {
      for (const uri of files) void removeFile(uri).catch(() => undefined);
    };
  }, []);
  useEffect(() => {
    if (existingCode)
      repo
        .list()
        .then((products) => {
          const p = products.find((p) => identity ? productKey(p.code, p.brand, p.variant) === identity : p.code === existingCode && products.filter((item) => item.code === existingCode).length === 1);
          if (!p) throw new Error("No se encontró el modelo.");
          setOriginal(p);
          setCode(p.code);
          setBrand(p.brand ?? "");
          setPrice(
            p.priceCents === null ? "" : (p.priceCents / 100).toFixed(2),
          );
          setSizes(p.availableSizes.join(" "));
          setKnown(p.availabilityKnown);
          setLoaded(true);
        })
        .catch(reportError);
  }, [existingCode, identity, repo]);
  async function deleteProduct() {
    if (!original || busy) return;
    setBusy(true);
    try {
      if (await confirm("Eliminar producto", `¿Eliminar el modelo ${original.code} del catálogo?`)) {
        await repo.deleteProduct(original.code, original.brand, original.variant);
        router.back();
      }
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function openCrop(key: string) {
    setBusy(true);
    try {
      const current = previews.get(key);
      // A newly selected photo can still have a gallery content URI.
      const uri = current ?? key;
      const { width, height } = await Image.getSize(uri);
      setCrop({ key, uri, width, height });
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  function photoOptions(uri: string) {
    const pending = pendingPhotos.includes(uri);
    Alert.alert("Foto del producto", undefined, [
      ...(pending || previews.has(uri) ? [] : [{ text: "Compartir", onPress: () => void sharePhotos([uri]) }]),
      { text: "Quitar foto", style: "destructive", onPress: () => {
        if (pending) setPendingPhotos((photos) => photos.filter((photo) => photo !== uri));
        else setRemovedPhotos((photos) => [...photos, uri]);
      } },
      { text: "Cancelar", style: "cancel" },
    ]);
  }
  async function sharePhotos(uris: string[]) {
    setBusy(true);
    try {
      await shareProductPhotos(uris);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function addPhotos() {
    setBusy(true);
    try {
      const uris = await chooseGalleryPhotos();
      setPendingPhotos((current) => [...new Set([...current, ...uris])]);
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    try {
      const key = normalizeCode(code);
      if (!brand.trim()) throw new Error("Indica la marca del producto.");
      if (!existingCode && (await repo.list()).some((p) => productKey(p.code, p.brand, p.variant) === productKey(key, brand)))
        throw new Error("Ese código ya existe para esta marca. Abre su ficha para editarlo.");
      const parsedSizes = [
        ...new Set(
          sizes.trim()
            ? sizes
                .trim()
                .split(/\s+/)
                .map((s) => Number(s.replace(",", ".")))
            : [],
        ),
      ].sort((a, b) => a - b);
      if (
        parsedSizes.some(
          (n) =>
            !Number.isFinite(n) ||
            n <= 0 ||
            (original?.sizeUnit === "cm" ? n > 40 : n > 100 || !Number.isInteger(n * 2)),
        )
      )
        throw new Error("Separa las tallas con espacios. Ejemplo: 36 37.5 38.");
      if (!known && parsedSizes.length)
        throw new Error(
          "Activa «Disponibilidad confirmada» para guardar tallas.",
        );
      const changed =
        known !== original?.availabilityKnown ||
        parsedSizes.join(",") !== (original?.availableSizes ?? []).join(",");
      const existing = original ?? blankProduct(key);
      const kept = [existing.photoPath, ...(existing.extraPhotoPaths ?? [])]
        .filter((path): path is string => path !== null && !removedPhotos.includes(photoUri(path)!));
      const editedPaths = kept.filter((path) => previews.has(photoUri(path)!));
      const newUris = [...editedPaths.map((path) => previews.get(photoUri(path)!)!), ...pendingPhotos];
      await withGalleryPhotos(newUris, async (files) => {
        const replacements = new Map(editedPaths.map((path, index) => [path, files[index]]));
        const [photoPath = null, ...extraPhotoPaths] = [
          ...kept.map((path) => replacements.get(path) ?? path),
          ...files.slice(editedPaths.length),
        ];
        await repo.save({
          ...existing,
          photoPath,
          thumbnailPath: photoPath === existing.photoPath ? existing.thumbnailPath : null,
          extraPhotoPaths,
          code: key,
          verified: true,
          brand: brand.trim() || null,
          priceCents: price.trim() ? parsePrice(price) : null,
          availableSizes: known ? parsedSizes : [],
          availabilityKnown: known,
          updatedAt:
            changed && known
              ? new Date().toISOString()
              : (original?.updatedAt ?? null),
        }, original ? productKey(original.code, original.brand, original.variant) : undefined);
      });
      router.back();
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  const savedPhotos = [original?.photoPath, ...(original?.extraPhotoPaths ?? [])]
    .flatMap((path) => path ? [photoUri(path)!] : [])
    .filter((uri) => !removedPhotos.includes(uri));
  if (existingCode && !editing) {
    if (!original) return <Screen><Text style={styles.note}>Cargando producto…</Text></Screen>;
    const stock = !original.availabilityKnown
      ? "Tallas por confirmar"
      : original.availableSizes.length ? (original.sizeUnit === "cm" ? "Medidas de plantilla" : "Tallas disponibles") : "Sin existencias";
    const displayPrice = original.priceCents === null
      ? "Precio pendiente" : `$${(original.priceCents / 100).toFixed(2)} USD`;
    return (
      <Screen>
        <PageHeader title={original.brand ?? "Producto"} detail={`Código ${displayCode(original)} · ${displayPrice}`} />
        <Button title="Editar producto" secondary onPress={() => setEditing(true)} disabled={busy} />
        <Panel title="Fotos">
          {savedPhotos.length ? (
            <ProductGallery title="Fotos del producto" uris={savedPhotos} fullscreen
              onShare={(uri) => void sharePhotos([uri])} shareDisabled={busy} />
          ) : <Text style={styles.note}>Foto pendiente</Text>}
          {savedPhotos.length > 1 && (
            <Button title={`Compartir todas las fotos (${savedPhotos.length})`} secondary
              onPress={() => sharePhotos([...new Set(savedPhotos)])} disabled={busy} />
          )}
        </Panel>
        <Panel title={stock}>
          {original.availabilityKnown && original.availableSizes.length > 0 && (
            <View style={styles.row}>
              {original.availableSizes.map((size) => (
                <Text key={size} className="rounded-xl px-3 py-2 text-sm font-bold"
                  style={{ color: colors.ink, backgroundColor: colors.tint }}>{size}{original.sizeUnit === "cm" ? " cm" : ""}</Text>
              ))}
            </View>
          )}
          <Button title={copied ? "Código copiado" : "Copiar código"} secondary disabled={busy}
            onPress={() => {
              Clipboard.setStringAsync(displayCode(original))
                .then((success) => { if (success) setCopied(true); })
                .catch(reportError);
            }} />
        </Panel>
      </Screen>
    );
  }
  return (
    <Screen>
      <PageHeader title={existingCode ? `Modelo ${existingCode}` : "Nuevo modelo"}
        detail={original?.brand ?? undefined} />
      <Panel title="Galería">
        <ProductGallery title="Fotos del producto"
          uris={[...savedPhotos, ...pendingPhotos]}
          previews={previews} onPhotoOptions={photoOptions} shareDisabled={busy}
          onCrop={openCrop} canCrop={(uri) => !pendingPhotos.includes(uri)} />
        {crop && (
          <ImageCropper uri={crop.uri} width={crop.width} height={crop.height}
            onCancel={() => setCrop(null)}
            onApply={async (uri) => {
              temporaryCrops.current.add(uri);
              setPreviews((current) => new Map(current).set(crop.key, uri));
              setCrop(null);
            }} />
        )}
        {savedPhotos.length > 1 && (
          <Button title={`Compartir todas las fotos (${savedPhotos.length})`}
            onPress={() => sharePhotos([...new Set(savedPhotos)])} disabled={busy || pendingPhotos.length > 0 || previews.size > 0} />
        )}
        {(previews.size > 0 || (pendingPhotos.length > 0 && savedPhotos.length + pendingPhotos.length > 1)) && (
          <Text style={styles.note}>{previews.size > 0
            ? "Guarda el producto para aplicar el recorte."
            : "Guarda el producto para compartir todas sus fotos."}</Text>
        )}
        <Button title="Añadir fotos" secondary onPress={addPhotos}
          disabled={busy || !loaded} />
      </Panel>
      <Panel title="Datos del producto">
      <Field
        label="Código"
        value={code}
        editable={!existingCode && !busy}
        onChangeText={setCode}
        autoCapitalize="none"
      />
      <Field
        label="Marca"
        value={brand}
        onChangeText={setBrand}
        editable={!busy}
        placeholder="Ej. Adidas"
      />
      <Field
        label="Precio de venta (USD)"
        value={price}
        onChangeText={setPrice}
        editable={!busy}
        keyboardType="decimal-pad"
        placeholder="Ej. 35.00"
      />
      </Panel>
      <Panel title="Existencias">
      <View style={styles.row}>
        <Switch
          value={known}
          onValueChange={setKnown}
          disabled={busy}
          accessibilityLabel="Disponibilidad confirmada"
        />
        <Text style={styles.label}>Disponibilidad confirmada</Text>
      </View>
      {original?.updatedAt && (
        <Text style={styles.note}>
          Última actualización:{" "}
          {new Date(original.updatedAt).toLocaleString("es")}
        </Text>
      )}
      <Field
        label={original?.sizeUnit === "cm" ? "Medidas en cm, separadas por espacios" : "Tallas disponibles, separadas por espacios"}
        value={sizes}
        onChangeText={setSizes}
        editable={!busy && known}
        placeholder="36 37.5 38"
      />
      <Text style={styles.note}>
        Si la disponibilidad está confirmada y dejas las tallas vacías, el
        modelo queda sin existencias.
      </Text>
      </Panel>
      <Button
        title={busy ? "Guardando…" : "Guardar modelo"}
        onPress={save}
        disabled={busy || !loaded}
      />
      {original && (
        <Button title="Eliminar producto" destructive onPress={deleteProduct} disabled={busy} />
      )}
    </Screen>
  );
}
