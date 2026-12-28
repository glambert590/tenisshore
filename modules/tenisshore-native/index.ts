import { requireOptionalNativeModule } from "expo-modules-core";
import type { ImageSample } from "../../src/domain/cardCrop";
import type { OcrResult } from "../../src/domain/types";

export interface NativeApi {
  verifyUpdateApk(uri: string, expectedHash: string): Promise<boolean>;
  installUpdateApk(uri: string): Promise<boolean>;
  openUpdatePermission(): Promise<void>;
  sampleProductSheet?(uri: string): Promise<ImageSample>;
  sampleCardPhoto?(uri: string): Promise<ImageSample>;
  recognizeCompactLabel?(uri: string, bounds: [number, number, number, number]): Promise<OcrResult>;
  recognizePriceFooter?(uri: string, bounds: [number, number, number, number]): Promise<OcrResult>;
  brandEmbedding?(uri: string, bottom: number | null): Promise<number[]>;
  recognize(uri: string): Promise<OcrResult>;
  photoSignature(uri: string): Promise<{ aspect: number; pixels: number[] }>;
  validateImage(uri: string): Promise<void>;
  rectify(
    uri: string,
    corners: number[],
  ): Promise<{ uri: string; width: number; height: number }>;
  renderCard(
    uri: string,
    brand: string,
    code: string,
    price: string,
    sizes: string,
  ): Promise<string>;
  createAppDiagnostic(report: string, imageUris: string[]): Promise<string>;
  createBackup(
    manifest: string,
    rootUri: string,
    relativePaths: string[],
  ): Promise<string>;
  extractBackup(
    zipUri: string,
  ): Promise<{ folderUri: string; manifestJson: string }>;
}
export function nativeApi(): NativeApi {
  const module = requireOptionalNativeModule<NativeApi>("TenisshoreNative");
  if (!module)
    throw new Error(
      "Instala la compilación Android de Tenisshore. Esta función no está disponible en Expo Go.",
    );
  return module;
}
