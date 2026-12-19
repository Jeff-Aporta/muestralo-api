/**
 * Guardia contra FUGA DE PROMPT en las respuestas del bot.
 *
 * Con modelos pequeños pasa: de vez en cuando el modelo, en lugar de contestar, recita el propio prompt — y a veces
 * TRADUCIDO o parafraseado. Se vio en producción una respuesta que arrancaba con "¡Hola! Colombian Spanish, brief,
 * friendly. The…": eso no es una respuesta, es el prompt en inglés.
 *
 * Por eso NO se detecta con frases de un idioma. Dos comprobaciones que no dependen del idioma:
 *   1. POR FORMATO: una respuesta de WhatsApp nunca trae encabezados markdown (`#`), los delimitadores del prompt
 *      (`<<<` / `>>>`) ni nombres internos del código (`REGLAS_CANAL`, `armarPrompt`…).
 *   2. POR SIGNIFICADO: cada frase de la respuesta se compara (coseno de embeddings multilingües bge-m3, el
 *      embebedor local del clasificador) con las reglas del prompt. Si una frase se parece a una regla
 *      (≥ `UMBRAL_FUGA`, medido: las fugas dan 0,82–0,95 y las respuestas normales ≤ 0,67), es una fuga, en el
 *      idioma que sea.
 * Si el embebedor no está, queda la comprobación por formato. Una frase que fuga se quita; si no queda nada útil, se
 * descarta la respuesta y se reintenta (y a la segunda, un respaldo humano).
 */
import { logFailure } from "../core/log.ts";

/** El parecido a partir del cual una frase es una regla recitada. */
export const UMBRAL_LEAK = 0.78;

/** Lo que nunca va en una respuesta de WhatsApp (formato del prompt y nombres del código, no idioma). */
const FORMAT_OF_PROMPT = /(^|\n)\s*#{1,6}\s|<<<|>>>|\b(REGLAS_CANAL|REGLA_SEGURIDAD|REGLA_CALMA|POLITICA_CANAL|PROMPT_[A-Z_]+|armarPrompt|bloqueRemitente|bloquePrecaucion)\b/;

/** Pide vectores (normalizados) para unos textos; `null` si no hay embebedor. */
export type Embebedor = (texts: string[]) => Promise<number[][] | null>;

/** El embebedor local (el del clasificador: `POST /embeber`). */
/**
 * El embebedor local (el del clasificador).
 *
 * EL CORTE ES LARGO (8 s): con 2,5 s, con el VPS cargado, el embebedor «abortaba» y la revisión de la fuga se
 * quedaba solo con la comprobación de formato: una respuesta que recita el prompt se colaba (medido el
 * 2-dic-2026). Perder una fuga es peor que tardar un poco más.
 */
export function createEmbebedorLocal(url = "http://127.0.0.1:8087", timeoutMs = 8000): Embebedor {
  const route = `${url.replace(/\/+$/, "")}/embeber`;
  return async (texts) => {
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), timeoutMs);
    try {
      const res = await fetch(route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ inputs: texts }), signal: corte.signal });
      if (!res.ok) return null;
      const v = await res.json();
      return Array.isArray(v) && v.length === texts.length ? v as number[][] : null;
    } catch (e) {
      logFailure("embebedor_local", e);
      return null;
    } finally {
      clearTimeout(reloj);
    }
  };
}

/** ¿La respuesta trae formato del prompt? (encabezados, delimitadores o nombres del código). */
export function tieneFormatOfPrompt(text: string): boolean {
  return FORMAT_OF_PROMPT.test(text ?? "");
}

/** Las frases de una respuesta (por puntos, signos y saltos de línea). */
export function phrasesOf(text: string): string[] {
  return (text ?? "").split(/(?<=[.!?。！？])\s+|\n+/u).map((f) => f.trim()).filter(Boolean);
}

/** Las reglas del prompt contra las que se compara (frases de más de 25 caracteres, sin viñetas ni encabezados). */
export function rulesOf(...bloques: string[]): string[] {
  return bloques.flatMap((b) => (b ?? "").split("\n")).map((l) => l.replace(/^[-#*\s]+/, "").trim()).filter((l) => l.length > 25);
}

const coseno = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/**
 * Revisa la respuesta: devuelve si hubo fuga y el texto LIMPIO (sin las frases que fugan; "" si no queda nada útil).
 * `reglas` = las frases del prompt (`reglasDe(...)`); `embeber` = el embebedor (o null: solo formato).
 */
export async function reviewLeak(text: string, rules: string[], embeber: Embebedor | null): Promise<{ fuga: boolean; texto: string }> {
  const t = (text ?? "").trim();
  if (!t) return { fuga: false, texto: "" };
  const phrases = phrasesOf(t);
  const malas = new Set<number>();
  phrases.forEach((f, i) => {
    if (tieneFormatOfPrompt(f)) malas.add(i);
  });
  if (embeber && rules.length) {
    const candidatas = phrases.map((f, i) => ({ f, i })).filter(({ f, i }) => !malas.has(i) && f.length > 20);
    if (candidatas.length) {
      const v = await embeber([...rules, ...candidatas.map((c) => c.f)]).catch(() => null);
      if (v) {
        const vr = v.slice(0, rules.length);
        candidatas.forEach((c, k) => {
          const vf = v[rules.length + k]!;
          if (Math.max(...vr.map((r) => coseno(r, vf))) >= UMBRAL_LEAK) malas.add(c.i);
        });
      }
    }
  }
  if (!malas.size) return { fuga: false, texto: t };
  const resto = phrases.filter((_, i) => !malas.has(i)).join(" ").trim();
  // Lo que queda tiene que ser una respuesta, no un saludo suelto («¡Hola!»).
  return { fuga: true, texto: resto.replace(/[^\p{L}\p{N}]/gu, "").length >= 15 ? resto : "" };
}
