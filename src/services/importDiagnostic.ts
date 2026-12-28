import * as Sharing from "expo-sharing";
import { nativeApi } from "../../modules/tenisshore-native";
import type { ImportDraft } from "../domain/types";

export async function shareImportDiagnostic(draft: ImportDraft): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new Error("No hay una aplicación disponible para compartir el diagnóstico.");
  const native = nativeApi();
  const sample = await native.sampleProductSheet?.(draft.imageUri).catch(() => undefined);
  const zip = await native.createImportDiagnostic(draft.imageUri, JSON.stringify({
    version: 1,
    ocr: draft.ocr,
    patch: {
      code: draft.patch.code,
      variant: draft.patch.variant,
      brand: draft.patch.brand,
      priceCents: draft.patch.priceCents,
      availableSizes: draft.patch.availableSizes,
      sizeUnit: draft.patch.sizeUnit,
    },
    splitProduct: Boolean(draft.splitProduct),
    requiresVariant: Boolean(draft.requiresVariant),
    importEvents: draft.diagnostics ?? null,
    sample,
  }));
  await Sharing.shareAsync(zip, { mimeType: "application/zip", dialogTitle: "Compartir diagnóstico de importación" });
}
