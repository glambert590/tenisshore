import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import config from "../../app.json";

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

export async function shareAppDiagnostics(): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error("No hay una aplicación disponible para compartir el reporte.");
  }
  const { previous, current } = logFiles();
  const entries = [previous, current].flatMap((file) => file.exists
    ? file.textSync().split("\n").flatMap((line) => {
        if (!line) return [];
        try { return [JSON.parse(line) as unknown]; } catch { return []; }
      })
    : []);
  if (!entries.length) throw new Error("Todavía no hay eventos registrados en este teléfono.");
  const device = Platform.OS === "android"
    ? { model: Platform.constants.Model, manufacturer: Platform.constants.Manufacturer }
    : {};
  const report = new File(Paths.cache, "tenisshore-reporte.json");
  if (!report.exists) report.create();
  report.write(JSON.stringify({
    schema: 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    platform: Platform.OS,
    platformVersion: Platform.Version,
    device,
    entries,
  }, null, 2));
  await Sharing.shareAsync(report.uri, { mimeType: "application/json", dialogTitle: "Enviar reporte de Tenisshore" });
}
