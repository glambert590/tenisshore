import { AppState, Platform } from "react-native";
import { nativeApi } from "../../modules/tenisshore-native";
import type { CatalogRepository } from "../data/repository";
import { canReadMissingBrand, completeBrandReview, reliableBrand, supportedVisualBrand } from "../domain/brandVision";
import { readCardLabel } from "../domain/cardLabels";
import type { ImportDraft, SavedPhoto } from "../domain/types";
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
    const encode = nativeApi().brandEmbedding;
    if (!encode) return;
    const drafts = await this.repo.listDrafts();
    const labels = await this.repo.listCardLabels();
    const pending = drafts.filter((draft) => canReadMissingBrand(draft, labels));
    if (!pending.length) return;
    const products = await this.repo.list();
    const photos = new Map<string, Set<string>>();
    for (const product of [...products].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""))) {
      const reference = product.brandReference;
      const brand = product.brand && supportedVisualBrand(product.brand);
      if (!brand || !reference || reference.brand !== product.brand || reference.photoPath !== product.photoPath) continue;
      const paths = photos.get(brand) ?? new Set<string>();
      if (paths.size >= 16) continue;
      paths.add(reference.photoPath);
      photos.set(brand, paths);
    }
    const references: { brand: string; vector: number[] }[] = [];
    if (photos.size >= 2) {
      for (const [brand, paths] of photos) {
        for (const path of paths) {
          if (this.requested) return;
          if (!this.available()) { this.requested = true; return; }
          try {
            const vector = await this.embedding(photoUri(path)!, null, encode);
            if (vector) references.push({ brand, vector });
          } catch (error) {
            logAppError("brandReview.reference", error);
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 30));
        }
      }
    }
    const usableReferences = new Set(references.map(({ brand }) => brand)).size >= 2;
    for (const draft of pending) {
      if (this.requested) return;
      if (!this.available()) { this.requested = true; return; }
      if (this.protectedId === draft.id) { this.skipped.add(draft.id); continue; }
      try {
        const printed = !draft.splitProduct ? readCardLabel(draft.ocr, labels)?.brand : undefined;
        let brand = printed;
        if (!brand && usableReferences) {
          const uri = draft.patch.photoPath ? photoUri(draft.patch.photoPath)! : draft.imageUri;
          const vector = await this.embedding(uri, draft.patch.photoPath ? null : async () =>
            await detectCardBottom(uri, draft.ocr) ?? null, encode);
          if (vector) brand = reliableBrand(vector, references);
        }
        if (this.requested) return;
        if (!this.available()) { this.requested = true; return; }
        if (this.protectedId === draft.id) { this.skipped.add(draft.id); continue; }
        if (brand) await this.apply(draft, brand);
      } catch (error) {
        logAppError("brandReview.card", error);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 80));
    }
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

  private async apply(draft: ImportDraft, brand: string) {
    const { updated, card } = completeBrandReview(draft, brand);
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
      logDiagnostic("brandReview.saved", { code: card.code, brand: card.brand });
      for (const listener of this.listeners) listener({ id: draft.id });
    } finally {
      if (staged && (!used || !saved)) {
        await Promise.allSettled([staged.photoPath, staged.thumbnailPath].map((path) => removeFile(photoUri(path)!)));
      }
    }
  }
}
