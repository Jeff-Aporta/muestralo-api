/**
 * EL STT DEL BOT: la nota de voz (el audio que manda el cliente) se transcribe con el MÓDULO COMPARTIDO
 * `ia-gratis` del repo público `Jeff-Aporta/deno-utils` y el bot contesta con lo que oyó.
 *
 * POR QUÉ VENDORIZADO (y no importado por CDN): el módulo es el MISMO que usan el bot de Telegram y el resto
 * del ecosistema (una sola implementación, no una por bot). Aquí va la copia con el pin declarado en
 * `vendor/deno-utils/vendor.json` (repo + SHA), para que el bot no dependa de la red en tiempo de ejecución y
 * el pin quede auditado. Se actualiza con el runbook `agents/runbooks/stt.md` (y el de deno-utils
 * `runbooks/stt-consumidores.md`).
 *
 * LAS LLAVES (las 3 de Groq): el módulo las busca solo — en el ENTORNO (`GROQ_API_KEYS`) y en los FICHEROS que
 * le pase el consumidor (`archivos`: aquí, el fichero de claves del dsh, `WA_DSH_ENV`, el mismo de donde el
 * bot saca las llaves del modelo). Sin llaves, el STT falla y el bot pide el mensaje por texto (nunca se calla).
 */
import { estadoEnMemoria, transcribirGratis } from "../vendor/deno-utils/ia-gratis/mod.mjs";
import type { Config } from "./schemas.ts";

/** Lo que devuelve el STT (el módulo compartido). */
export type ResultadoStt = {
  ok: boolean;
  texto: string;
  motor: string;
  modelo: string;
  intentos: number;
  error: string | null;
};

/** Transcribe un audio (los bytes) y devuelve el texto. */
export type Transcriptor = (
  bytes: Uint8Array,
  opciones?: { nombre?: string; idioma?: string; tipo?: string },
) => Promise<ResultadoStt>;

/**
 * El transcriptor del bot: el módulo compartido (`ia-gratis`), con las llaves de este nodo.
 *
 * NUNCA LANZA por un fallo (ni de red ni de cuota): el módulo lanza cuando no puede transcribir y aquí se
 * traduce a un resultado con `ok: false` (quien llama decide: el bot pide el mensaje por texto).
 *
 * `llaves` y `fetch` se pueden pasar (las pruebas pasan los suyos: no hay red en las pruebas); si no, el
 * módulo busca las llaves en el entorno y en `archivos`.
 */
export function crearTranscriptor(
  cfg: Config,
  opciones: { llaves?: { groq?: string[]; openrouter?: string[] }; fetch?: typeof fetch; estado?: object; esperaMs?: number } = {},
): Transcriptor {
  const archivos = cfg.dshEnv ? [cfg.dshEnv] : [];
  // EL ESTADO SE CREA UNA VEZ: es el que reparte la carga entre las llaves (si se creara en cada llamada,
  // cada transcripción empezaría siempre por la primera llave). El módulo lo cools down y lo va saltando.
  const estado = opciones.estado ?? estadoEnMemoria();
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
      })) as { texto?: string; _modelo?: string; _llave?: string } | null;
      return {
        ok: true,
        texto: String(r?.texto ?? ""),
        motor: "groq",
        modelo: String(r?._modelo ?? ""),
        intentos: 1,
        error: null,
      };
    } catch (e) {
      // El módulo lanza cuando no hay llaves, no hay red o no hay cuota: aquí es un resultado con el motivo.
      return {
        ok: false,
        texto: "",
        motor: "groq",
        modelo: "",
        intentos: 0,
        error: e instanceof Error ? e.message : String(e),
      };
    }
  };
}
