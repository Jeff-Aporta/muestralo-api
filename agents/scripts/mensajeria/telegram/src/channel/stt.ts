/**
 * EL STT DEL BOT DE TELEGRAM: la nota de voz se transcribe con el MÓDULO COMPARTIDO `ia-gratis` del repo
 * público `Jeff-Aporta/deno-utils` — **la misma función que usa el bot de WhatsApp** (y el mismo pin por
 * SHA, declarado en el alias `@jeff-aporta/deno-utils/` del `deno.json` de este bot).
 *
 * POR QUÉ POR CDN (y no una copia en `vendor/`): el módulo se consume por CDN con el pin por SHA
 * (`https://cdn.jsdelivr.net/gh/Jeff-Aporta/deno-utils@<sha40>/`), así que hay UNA sola implementación
 * para todo el ecosistema y este repo no guarda copias. El pin queda auditado en el `deno.json` (repo + SHA).
 *
 * LAS LLAVES (las 3 de Groq): el módulo las busca solo — en el ENTORNO (`GROQ_API_KEYS`) y en los FICHEROS
 * que le pase el consumidor (`archivos`: aquí, los que declara `IA_GRATIS_ARCHIVOS`). Sin llaves, el STT
 * falla y el bot pide el mensaje por texto (nunca se calla).
 */
import { estadoEnMemoria, transcribirGratis } from "@jeff-aporta/deno-utils/ia-gratis/mod.mjs";

/**
 * EL TEXTO QUE SE MANDA CUANDO LA NOTA DE VOZ NO SE PUEDE TRANSCRIBIR.
 *
 * POR QUÉ FIJO: si no se entendió el audio, no hay nada que interpretar: un texto corto y amable. El bot
 * NUNCA se queda mudo con una nota de voz.
 */
export const PIDE_TEXTO = "No he podido entender la nota de voz. ¿Me lo escribes por aquí?";

/** Lo que devuelve el STT (el módulo compartido). */
export type ResultadoStt = {
  ok: boolean;
  texto: string;
  modelo: string;
  error: string | null;
};

/** Transcribe un audio (los bytes) y devuelve el texto. */
export type Transcriptor = (
  bytes: Uint8Array,
  opciones?: { nombre?: string; idioma?: string; tipo?: string },
) => Promise<ResultadoStt>;

/**
 * El transcriptor: el módulo compartido (`ia-gratis`), con las llaves de este nodo.
 *
 * NUNCA LANZA por un fallo (ni de red ni de cuota): el módulo lanza cuando no puede transcribir y aquí se
 * traduce a un resultado con `ok: false` (quien llama decide: el bot pide el mensaje por texto).
 *
 * `llaves` y `fetch` se pueden pasar (las pruebas pasan los suyos: no hay red en las pruebas); si no, el
 * módulo busca las llaves en el entorno y en `archivos`.
 */
export function crearTranscriptor(
  opciones: {
    llaves?: { groq?: string[]; openrouter?: string[] };
    archivos?: string[];
    fetch?: typeof fetch;
    estado?: object;
    esperaMs?: number;
  } = {},
): Transcriptor {
  // EL ESTADO SE CREA UNA VEZ: es el que reparte la carga entre las llaves (si se creara en cada llamada,
  // cada transcripción empezaría siempre por la primera llave).
  const estado = opciones.estado ?? estadoEnMemoria();
  const archivos = opciones.archivos ?? [];
  return async (bytes, o = {}) => {
    try {
      const r = (await transcribirGratis(bytes, {
        nombre: o.nombre ?? "nota.ogg",
        // El idioma NO se fuerza: que Whisper lo detecte (una nota de voz en otro idioma salía mal).
        idioma: o.idioma ?? "",
        tipo: o.tipo ?? "audio/ogg",
        llaves: opciones.llaves,
        archivos,
        fetch: opciones.fetch,
        estado,
        esperaMs: opciones.esperaMs,
      })) as { texto?: string; _modelo?: string } | null;
      return { ok: true, texto: String(r?.texto ?? ""), modelo: String(r?._modelo ?? ""), error: null };
    } catch (e) {
      return {
        ok: false,
        texto: "",
        modelo: "",
        error: e instanceof Error ? e.message : String(e),
      };
    }
  };
}
