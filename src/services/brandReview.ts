import { AppState, Platform } from "react-native";
import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { canReadMissingBrand, completeBrandReview, reliableBrand, splitBrandContext, supportedVisualBrand, type VisualBrandReference } from "../domain/brandVision";
import { agreesWithVisibleSizes, cropOcrTokens, planOcrFormatRetries, readOcrFormatZone } from "../domain/ocrFormats";
import { readOcrBrand } from "../domain/importBatch";
import { readCardLabel } from "../domain/cardLabels";
import type { ImportDraft, OcrResult, SavedPhoto } from "../domain/types";
import { logAppError, logDiagnostic } from "./appDiagnostics";
import { detectCardBottom, saveCardPhoto } from "./cardPhotos";
import { photoUri, removeFile } from "./files";

type ReviewChange = { id: string; draft?: ImportDraft };
type Listener = (change: ReviewChange) => void;
const queues = new WeakMap<CatalogRepository, BrandReviewQueue>();

function queue(repo: CatalogRepository): BrandReviewQueue {
  let value = queues.get(repo);
  if (!value) {
    value = new BrandReviewQueue(repo);
    queues.set(repo, value);
  }
  return value;
}

export function scheduleBrandReview(repo: CatalogRepository): void {
  queue(repo).schedule();
}

export function pauseBrandReview(repo: CatalogRepository): () => void {
  return queue(repo).pause();
}

export function protectBrandReviewDraft(repo: CatalogRepository, id: string | null): void {
  queue(repo).protect(id);
}

