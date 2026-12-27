import { useCallback, useState } from "react";
import { Alert, Image, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Picker from "expo-image-picker";
import { uuid } from "expo-modules-core";
import { nativeApi } from "../modules/tenisshore-native";
import { useCatalog } from "../src/data/context";
import type { ImportDraft, ProductPatch } from "../src/domain/types";
import { saveCardPhoto, saveImportedCard, saveIndependentCards } from "../src/services/cardPhotos";
import { hasCompactLabels } from "../src/domain/compactCards";
import { hasMultipleCardHeadings } from "../src/domain/cardLabels";
import { displayCode, normalizeCode } from "../src/domain/catalog";
import { pickAndImportImages } from "../src/domain/importBatch";
import {
  approveCardPatch,
  draftPriceText,
  editDraftPrice,
  editDraftBrand,
} from "../src/domain/draft";
import { keepImage, photoUri, removeFile, savePhoto } from "../src/services/files";
import { PhotoViewer } from "../src/components/PhotoViewer";
import { ImageCropper } from "../src/components/ImageCropper";
import { TableEditor } from "../src/components/TableEditor";
import {
  Button,
  PageHeader,
  Panel,
  Field,
  Screen,
  confirm,
  reportError,
  useUi,
} from "../src/components/ui";

import { ProductGallery } from "../src/components/ProductGallery";
import { chooseGalleryPhotos, withGalleryPhotos } from "../src/services/gallery";

export default function ImportsScreen() {
  const { styles } = useUi();
  const repo = useCatalog();
  const [drafts, setDrafts] = useState<ImportDraft[]>([]),
    [activeId, setActiveId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(""),
    [crop, setCrop] = useState(false);
  const [originalUri, setOriginalUri] = useState<string | null>(null);
  const [knownBrands, setKnownBrands] = useState<string[]>([]);
  const pendingCards = drafts.filter((draft) => draft.kind === "card");
  const active = drafts.find((d) => d.id === activeId);
  function update(draft: ImportDraft) {
    setDrafts((old) => old.map((d) => (d.id === draft.id ? draft : d)));
    repo.saveDraft(draft).catch(reportError);
  }
  const add = useCallback(
    async (kind: ImportDraft["kind"]) => {
      setBusy(true);
      try {
        nativeApi(); // Fail before opening the picker if this is Expo Go.
        const { created, errors, imported, updated, notices } = await pickAndImportImages(kind, {
          pick: (options) => Picker.launchImageLibraryAsync(options),
          keepImage: (asset) => keepImage(asset.uri, asset.width, asset.height),
          recognize: (uri) => nativeApi().recognize(uri),
          listCatalog: () => repo.list(),
          photoSignature: (uri) => nativeApi().photoSignature(uri),
          referenceUri: (product) => photoUri(product.thumbnailPath ?? product.photoPath),
          applyVerifiedStock: (code, price, sizes, brand) => repo.applyVerifiedCardStock(code, price, sizes, brand),
          saveCompleteCard: (card, uri, ocr) => saveImportedCard(repo, card, uri, ocr),
          saveIndependentCards: (uri, ocr, labels) => saveIndependentCards(repo, uri, ocr, labels, () => uuid.v4()),
          discardImage: removeFile,
          makeId: () => uuid.v4(),
          saveDraft: (draft) => repo.saveDraft(draft),
          onDraft: (draft) => {
            setDrafts((old) => [...old, draft]);
          },
          onProgress: (index, total) =>
            setProgress(`Leyendo imagen ${index} de ${total}…`),
        }, kind === "card" ? await repo.listCardLabels() : undefined);
        setCrop(false);
        if (created || updated || imported || notices.length || errors.length) {
          Alert.alert(
            created || updated ? "Catálogo actualizado" : "Resultado de la importación",
            [
              created ? `Productos nuevos guardados automáticamente: ${created}.` : "",
              updated ? `Productos actualizados automáticamente: ${updated}.` : "",
              imported ? `Fichas pendientes de revisión: ${imported}.` : "",
              ...notices,
              ...errors,
            ].filter(Boolean).join("\n"),
          );
        }
      } catch (error) {
        reportError(error);
      } finally {
        setBusy(false);
        setProgress("");
      }
    },
    [repo],
  );
  useFocusEffect(
    useCallback(() => {
      let canceled = false;
      (async () => {
        const [stored, products, labels] = await Promise.all([repo.listDrafts(), repo.list(), repo.listCardLabels()]);
        if (canceled) return;
        setDrafts(stored);
        setKnownBrands([...new Set([...products.flatMap((p) => p.brand ? [p.brand] : []), ...labels.map((entry) => entry.brand)])].sort());
      })().catch(reportError);
      return () => {
        canceled = true;
      };
    }, [repo]),
  );
  async function applyCrop(uri: string) {
    if (!active || active.kind !== "card") return;
    setBusy(true);
    try {
      const photos = await savePhoto(uri);
      update({
        ...active,
        patch: { ...active.patch, ...photos },
        reviewed: false,
      });
      setCrop(false);
    } finally {
      setBusy(false);
    }
  }
  async function addExtraPhotos() {
    if (!active || active.kind !== "card") return;
    const draft = active;
    setBusy(true);
    try {
      const uris = await chooseGalleryPhotos();
      if (!uris.length) return;
      const updated = await withGalleryPhotos(uris, async (paths) => {
        const next = {
          ...draft,
          patch: {
            ...draft.patch,
            extraPhotoPaths: [...(draft.patch.extraPhotoPaths ?? []), ...paths],
          },
          reviewed: false,
        };
        await repo.saveDraft(next);
        return next;
      });
      setDrafts((old) => old.map((d) => d.id === updated.id ? updated : d));
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function discard(ids: string[]) {
    if (busy) return;
    setBusy(true);
    try {
      if (!(await confirm(
        ids.length === 1 ? "Descartar imagen" : "Descartar fichas pendientes",
        `¿Descartar ${ids.length} ${ids.length === 1 ? "imagen pendiente" : "imágenes pendientes"}?`,
      ))) return;
      await repo.deleteDrafts(ids);
      setDrafts((old) => old.filter((draft) => !ids.includes(draft.id)));
      if (activeId && ids.includes(activeId)) {
        setActiveId(null);
        setCrop(false);
      }
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function apply() {
    setBusy(true);
    try {
      const ready = drafts.filter((d) => d.reviewed);
      if (!ready.length)
        throw new Error("Confirma primero la revisión de al menos una imagen.");
      const patches: ProductPatch[] = ready
        .filter((d) => d.kind === "card")
        .map((d) => ({ ...d.patch, code: normalizeCode(d.patch.code), verified: true }));
      if (patches.some((p) => !p.brand?.trim())) throw new Error("Confirma la marca de cada ficha antes de aplicarla.");
      const cells = ready
        .filter((d) => d.kind === "table")
        .flatMap((d) => d.cells);
      if (
        !(await confirm(
          "Aplicar importación revisada",
          `${ready.length} imágenes revisadas. ${cells.filter((c) => c.mark === "empty").length} celdas confirmadas vacías quitarán esas tallas. Los demás productos y filas se conservan.`,
        ))
      )
        return;
      await repo.applyImport(
        patches,
        cells,
        ready.map((d) => d.id),
      );
      setDrafts((old) => old.filter((d) => !ready.some((r) => r.id === d.id)));
      setActiveId(null);
      Alert.alert(
        "Catálogo actualizado",
        "Se aplicaron todos los cambios confirmados.",
      );
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <PageHeader title="Fotos y pendientes"
        detail={drafts.length ? `${drafts.length} fichas y tablas pendientes de aplicar` : "Importa fichas y tablas para actualizar tu catálogo."} />
      <Panel title="Nueva importación">
        <View style={styles.row}>
          <Button
            title="Añadir tablas"
            onPress={() => add("table")}
            disabled={busy}
          />
          <Button
            title="Añadir fotos"
            secondary
            onPress={() => add("card")}
            disabled={busy}
          />
        </View>
      </Panel>
      {progress ? (
        <Text accessibilityLiveRegion="polite" style={styles.label}>
          {progress}
        </Text>
      ) : null}
      {drafts.length > 0 && (
        <View style={styles.row}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>Pendientes</Text>
          {pendingCards.length > 0 && (
            <Button title="Descartar todas las fichas" destructive disabled={busy}
              onPress={() => discard(pendingCards.map((draft) => draft.id))} />
          )}
        </View>
      )}
      {drafts.map((draft, i) => (
        <View key={draft.id} style={[styles.card, styles.row]}>
          <Button
            title={`${i + 1}. ${draft.kind === "table" ? "Tabla" : draft.patch.code ? displayCode(draft.patch) : "Ficha"} ${draft.reviewed ? "✓" : "pendiente"}`}
            secondary={activeId !== draft.id}
            onPress={() => {
              setActiveId(draft.id);
              setCrop(false);
            }}
            disabled={busy}
          />
          <Button
            title="Descartar"
            destructive
            onPress={() => discard([draft.id])}
            disabled={busy}
          />
        </View>
      ))}
      {active && (
        <View style={styles.card} key={active.id}>
          <Text style={styles.label}>
            {active.kind === "table" ? "Revisar tabla" : "Revisar ficha"}
          </Text>
          {active.splitProduct ? (
            <Button title="Ver imagen completa" secondary onPress={() => setOriginalUri(active.imageUri)} />
          ) : (
            <Image
              source={{ uri: active.imageUri }}
              style={{
                width: "100%",
                aspectRatio: active.ocr.width / Math.max(1, active.ocr.height),
              }}
              resizeMode="contain"
              accessibilityLabel="Imagen original de la importación"
            />
          )}
          <Text style={styles.note}>
            OCR: {active.ocr.elapsedMs} ms · {active.ocr.tokens.length}{" "}
            fragmentos · {active.ocr.width}×{active.ocr.height}. La lectura aún
            requiere revisión.
          </Text>
          {active.kind === "card" && !active.splitProduct && (hasMultipleCardHeadings(active.ocr) || hasCompactLabels(active.ocr)) && (
            <Text style={styles.note}>
              La app no pudo separar todos los productos con seguridad. Consulta la imagen completa antes de guardar.
            </Text>
          )}
          {active.kind === "card" && (
            <>
              {active.patch.photoPath && (
                <>
                  <Text style={styles.label}>Foto para el catálogo</Text>
                  <Image
                    source={{ uri: photoUri(active.patch.photoPath) ?? undefined }}
                    style={{ width: "100%", height: 160 }}
                    resizeMode="contain"
                    accessibilityLabel="Foto recortada para el catálogo"
                  />
                </>
              )}
              <Button
                title="Recortar foto para el catálogo"
                secondary
                onPress={() => setCrop(true)}
                disabled={busy}
              />
              {crop && (
                <ImageCropper
                  uri={active.imageUri}
                  width={active.ocr.width}
                  height={active.ocr.height}
                  onApply={applyCrop}
                  onCancel={() => setCrop(false)}
                />
              )}
            </>
          )}
          {active.kind === "card" && (
            <>
              <ProductGallery uris={(active.patch.extraPhotoPaths ?? []).map((path) => photoUri(path)!)} />
              <Button title="Añadir fotos adicionales" secondary onPress={addExtraPhotos} disabled={busy} />
            </>
          )}
          {!busy &&
            (active.kind === "table" ? (
              <TableEditor
                key={`${active.id}-${active.imageUri}`}
                draft={active}
                onChange={update}
              />
            ) : (
              <CardEditor draft={active} brands={knownBrands} onChange={update} />
            ))}
        </View>
      )}
      {originalUri && <PhotoViewer uris={[originalUri]} initialIndex={0} onClose={() => setOriginalUri(null)} />}
      <Button
        title={
          busy
            ? "Procesando…"
            : `Aplicar ${drafts.filter((d) => d.reviewed).length} imágenes revisadas`
        }
        disabled={busy || !drafts.some((d) => d.reviewed)}
        onPress={apply}
      />
    </Screen>
  );
}

function CardEditor({
  draft,
  brands,
  onChange,
}: {
  draft: ImportDraft;
  brands: string[];
  onChange: (draft: ImportDraft) => void;
}) {
  const { styles } = useUi();
  const [busy, setBusy] = useState(false);
  async function approve() {
    setBusy(true);
    try {
      const patch = approveCardPatch(draft);
      if (draft.splitProduct && (patch.priceCents == null || !patch.availableSizes?.length)) {
        throw new Error("Confirma el precio y las tallas antes de aplicar esta ficha.");
      }
      const photo = draft.patch.photoPath
        ? {}
        : await saveCardPhoto(draft.imageUri, draft.ocr);
      onChange({ ...draft, patch: { ...patch, ...photo }, reviewed: true });
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 10 }}>
      <Field
        label="Código de la ficha"
        value={draft.patch.code}
        onChangeText={(code) =>
          onChange({
            ...draft,
            patch: { ...draft.patch, code },
            reviewed: false,
          })
        }
        editable={!busy}
      />
      {draft.patch.variant !== undefined && (
        <Field label="Subcódigo" value={draft.patch.variant} editable={!busy}
          onChangeText={(variant) => onChange({ ...draft, patch: { ...draft.patch, variant }, reviewed: false })} />
      )}
      <Field
        label="Marca (obligatoria)"
        value={draft.patch.brand ?? ""}
        onChangeText={(brand) => onChange(editDraftBrand(draft, brand))}
        editable={!busy}
      />
      {!draft.patch.brand?.trim() && brands.length > 0 && (
        <View style={styles.row}>
          {brands.map((brand) => (
            <Button key={brand} title={brand} secondary disabled={busy}
              onPress={() => onChange(editDraftBrand(draft, brand))} />
          ))}
        </View>
      )}
      <Field
        label="Precio USD (vacío conserva el existente)"
        value={draftPriceText(draft)}
        onChangeText={(value) => onChange(editDraftPrice(draft, value))}
        keyboardType="decimal-pad"
        editable={!busy}
      />
      <Field
        label={draft.patch.sizeUnit === "cm" ? "Medidas de plantilla en cm" : "Tallas disponibles (vacío conserva las existentes)"}
        value={draft.sizeText ?? draft.patch.availableSizes?.join(" ") ?? ""}
        onChangeText={(sizeText) => onChange({ ...draft, sizeText, reviewed: false })}
        editable={!busy}
      />
      <Text style={styles.note}>El recorte solo cambia la foto del catálogo.</Text>
      <Button
        title={
          busy
            ? "Guardando foto…"
            : draft.reviewed
              ? "✓ Ficha revisada"
              : "Confirmar revisión de ficha"
        }
        onPress={approve}
        disabled={busy}
      />
    </View>
  );
}
