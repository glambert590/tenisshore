import type { PhotoBounds } from "../domain/splitCards";
import * as FS from "expo-file-system/legacy";
import { manipulateAsync, SaveFormat } from "expo-image-manipulator";
import { uuid } from "expo-modules-core";

export const rootUri = FS.documentDirectory ?? "";
export function photoUri(relative: string | null): string | null {
  return relative ? rootUri + relative : null;
}
export async function ensureFolders(): Promise<void> {
  if (!rootUri)
    throw new Error("No se puede abrir el almacenamiento del teléfono.");
  await FS.makeDirectoryAsync(rootUri + "photos", { intermediates: true });
  await FS.makeDirectoryAsync(rootUri + "imports", { intermediates: true });
}
export async function keepImage(
  uri: string,
  width: number,
  height: number,
): Promise<string> {
  await ensureFolders();
  const result = await manipulateAsync(
    uri,
    [
      {
        resize:
          width >= height
            ? { width: Math.min(width, 3000) }
            : { height: Math.min(height, 3000) },
      },
    ],
    { compress: 0.95, format: SaveFormat.JPEG },
  );
  const dest = `${rootUri}imports/${uuid.v4()}.jpg`;
  try {
    await FS.copyAsync({ from: result.uri, to: dest });
    return dest;
  } finally {
    if (result.uri !== uri) await removeFile(result.uri).catch(() => undefined);
  }
}
export async function savePhoto(
  uri: string,
  crop?: number | PhotoBounds,
): Promise<{ photoPath: string; thumbnailPath: string }> {
  await ensureFolders();
  const id = uuid.v4();
  const photoPath = `photos/${id}.jpg`;
  const thumbnailPath = `photos/${id}-thumb.jpg`;
  const temporary: string[] = [];
  try {
    const source = await manipulateAsync(uri, [], { compress: 0.9, format: SaveFormat.JPEG });
    temporary.push(source.uri);
    const bounds = typeof crop === "number" ? { left: 0, top: 0, right: 1, bottom: crop } : crop;
    const originX = Math.floor(source.width * (bounds?.left ?? 0));
    const originY = Math.floor(source.height * (bounds?.top ?? 0));
    const width = Math.max(1, Math.floor(source.width * (bounds?.right ?? 1)) - originX);
    const height = Math.max(1, Math.floor(source.height * (bounds?.bottom ?? 1)) - originY);
    const main = await manipulateAsync(
      source.uri,
      [
        ...(bounds ? [{ crop: { originX, originY, width, height } }] : []),
        { resize: width >= height ? { width: Math.min(1400, width) } : { height: Math.min(1400, height) } },
      ],
      { compress: 0.88, format: SaveFormat.JPEG },
    );
    temporary.push(main.uri);
    const thumb = await manipulateAsync(
      main.uri,
      [{ resize: { width: Math.min(320, main.width) } }],
      { compress: 0.8, format: SaveFormat.JPEG },
    );
    temporary.push(thumb.uri);
    await FS.copyAsync({ from: main.uri, to: rootUri + photoPath });
    await FS.copyAsync({ from: thumb.uri, to: rootUri + thumbnailPath });
    return { photoPath, thumbnailPath };
  } catch (error) {
    await Promise.allSettled([photoPath, thumbnailPath].map((path) => removeFile(rootUri + path)));
    throw error;
  } finally {
    await Promise.allSettled(temporary.filter((file) => file !== uri).map(removeFile));
  }
}
export async function saveCatalogPhoto(uri: string): Promise<string> {
  await ensureFolders();
  const original = await manipulateAsync(uri, [], { format: SaveFormat.JPEG });
  let reduced: Awaited<ReturnType<typeof manipulateAsync>> | undefined;
  const path = `photos/${uuid.v4()}.jpg`;
  try {
    reduced = await manipulateAsync(
      original.uri,
      [{ resize: original.width >= original.height
        ? { width: Math.min(1400, original.width) }
        : { height: Math.min(1400, original.height) } }],
      { compress: 0.86, format: SaveFormat.JPEG },
    );
    await FS.copyAsync({ from: reduced.uri, to: rootUri + path });
    return path;
  } catch (error) {
    await removeFile(rootUri + path).catch(() => undefined);
    throw error;
  } finally {
    await Promise.allSettled(
      [original.uri, reduced?.uri].filter((file): file is string => Boolean(file) && file !== uri)
        .map(removeFile),
    );
  }
}

export async function removeFile(uri: string): Promise<void> {
  await FS.deleteAsync(uri, { idempotent: true });
}
