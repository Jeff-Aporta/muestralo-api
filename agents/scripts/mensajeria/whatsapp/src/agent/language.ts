/**
 * EL IDIOMA DEL CLIENTE: lo deduce el MODELO (no hay listas de palabras ni detectores).
 *
 * POR QUÉ HACE FALTA DETECTARLO: la regla del idioma (`REGLA_IDIOMA`, `src/bot-dsh.ts`) le pide al modelo que
 * conteste en el idioma del cliente, pero el modelo se equivoca cuando todo el contexto (el contrato de la app, las
 * reglas de la raíz, los datos verificados) está en español: contesta en español a quien escribió en inglés. Medido
 * el 2-dic-2026 con el modelo de verdad: el insulto en inglés salía en español, y el mismo texto fijo unas veces
 * salía en inglés y otras en español.
 *
 * ASÍ QUE EL MODELO DICE QUÉ IDIOMA ES (un turno corto) y ese idioma se le da POR SU NOMBRE al que redacta: no hay
 * listas de idiomas ni comparaciones con palabras: el que lo dice es el modelo.
 *
 * Si el modelo no sabe (o falla), no se dice nada: el redactor decide con su regla, como antes.
 */
import { logError } from "../core/log.ts";
import type { Lanzador } from "./launcher.ts";

/** El prompt del modelo que dice en qué idioma escribió el cliente. */
export const PROMPT_IDIOMA = [
  "Dime en que idioma esta escrito el mensaje de un cliente.",
  "",
  "Responde SOLO con el nombre del idioma, en español y en minúsculas (por ejemplo: ingles, español, portugues, frances).",
  "- Si el mensaje mezcla idiomas, el idioma principal (el que más usa).",
  "- Si de verdad no se sabe, responde: desconocido.",
].join("\n");

/**
 * El idioma que sale del modelo (`null` si no se sabe o si no es un nombre de idioma).
 *
 * QUÉ MIRA: que sea una o dos palabras (un nombre de idioma) y no una frase. No mira QUÉ idioma es: cualquier
 * idioma vale (el bot no ata a una lista de idiomas).
 */
export function normalizaIdioma(texto: string): string | null {
  const s = String(texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/[.!?]+$/, "");
  if (!s || s.length > 24) return null;
  if (!/^[a-z]+( [a-z]+)?$/.test(s)) return null;
  if (s === "desconocido" || s === "unknown" || s === "no se" || s === "no saber") return null;
  return s;
}

/** El que dice en qué idioma está el mensaje del cliente (null si no se sabe). */
export type DetectorIdioma = (texto: string) => Promise<string | null>;

/** Crea el detector con un lanzador de modelos. */
export function crearDetectorIdioma(
  lanzador: Lanzador,
  op: { modelo: string; perfil: string; timeoutMs?: number },
): DetectorIdioma {
  return async (texto: string): Promise<string | null> => {
    const t = String(texto ?? "").trim().slice(0, 2000);
    if (!t) return null;
    try {
      const r = await lanzador({
        modelo: op.modelo,
        perfil: op.perfil,
        prompt: `${PROMPT_IDIOMA}\n\n## Mensaje del cliente\n${t}`,
        timeoutMs: op.timeoutMs ?? 30_000,
      });
      return normalizaIdioma(r.texto);
    } catch (e) {
      logError("idioma_error", e);
      return null;
    }
  };
}
