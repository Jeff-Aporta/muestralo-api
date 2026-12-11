/** Logs JSON de una línea (journalctl los guarda tal cual). Nunca se loguea un token ni un secreto. */

/** Un evento informativo. */
export function log(evento: string, datos: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ts: new Date().toISOString(), nivel: "info", evento, ...datos }));
}

/** Un error (no tumba el proceso: quien llama decide). */
export function logError(evento: string, error: unknown, datos: Record<string, unknown> = {}): void {
  const mensaje = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ ts: new Date().toISOString(), nivel: "error", evento, error: mensaje.slice(0, 1000), ...datos }));
}
