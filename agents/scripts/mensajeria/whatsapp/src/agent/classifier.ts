/**
 * CLASIFICADOR LOCAL: el paso barato de la cascada que decide la bifurcación SIN llamar a un modelo.
 *
 * El servicio vive en la máquina (por defecto `http://127.0.0.1:8087`) y su contrato es:
 *
 *   POST /clasificar  {"tarea":"enrutador","texto":"...","etiquetas":["pago","charla",...]}
 *   -> 200 {"etiqueta":"pago","confianza":0.71,"probabilidades":{"pago":0.71,...},"umbral":0.45,"seguro":true,"ms":104.9}
 *
 * La `tarea` dice para qué se clasifica: `enrutador` (qué rama es) o `seguridad` (qué hace el mensaje). El
 * filtro de tema NO pasa por aquí: el tema depende de cada app, así que lo decide el EMBEBEDOR local (bge-m3)
 * comparando el mensaje con los ejemplos reales del `app.yml` (ver `src/tema.ts`).
 *
 * Las etiquetas posibles son los ids de las ramas del canal más `charla`. Si el servicio está seguro,
 * el enrutador se ahorra el modelo; si no lo está (o no está, o contesta una tontería), el enrutador
 * pregunta al modelo como siempre.
 *
 * NUNCA LANZA: el clasificador es una ayuda, no una puerta que pueda tumbar la conversación. Si algo
 * falla (error de red, corte de tiempo, respuesta que no encaja), devuelve `null` y sigue el camino de
 * siempre (el modelo).
 */
import { log } from "../core/log.ts";
import { logError } from "../core/log.ts";
import { esquemaClasificado } from "../core/schemas.ts";
import type { Clasificado } from "../core/schemas.ts";

/**
 * El clasificador local: dice qué etiqueta va con el texto (o `null` si no sabe o no responde).
 *
 * La `tarea` dice PARA QUÉ se clasifica (`enrutador` = qué rama es; `seguridad` = qué hace el mensaje).
 * Por defecto es `enrutador`, y cada llamada puede pedir la suya.
 */
export type Clasificador = (texto: string, etiquetas: string[], tarea?: string) => Promise<Clasificado | null>;

/** Las opciones del clasificador local. */
export type OpcionesClasificador = {
  /** La base del servicio (la ruta `/clasificar` se añade si no está). */
  url?: string;
  /** El corte de la petición (ms): si el servicio no contesta antes, se pregunta al modelo. */
  timeoutMs?: number;
  /** La `tarea` por defecto (la que se usa si la llamada no pide otra). */
  tarea?: string;
  /** El `fetch` (inyectable: en las pruebas no se hace red real). */
  fetch?: typeof fetch;
};

/** La base por defecto del servicio de clasificación (en la máquina del bot). */
export const URL_CLASIFICADOR = "http://127.0.0.1:8087";

/** El corte por defecto (ms). */
export const TIMEOUT_CLASIFICADOR_MS = 1500;

/** La tarea por defecto: la del enrutador (qué rama es). */
export const TAREA_ENRUTADOR = "enrutador";

/** Crea el clasificador local (nunca lanza: si algo falla, devuelve `null`). */
export function crearClasificadorLocal(op: OpcionesClasificador = {}): Clasificador {
  const base = String(op.url ?? URL_CLASIFICADOR).trim().replace(/\/+$/, "");
  const ruta = base.endsWith("/clasificar") ? base : `${base}/clasificar`;
  const timeoutMs = Number(op.timeoutMs ?? TIMEOUT_CLASIFICADOR_MS) || TIMEOUT_CLASIFICADOR_MS;
  const tareaPorDefecto = String(op.tarea ?? TAREA_ENRUTADOR).trim() || TAREA_ENRUTADOR;
  const pedir = op.fetch ?? fetch;
  return async (texto: string, etiquetas: string[], tarea?: string): Promise<Clasificado | null> => {
    // El corte: si el servicio se cuelga, no se espera más de lo dicho.
    const corte = new AbortController();
    const reloj = setTimeout(() => corte.abort(), timeoutMs);
    try {
      const res = await pedir(ruta, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tarea: String(tarea ?? tareaPorDefecto).trim() || tareaPorDefecto, texto, etiquetas }),
        signal: corte.signal,
      });
      if (!res.ok) {
        log("clasificador_local_respuesta_mala", { estado: res.status });
        return null;
      }
      const cuerpo: unknown = await res.json();
      const r = esquemaClasificado.safeParse(cuerpo);
      if (!r.success) {
        log("clasificador_local_malformado", { detalle: r.error.issues[0]?.message ?? "respuesta inválida" });
        return null;
      }
      return r.data;
    } catch (e) {
      logError("clasificador_local_error", e);
      return null;
    } finally {
      clearTimeout(reloj);
    }
  };
}
