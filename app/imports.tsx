import { useCallback, useRef, useState } from "react";
import { Alert, Image, Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as Picker from "expo-image-picker";
import { uuid } from "expo-modules-core";
import { nativeApi } from "../modules/tenisshore-native";
import { useCatalog } from "../src/data/context";
import type { ImportDraft, SavedPhoto } from "../src/domain/types";
import { repairMatchingCardPhoto, saveCardPhoto, saveImportedCard, saveIndependentCards } from "../src/services/cardPhotos";
import { hasCompactLabels } from "../src/domain/compactCards";
import { defaultCardLabels, hasMultipleCardHeadings, type CardLabel } from "../src/domain/cardLabels";
import { displayCode } from "../src/domain/catalog";
import { pickAndImportImages } from "../src/domain/importBatch";
import {
  approveCardPatch,
  draftPriceText,
  editDraftPrice,
  editDraftBrand,
  inheritConfirmedFields,
  prepareInheritedCards,
} from "../src/domain/draft";
import { keepImage, photoUri, removeFile, savePhoto } from "../src/services/files";
import { listenBrandReview, pauseBrandReview, protectBrandReviewDraft, scheduleBrandReview } from "../src/services/brandReview";
import { learnOcrFormat } from "../src/domain/ocrFormats";
import { logAppError, logDiagnostic } from "../src/services/appDiagnostics";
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
  const [cardLabels, setCardLabels] = useState<readonly CardLabel[]>(defaultCardLabels);
  const [knownBrands, setKnownBrands] = useState<string[]>([]);
  const confirming = useRef(false);
  const [confirmation, setConfirmation] = useState("");
  const readyTables = drafts.filter((draft) => draft.kind === "table" && draft.reviewed);
  const pendingCards = drafts.filter((draft) => draft.kind === "card");
  const active = drafts.find((d) => d.id === activeId);
  const selectDraft = (id: string | null) => {
    protectBrandReviewDraft(repo, id);
    setActiveId(id);
  };
  useFocusEffect(useCallback(() => {
    protectBrandReviewDraft(repo, activeId);
    return () => protectBrandReviewDraft(repo, null);
  }, [activeId, repo]));
  useFocusEffect(useCallback(() => listenBrandReview(repo, ({ id, draft }) => {
    setDrafts((old) => draft ? old.map((item) => item.id === id ? draft : item) : old.filter((item) => item.id !== id));
  }), [repo]));
  function update(draft: ImportDraft) {
    setDrafts((old) => old.map((d) => (d.id === draft.id ? draft : d)));
    repo.saveDraft(draft).catch(reportError);
  }
  const add = useCallback(
    async (kind: ImportDraft["kind"]) => {
      const resumeReview = pauseBrandReview(repo);
      setBusy(true);
      try {
        nativeApi(); // Fail before opening the picker if this is Expo Go.
        const batch = uuid.v4();
        const { created, errors, imported, updated, notices } = await pickAndImportImages(kind, {
          pick: (options) => Picker.launchImageLibraryAsync(options),
          keepImage: (asset) => keepImage(asset.uri, asset.width, asset.height),
          recognize: (uri) => nativeApi().recognize(uri),
          recognizeSizeRegion: async (uri, bounds) => nativeApi().recognizeCompactLabel?.(uri, bounds),
          listCatalog: () => repo.list(),
          photoSignature: (uri) => nativeApi().photoSignature(uri),
          referenceUri: (product) => photoUri(product.thumbnailPath ?? product.photoPath),
          applyVerifiedStock: (code, price, sizes, brand) => repo.applyVerifiedCardStock(code, price, sizes, brand),
          saveCompleteCard: (card, uri, ocr) => saveImportedCard(repo, card, uri, ocr),
          saveIndependentCards: (uri, ocr, labels, diagnostics) => saveIndependentCards(repo, uri, ocr, labels, () => uuid.v4(), diagnostics),
          repairMatchingPhoto: (code, brand, uri, ocr) => repairMatchingCardPhoto(repo, code, brand, uri, ocr),
          discardImage: removeFile,
          makeId: () => uuid.v4(),
          saveDraft: (draft) => repo.saveDraft(draft),
          onDraft: (draft) => {
            setDrafts((old) => [...old, draft]);
          },
          onDiagnostic: (event, details) => logDiagnostic(event, { batch, ...details }),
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
        if (kind === "card") scheduleBrandReview(repo);
        resumeReview();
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
        setCardLabels(labels);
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
        selectDraft(null);
        setCrop(false);
      }
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }
  async function confirmCard(draft: ImportDraft) {
    if (busy || confirming.current) return;
    confirming.current = true;
    const resumeReview = pauseBrandReview(repo);
    setBusy(true);
    setConfirmation("");
    let photo: SavedPhoto | undefined;
    try {
      const patch = approveCardPatch(draft);
      if (draft.splitProduct && (patch.priceCents == null || !patch.availableSizes?.length)) {
        throw new Error("Confirma el precio y las tallas antes de aplicar esta ficha.");
      }
      if (!patch.photoPath) photo = await saveCardPhoto(draft.imageUri, draft.ocr);
      const brand = patch.brand!;
      const photoPath = photo?.photoPath ?? patch.photoPath;
      const product = {
        ...patch, ...photo, verified: true,
        ...(photoPath ? { brandReference: { brand, photoPath } } : {}),
      };
      const { ready, pending } = prepareInheritedCards(drafts, draft, product);
      const applied = [draft.id, ...ready.map((entry) => entry.id)];
      const sharedFields = { brand, priceCents: patch.priceCents };
      if (pending) await repo.applyImport([product, ...ready.map((entry) => entry.patch)], [], applied, { source: draft, ...sharedFields });
      else await repo.applyImport([product, ...ready.map((entry) => entry.patch)], [], applied);
      const appliedIds = new Set(applied);
      setDrafts((old) => old.filter((item) => !appliedIds.has(item.id))
        .map((item) => inheritConfirmedFields(item, draft, sharedFields)));
      selectDraft(null);
      const format = learnOcrFormat(draft, patch, cardLabels);
      if (format) {
        void repo.saveOcrFormat(format).catch((error) => logAppError("ocrFormat.learn", error))
          .finally(() => scheduleBrandReview(repo));
      } else scheduleBrandReview(repo);
      setCrop(false);
      setKnownBrands((old) => [...new Set([...old, brand])].sort());
      const summary = ready.length
        ? `Se guardaron ${applied.length} fichas de esta foto.`
        : `Ficha ${displayCode(patch)} guardada en el catálogo.`;
      setConfirmation(summary + (pending
        ? ` Datos compartidos completados en ${pending} ${pending === 1 ? "ficha pendiente" : "fichas pendientes"}.` : ""));
    } catch (error) {
      if (photo) {
        await Promise.allSettled([photo.photoPath, photo.thumbnailPath].map((path) => removeFile(photoUri(path)!)));
      }
      reportError(error);
    } finally {
      resumeReview();
      confirming.current = false;
      setBusy(false);
    }
  }
  async function applyTables() {
    setBusy(true);
    try {
      const cells = readyTables.flatMap((draft) => draft.cells);
      if (!(await confirm(
        "Aplicar tablas revisadas",
        `${readyTables.length} tablas revisadas. ${cells.filter((c) => c.mark === "empty").length} celdas confirmadas vacías quitarán esas tallas. Los demás productos y filas se conservan.`,
      ))) return;
      const ids = readyTables.map((draft) => draft.id);
      await repo.applyImport([], cells, ids);
      setDrafts((old) => old.filter((draft) => !ids.includes(draft.id)));
      if (activeId && ids.includes(activeId)) selectDraft(null);
      Alert.alert("Catálogo actualizado", "Se aplicaron todos los cambios confirmados.");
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
      {!!confirmation && (
        <Text accessibilityLiveRegion="polite" style={styles.note}>{confirmation}</Text>
      )}
      {drafts.map((draft, i) => (
        <View key={draft.id} style={{ gap: 8 }}>
          <View style={[styles.card, styles.row]}>
            <Button
              title={`${i + 1}. ${draft.kind === "table" ? "Tabla" : draft.patch.code ? displayCode(draft.patch) : "Ficha"} ${draft.reviewed ? "✓" : "pendiente"}`}
              secondary={activeId !== draft.id}
              onPress={() => {
                selectDraft(activeId === draft.id ? null : draft.id);
                setCrop(false);
              }}
              disabled={busy}
            />
            <Button title="Descartar" destructive disabled={busy} onPress={() => discard([draft.id])} />
          </View>
          {active && active.id === draft.id && (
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
              {active.kind === "card" && !active.splitProduct && (hasMultipleCardHeadings(active.ocr) || hasCompactLabels(active.ocr, cardLabels)) && (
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
              {active.kind === "table" ? (
                !busy && <TableEditor key={`${active.id}-${active.imageUri}`} draft={active} onChange={update} />
              ) : (
                <CardEditor draft={active} brands={knownBrands} busy={busy}
                  onChange={update} onConfirm={() => confirmCard(active)} />
              )}
            </View>
          )}
        </View>
      ))}
      {originalUri && <PhotoViewer uris={[originalUri]} initialIndex={0} onClose={() => setOriginalUri(null)} />}
      {readyTables.length > 0 && (
        <Button title={`Aplicar ${readyTables.length} tablas revisadas`} disabled={busy} onPress={applyTables} />
      )}
    </Screen>
  );
}

function CardEditor({
  draft,
  brands,
  onChange,
  onConfirm,
  busy,
}: {
  draft: ImportDraft;
  brands: string[];
  onChange: (draft: ImportDraft) => void;
  onConfirm: () => Promise<void>;
  busy: boolean;
}) {
  const { styles } = useUi();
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
      {(draft.requiresVariant || draft.patch.variant !== undefined) && (
        <Field label="Subcódigo" value={draft.patch.variant ?? ""} editable={!busy}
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
      <Button title={busy ? "Guardando ficha…" : "Confirmar revisión de ficha"}
        onPress={onConfirm} disabled={busy} />
    </View>
  );
}
