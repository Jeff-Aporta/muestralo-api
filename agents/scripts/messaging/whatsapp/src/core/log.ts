/** Logs JSON de una línea (journalctl los guarda tal cual). Nunca se loguea un token ni un secreto. */

/** Un evento informativo. */
export function log(event: string, data: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), nivel: "info", evento: event, ...data }));
}

/** Un error (no tumba el proceso: quien llama decide). */
export function logError(event: string, error: unknown, data: Record<string, unknown> = {}): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ ts: new Date().toISOString(), nivel: "error", evento: event, error: message.slice(0, 1000), ...data }));
}
