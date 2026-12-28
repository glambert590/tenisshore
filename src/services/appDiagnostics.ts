import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { Social } from "react-native-share";
import { Platform } from "react-native";
import config from "../../app.json";
import { nativeApi } from "../../modules/tenisshore-native";
import type { ImportDraft } from "../domain/types";

export const isPreview = process.env.EXPO_PUBLIC_TENISSHORE_PREVIEW === "1";
export const appVersion = isPreview
  ? process.env.EXPO_PUBLIC_TENISSHORE_PREVIEW_VERSION ?? `${config.expo.version}-prueba.1`
  : config.expo.version;

const segmentBytes = 256 * 1024;

function logFiles() {
  return {
    current: new File(Paths.document, "diagnostico-actual.jsonl"),
    previous: new File(Paths.document, "diagnostico-anterior.jsonl"),
  };
}

function redact(text: string): string {
  return text
    .replace(/(?:file|content|https?):\/\/[^\s)]+/gi, "[ubicación]")
    .replace(/\/(?:data|storage|sdcard)\/[^\s)]+/gi, "[archivo local]")
    .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "[correo]");
}

export function logDiagnostic(event: string, details: Record<string, unknown> = {}): void {
  if (Platform.OS === "web") return;
  try {
    const { current, previous } = logFiles();
    const line = JSON.stringify(
      { time: new Date().toISOString(), appVersion, event, details },
      (_key, value: unknown) => typeof value === "string" ? redact(value) : value,
    );
    if (line.length > 8192) return;
    if (current.size >= segmentBytes) {
      if (previous.exists) previous.delete();
      current.move(previous);
    }
    const target = logFiles().current;
    if (!target.exists) target.create();
    target.write(line + "\n", { append: true });
  } catch {
    // A diagnostic write must never interrupt the action being recorded.
  }
}

export function logAppError(event: string, error: unknown): void {
  logDiagnostic(event, {
    type: error instanceof Error ? redact(error.name).slice(0, 80) : "Error",
    message: redact(error instanceof Error ? error.message : String(error)).slice(0, 500),
    stack: error instanceof Error ? redact(error.stack?.split("\n").slice(1, 13).join("\n") ?? "").slice(0, 2000) : undefined,
  });
}

let installed = false;
export function installAppErrorLogging(): void {
  const errorUtils = (globalThis as typeof globalThis & {
    ErrorUtils?: {
      getGlobalHandler(): (error: unknown, fatal?: boolean) => void;
      setGlobalHandler(handler: (error: unknown, fatal?: boolean) => void): void;
    };
  }).ErrorUtils;
  if (installed || !errorUtils) return;
  const original = errorUtils.getGlobalHandler();
  errorUtils.setGlobalHandler((error, fatal) => {
    try {
      logAppError(fatal ? "javascript.fatal" : "javascript.error", error);
    } finally {
      original(error, fatal);
    }
  });
  installed = true;
}

function supportContactFile() {
  return new File(Paths.document, "diagnostico-contacto.txt");
}

export function readSupportWhatsApp(): string {
  if (Platform.OS === "web") return "";
  const file = supportContactFile();
  return file.exists ? file.textSync().trim() : "";
}

export function saveSupportWhatsApp(value: string): string {
  const number = value.replace(/[\s()+-]/g, "");
  if (!/^[1-9]\d{6,14}$/.test(number)) {
    throw new Error("Escribe el número de WhatsApp con el código del país.");
  }
  const file = supportContactFile();
  if (!file.exists) file.create();
  file.write(number);
  return number;
}

function describePendingImport(draft: ImportDraft) {
  return {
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
  };
}

export async function shareAppDiagnostics(channel: "whatsapp" | "other" = "other", drafts?: readonly ImportDraft[]): Promise<void> {
  let whatsAppNumber: string | undefined;
  let social: Social.Whatsapp | Social.Whatsappbusiness | undefined;
  let whatsAppShare: typeof import("react-native-share").default | undefined;
  if (channel === "whatsapp") {
    whatsAppNumber = readSupportWhatsApp();
    if (!whatsAppNumber) throw new Error("Guarda el número de soporte en Ajustes → Diagnóstico.");
    const { default: Share, Social } = await import("react-native-share");
    whatsAppShare = Share;
    const regular = await Share.isPackageInstalled("com.whatsapp");
    if (regular.isInstalled) social = Social.Whatsapp;
    else if ((await Share.isPackageInstalled("com.whatsapp.w4b")).isInstalled) social = Social.Whatsappbusiness;
    else throw new Error("WhatsApp no está instalado. Usa «Otras opciones de envío».");
  } else if (!(await Sharing.isAvailableAsync())) {
    throw new Error("No hay una aplicación disponible para compartir el reporte.");
  }
  const { previous, current } = logFiles();
  const entries = [previous, current].flatMap((file) => file.exists
    ? file.textSync().split("\n").flatMap((line) => {
        if (!line) return [];
        try { return [JSON.parse(line) as unknown]; } catch { return []; }
      })
    : []);
  if (!entries.length && !drafts?.length) throw new Error("Todavía no hay eventos ni fichas pendientes que compartir.");
  const device = Platform.OS === "android"
    ? { model: Platform.constants.Model, manufacturer: Platform.constants.Manufacturer }
    : {};
  const report = {
    schema: drafts ? 2 : 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    platform: Platform.OS,
    platformVersion: Platform.Version,
    device,
    entries,
  };
  let uri: string;
  let mimeType: string;
  if (drafts) {
    const images = new Map<string, number>();
    const pending = drafts.map((draft) => {
      if (!images.has(draft.imageUri)) images.set(draft.imageUri, images.size + 1);
      return {
        id: draft.id,
        kind: draft.kind,
        reviewed: draft.reviewed,
        image: `fotos/${images.get(draft.imageUri)}.jpg`,
        ...describePendingImport(draft),
      };
    });
    uri = await nativeApi().createAppDiagnostic(JSON.stringify({ ...report, pending }), [...images.keys()]);
    mimeType = "application/zip";
  } else {
    const file = new File(Paths.cache, "tenisshore-reporte.json");
    if (!file.exists) file.create();
    file.write(JSON.stringify(report, null, 2));
    uri = file.uri;
    mimeType = "application/json";
  }
  if (whatsAppShare && social && whatsAppNumber) {
    try {
      const options = {
        social,
        whatsAppNumber,
        url: uri,
        type: mimeType,
        failOnCancel: false,
      };
      await whatsAppShare.shareSingle(options);
    } catch (error) {
      if (error instanceof Error && /cancel|dismiss/i.test(error.message)) return;
      throw error;
    }
    return;
  }
  await Sharing.shareAsync(uri, { mimeType, dialogTitle: "Enviar reporte de Tenisshore" });
}