export function listenBrandReview(repo: CatalogRepository, listener: Listener): () => void {
  const listeners = queue(repo).listeners;
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

class BrandReviewQueue {
  readonly listeners = new Set<Listener>();
  private readonly features = new Map<string, number[]>();
  private readonly ocrReads = new Map<string, OcrResult>();
  private readonly skipped = new Set<string>();
  private requested = false;
  private running = false;
  private pauses = 0;
  private protectedId: string | null = null;

  constructor(private readonly repo: CatalogRepository) {}

  schedule() {
    this.requested = true;
    if (this.running || !this.available()) return;
    this.running = true;
    setTimeout(() => {
      void this.run().catch((error) => logAppError("brandReview.error", error)).finally(() => {
        this.running = false;
        if (this.requested && this.available()) this.schedule();
      });
    }, 180);
  }

  pause() {
    this.pauses++;
    return () => {
      this.pauses--;
      if (this.requested) this.schedule();
    };
  }

  protect(id: string | null) {
    this.protectedId = id;
    if (!id && this.skipped.size) {
      this.skipped.clear();
      this.schedule();
    }
  }

  private available() {
    return Platform.OS === "android" && AppState.currentState === "active" && !this.pauses;
  }

  private async run() {
    if (!this.available()) return;
    this.requested = false;
    const native = nativeApi();
    const encode = native.brandEmbedding;
    // Read a single snapshot so new training examples queued during a pass take effect in the next one.
    const drafts = await this.repo.listDrafts();
    const splitBrands = splitBrandContext(drafts);
    const labels = await this.repo.listCardLabels();
    const formats = await this.repo.listOcrFormats();
    const pending = drafts.map((draft) => ({ draft, retries: planOcrFormatRetries(draft, formats, labels) }))
      .filter(({ draft, retries }) => retries.length || canReadMissingBrand(draft, labels));
    const missingBrand = drafts.filter((draft) => draft.kind === "card" && !draft.patch.brand?.trim()).length;
    const eligible = pending.filter(({ draft }) => canReadMissingBrand(draft, labels)).length;
    if (missingBrand) logDiagnostic("brandReview.start", { missingBrand, eligible, modelAvailable: Boolean(encode) });
    if (!pending.length) return;
    let references: VisualBrandReference[] | undefined;
    const loadReferences = async () => {
      const products = await this.repo.list();
      const candidates = new Map<string, Map<string, string>>();
      for (const product of [...products].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))) {
        const reference = product.brandReference;
        const brand = product.brand && supportedVisualBrand(product.brand);
        if (!brand || !reference || reference.brand !== product.brand || reference.photoPath !== product.photoPath) continue;
        const paths = candidates.get(brand) ?? new Map<string, string>();
        if (!paths.has(reference.photoPath)) paths.set(reference.photoPath, product.code.split(".")[0]);
        candidates.set(brand, paths);
      }
      const photos = new Map<string, Map<string, string>>();
      for (const [brand, paths] of candidates) {
        const chosen = new Map<string, string>();
        const families = new Set<string>();
        for (const [path, family] of paths) {
          if (families.size >= 20) break;
          if (families.has(family)) continue;
          families.add(family);
          chosen.set(path, family);
        }
        for (const [path, family] of paths) {
          if (chosen.size >= 24) break;
          chosen.set(path, family);
        }
        photos.set(brand, chosen);
      }
      const references: VisualBrandReference[] = [];
      if (encode && photos.size) {
        for (const [brand, paths] of photos) {
          for (const [path, family] of paths) {
            if (this.requested) return [];
            if (!this.available()) { this.requested = true; return []; }
            try {
              const vector = await this.embedding(photoUri(path)!, null, encode);
              if (vector) references.push({ brand, family, vector });
            } catch (error) {
              logAppError("brandReview.reference", error);
            }
            await new Promise<void>((resolve) => setTimeout(resolve, 30));
          }
        }
      }
      if (eligible) logDiagnostic("brandReview.references", {
        confirmedBrands: photos.size,
        confirmedPhotos: [...photos.values()].reduce((total, paths) => total + paths.size, 0),
        usablePhotos: references.length,
        models: new Set(references.map(({ brand, family }) => JSON.stringify([brand, family]))).size,
      });
      return references;
    };
    let inferred = 0, accepted = 0, failed = 0;
    for (const { draft, retries } of pending) {
      if (this.requested) return;
      if (!this.available()) { this.requested = true; return; }
      if (this.protectedId === draft.id) { this.skipped.add(draft.id); continue; }
      try {
        let updated = draft;
        for (const retry of retries) {
          if (this.requested || !this.available() || this.protectedId === draft.id) break;
          const { field, bounds } = retry;
          const recognize = field === "price" ? native.recognizePriceFooter : native.recognizeCompactLabel;
          const original = cropOcrTokens(draft.ocr, bounds);
          let patch = readOcrFormatZone(field, original, updated.patch, labels);
          if (!patch && recognize) {
            const key = JSON.stringify([draft.imageUri, field, bounds]);
            try {
              let local = this.ocrReads.get(key);
              if (!local) {
                local = await recognize(draft.imageUri, bounds);
                this.ocrReads.set(key, local);
                if (this.ocrReads.size > 256) {
                  const first = this.ocrReads.keys().next().value;
                  if (first !== undefined) this.ocrReads.delete(first);
                }
              }
              patch = readOcrFormatZone(field, local, updated.patch, labels);
              if (patch && field === "sizes" && !agreesWithVisibleSizes(original, patch)) patch = undefined;
            } catch (error) {
              logAppError("ocrFormat.read", error);
            }
          }
          if (!patch || Object.entries(patch).every(([key, value]) => updated.patch[key as keyof ImportDraft["patch"]] === value)) continue;
          updated = { ...updated, patch: { ...updated.patch, ...patch } };
          logDiagnostic("ocrFormat.recovered", { field });
        }
        if (this.requested) return;
        if (!this.available()) { this.requested = true; return; }
        if (this.protectedId === draft.id) { this.skipped.add(draft.id); continue; }
        if (canReadMissingBrand(updated, labels)) {
          const header = !updated.splitProduct ? readCardLabel(updated.ocr, labels)?.brand : undefined;
          let brand = header ?? readOcrBrand(updated.ocr);
          if (brand) {
            logDiagnostic("brandReview.ocr", { code: updated.patch.code, brand });
          } else if (updated.splitProduct && splitBrands.has(updated.imageUri)) {
            brand = splitBrands.get(updated.imageUri);
            logDiagnostic("brandReview.sharedSource", { code: updated.patch.code, brand });
          } else if (encode) {
            references ??= await loadReferences();
            if (references.length && !this.requested && this.available() && this.protectedId !== draft.id) {
              const uri = updated.patch.photoPath ? photoUri(updated.patch.photoPath)! : updated.imageUri;
              const vector = await this.embedding(uri, updated.patch.photoPath ? null : async () =>
                await detectCardBottom(uri, updated.ocr) ?? null, encode);
              if (vector) {
                inferred++;
                brand = reliableBrand(vector, references);
                if (brand) accepted++;
                logDiagnostic("brandReview.match", { code: updated.patch.code, outcome: brand ? "accepted" : "belowThreshold" });
              }
            }
          }
          if (brand) updated = { ...updated, patch: { ...updated.patch, brand } };
        }
        if (this.requested) return;
        if (!this.available()) { this.requested = true; return; }
        if (this.protectedId === draft.id) { this.skipped.add(draft.id); continue; }
        if (updated !== draft) await this.apply(draft, updated);
      } catch (error) {
        failed++;
        logAppError("brandReview.card", error);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
    }
    if (eligible) logDiagnostic("brandReview.finish", { inferred, accepted, failed });
  }

  private async embedding(
    uri: string,
    crop: null | (() => Promise<number | null>),
    encode: (uri: string, bottom: number | null) => Promise<number[]>,
  ) {
    const existing = this.features.get(uri);
    if (existing) return existing;
    const bottom = crop ? await crop() : null;
    if (!this.available()) return;
    const vector = await encode(uri, bottom);
    this.features.set(uri, vector);
    if (this.features.size > 256) {
      const first = this.features.keys().next().value;
      if (first !== undefined) this.features.delete(first);
    }
    return vector;
  }

  private async apply(draft: ImportDraft, updated: ImportDraft) {
    const { brand } = updated.patch;
    const card = brand ? completeBrandReview(updated, brand).card : undefined;
    if (!card) {
      if (await this.repo.replaceDraftIfUnchanged(draft, updated)) {
        for (const listener of this.listeners) listener({ id: draft.id, draft: updated });
      }
      return;
    }
    let staged: SavedPhoto | undefined;
    let used = false;
    let saved = false;
    try {
      if (!draft.patch.photoPath) staged = await saveCardPhoto(draft.imageUri, draft.ocr);
      if (this.requested) return;
      if (!this.available()) { this.requested = true; return; }
      if (this.protectedId === draft.id) { this.skipped.add(draft.id); return; }
      await this.repo.saveCompleteCard(card, async () => {
        if (!staged) throw new Error("La ficha necesita una foto para guardarse.");
        used = true;
        return staged;
      }, draft, () => !this.requested && this.available() && this.protectedId !== draft.id);
      saved = true;
      if (!draft.splitProduct) await removeFile(draft.imageUri).catch(() => undefined);
      logDiagnostic("brandReview.saved", { code: card.code, brand: card.brand, format: !!draft.patch.brand });
      for (const listener of this.listeners) listener({ id: draft.id });
    } finally {
      if (staged && (!used || !saved)) {
        await Promise.allSettled([staged.photoPath, staged.thumbnailPath].map((path) => removeFile(photoUri(path)!)));
      }
    }
  }
}
