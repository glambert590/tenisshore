const repository = "glambert590/tenisshore";
export const latestReleaseUrl = `https://api.github.com/repos/${repository}/releases/latest`;

interface ReleaseAsset {
  name: string;
  size: number;
  browser_download_url: string;
  digest?: string | null;
}

export interface ApkRelease {
  version: string;
  name: string;
  size: number;
  url: string;
  checksumUrl?: string;
  expectedHash?: string;
}

export function selectApkRelease(release: { tag_name: string; assets: ReleaseAsset[] }, installed: string): ApkRelease | undefined {
  const tag = release.tag_name;
  if (typeof tag !== "string" || !/^v?\d+\.\d+\.\d+$/.test(tag)) return;
  const version = tag.replace(/^v/, "");
  const current = installed.split(".").map(Number);
  const difference = version.split(".").map((part, i) => Number(part) - current[i]).find((part) => part !== 0);
  if (!(difference && difference > 0)) return;
  const name = `tenisshore-${version}-arm-universal.apk`;
  const base = `https://github.com/${repository}/releases/download/${tag}/`;
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const apk = assets.find((asset) => asset.name === name && asset.browser_download_url === base + name);
  if (!apk || !Number.isSafeInteger(apk.size) || apk.size <= 0) {
    throw new Error("La versión nueva aún no tiene una APK compatible publicada.");
  }
  const checksumName = name + ".sha256";
  const checksum = assets.find((asset) => asset.name === checksumName &&
    asset.browser_download_url === base + checksumName && asset.size > 0 && asset.size <= 1024);
  const expectedHash = apk.digest?.match(/^sha256:([a-f0-9]{64})$/i)?.[1].toLowerCase();
  if (!expectedHash && !checksum) throw new Error("No está disponible la suma de verificación de la APK.");
  return { version, name, size: apk.size, url: apk.browser_download_url, checksumUrl: checksum?.browser_download_url, expectedHash };
}

export function readApkChecksum(text: string, name: string): string {
  const match = text.trim().match(/^([a-f0-9]{64})[ \t]+\*?(\S+)$/i);
  if (!match || match[2] !== name) throw new Error("La suma de verificación no corresponde a la APK.");
  return match[1].toLowerCase();
}
