import type { ImportDiagnosticEvent } from "./types.ts";

export function importError(stage: ImportDiagnosticEvent["stage"], error: unknown): ImportDiagnosticEvent {
  const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code.slice(0, 80)
    : undefined;
  const detail = (error instanceof Error ? error.message : String(error))
    .replace(/file:\/\/[^\s]+/g, "[archivo local]").slice(0, 300);
  return { stage, outcome: "error", detail, ...(code ? { code } : {}) };
}
