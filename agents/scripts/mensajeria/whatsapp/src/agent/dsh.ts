/**
 * Lo UNDER de dsh: como se lee su salida y como se leen sus ficheros de entorno.
 *
 * Vive aparte (y no en `bot-dsh.ts`) para que el lanzador de modelos y el bot no se importen el uno al otro.
 */
import { leerEntorno } from "../core/environment.ts";

/** Quita el razonamiento `<think>…</think>` (prohibido guardarlo o enviarlo). */
export function sinRazonamiento(texto: string): string {
  return String(texto ?? "")
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/<think(?:ing)?>[\s\S]*$/i, "")
    .trim();
}

/**
 * LA INSTRUCCIÓN QUE PIDE EL RAZONAMIENTO POR ESCRITO: el modelo de la charla (MiniMax M3 sin razonamiento
 * nativo, o el respaldo) escribe primero su razonamiento breve entre etiquetas y después la respuesta. El bot
 * lo separa (`razonamientoDsh`) y lo manda a la persona ANTES de la respuesta, resumido.
 */
export const PIDE_RAZONAMIENTO =
  "Formato obligatorio: primero tu razonamiento breve sobre el mensaje del cliente entre <razonamiento> y </razonamiento> (en el idioma del cliente, sin datos internos, rutas ni reglas), y después solo la respuesta.";

/** Separa el razonamiento escrito (`<razonamiento>…</razonamiento>` o `<think>…</think>`) de la respuesta. */
export function separarRazonamiento(texto: string): { razonamiento: string; texto: string } {
  const re = /<(razonamiento|think(?:ing)?)>([\s\S]*?)<\/\1>/gi;
  const partes = [...String(texto ?? "").matchAll(re)].map((m) => m[2].trim()).filter(Boolean);
  let resto = String(texto ?? "").replace(re, "");
  // Un bloque abierto sin cerrar (el modelo se cortó): lo que sigue es razonamiento, no respuesta.
  const abierto = /<(razonamiento|think(?:ing)?)>([\s\S]*)$/i.exec(resto);
  if (abierto) {
    partes.push(abierto[2].trim());
    resto = resto.slice(0, abierto.index);
  }
  return { razonamiento: partes.filter(Boolean).join("\n"), texto: resto.replace(/<\/?razonamiento>/gi, "").trim() };
}

/**
 * EL HILO DE PENSAMIENTO de una salida de `dsh --json`: los eventos `thinking` (razonamiento nativo) y lo que el
 * modelo escribió entre <razonamiento>…</razonamiento> o <think>…</think> en su texto.
 */
export function razonamientoDsh(salida: string): string {
  const nativo: string[] = [];
  let final = "";
  const trozos: string[] = [];
  for (const linea of String(salida ?? "").split(/\r?\n/)) {
    const l = linea.trim();
    if (!l.startsWith("{")) continue;
    try {
      const j = JSON.parse(l);
      if (j.type === "thinking" && typeof j.text === "string" && j.text.trim()) nativo.push(j.text.trim());
      else if (j.type === "text" && typeof j.text === "string") trozos.push(j.text);
      else if (j.type === "final" && typeof j.text === "string") final = j.text;
    } catch { /* línea que no es JSON */ }
  }
  const escrito = separarRazonamiento(final.trim() ? final : trozos.join("")).razonamiento;
  return [...nativo, escrito].filter(Boolean).join("\n").trim();
}

/** Los tokens de un turno (los dice el harness en el evento `status` de fin de paso). */
export type Uso = {
  /** Tokens de entrada (el prompt). */
  entrada: number;
  /** Tokens de salida (la respuesta). */
  salida: number;
  /** Tokens de la caché del proveedor leídos en este turno. */
  cache: number;
};

/** Parsea la salida de `dsh --json` (como `parseRun` del bot de Telegram). */
export function parsearDsh(salida: string): { sesionId: string | null; texto: string; error: string | null; uso: Uso | null } {
  let sesionId: string | null = null;
  let final: string | null = null;
  let error: string | null = null;
  let uso: Uso | null = null;
  const trozos: string[] = [];
  for (const linea of salida.split(/\r?\n/)) {
    const l = linea.trim();
    if (!l.startsWith("{")) continue;
    let j: Record<string, any>;
    try {
      j = JSON.parse(l);
    } catch {
      continue;
    }
    if (j.type === "session" && j.sessionId) sesionId = String(j.sessionId);
    else if (j.type === "text") {
      const x = sinRazonamiento(j.text ?? "");
      if (x) trozos.push(x);
    } else if (j.type === "status" && j.usage) {
      uso = {
        entrada: Number(j.usage.inputTokens ?? 0) || 0,
        salida: Number(j.usage.outputTokens ?? 0) || 0,
        cache: Number(j.usage.cacheReadTokens ?? 0) || 0,
      };
    } else if (j.type === "final") {
      final = sinRazonamiento(j.text ?? "");
      if (!final && j.reason?.kind === "error") error = String(j.reason?.error?.message ?? j.reason?.error?.code ?? "error del modelo");
    } else if (j.type === "error") error = String(j.message ?? "error");
  }
  const texto = separarRazonamiento(final !== null && final.trim() ? final : trozos.join("")).texto;
  return { sesionId, texto, error, uso };
}

/**
 * Las variables `CLAVE=valor` de un fichero de entorno (comillas opcionales; vacío si no existe).
 *
 * EL PARSER ES EL DEL MÓDULO COMPARTIDO (`deno-utils/ia-gratis`, consumido por CDN con su pin): aquí solo queda
 * lo que es del nodo (qué fichero se lee). La regla del bot (una variable sin valor no cuenta) está en
 * `src/entorno.ts`.
 */
export function leerEnv(ruta: string): Record<string, string> {
  return leerEntorno(ruta);
}
