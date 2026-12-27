import * as FS from "expo-file-system/legacy";
import { nativeApi } from "../../modules/tenisshore-native";
import { latestReleaseUrl, readApkChecksum, selectApkRelease, type ApkRelease } from "../domain/apkRelease";

async function get(url: string) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { Accept: "*/*" } });
    return { status: response.status, ok: response.ok, body: response.ok ? await response.text() : "" };
  } finally {
    clearTimeout(timeout);
  }
}

export async function findAppUpdate(installed: string) {
  const response = await get(latestReleaseUrl);
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("No se pudo consultar la última versión de Tenisshore.");
  return selectApkRelease(JSON.parse(response.body), installed);
}

let preparing = false;
export async function prepareApkUpdate(release: ApkRelease, onProgress: (percent: number) => void): Promise<string> {
  const root = FS.cacheDirectory;
  if (!root) throw new Error("No se pudo acceder al almacenamiento de descargas.");
  if (preparing) throw new Error("Ya se está descargando una actualización.");
  const folder = root + "updates/";
  const uri = folder + release.name;
  const temporary = uri + ".part";
  preparing = true;
  try {
    let hash = release.expectedHash;
    if (!hash && release.checksumUrl) {
      const checksum = await get(release.checksumUrl);
      if (!checksum.ok) throw new Error("No se pudo descargar la suma de verificación.");
      hash = readApkChecksum(checksum.body, release.name);
    }
    if (!hash) throw new Error("No está disponible la suma de verificación de la APK.");
    const expectedHash = hash;
    await FS.makeDirectoryAsync(folder, { intermediates: true });
    for (const entry of await FS.readDirectoryAsync(folder)) {
      if (entry !== release.name) await FS.deleteAsync(folder + entry, { idempotent: true });
    }
    const verify = async (path: string) => {
      const info = await FS.getInfoAsync(path);
      return info.exists && !info.isDirectory && info.size === release.size && await nativeApi().verifyUpdateApk(path, expectedHash);
    };
    if (await verify(uri)) {
      onProgress(100);
      return uri;
    }
    await FS.deleteAsync(uri, { idempotent: true });
    const download = FS.createDownloadResumable(release.url, temporary, {}, ({ totalBytesWritten }) => {
      onProgress(Math.min(99, Math.floor(totalBytesWritten * 100 / release.size)));
    });
    const result = await download.downloadAsync();
    if (result?.status !== 200) throw new Error("No se pudo completar la descarga de la APK.");
    if (!(await verify(temporary))) throw new Error("La APK descargada no coincide con la versión publicada.");
    await FS.moveAsync({ from: temporary, to: uri });
    onProgress(100);
    return uri;
  } finally {
    await FS.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
    preparing = false;
  }
}
