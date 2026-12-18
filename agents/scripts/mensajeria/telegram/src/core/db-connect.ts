/**
 * CONECTAR LA BASE DE LA CONVERSACIÓN (DER por CDN). EL ÚNICO sitio que sabe de esto.
 *
 * QUÉ RESUELVE:
 *  · qué nodo es este (`pc` o `vps`) y cómo se llama SU base (`chat-pc.sqlite` / `chat-vps.sqlite`);
 *  · dónde estaba la base antigua (`chat.sqlite`) y cómo se deja sin perder datos;
 *  · cómo se abre (DER por CDN: sólo Deno puede importar el TypeScript por https);
 *  · qué se hace cuando NO se puede: el chat sigue con el historial, pero SE DICE. El fallo nunca
 *    puede ser silencioso: así es como una base se queda días sin escribir sin que nadie lo note.
 *
 * DÓNDE ESTÁ TODO: en la carpeta que dice la variable de entorno `TELEGRAM_ESTADO_DIR`. No hay
 * ninguna ruta fija en el código: la misma pieza sirve en el PC y en el VPS.
 *
 * LO QUE USA:
 *  · el bot (que conecta la BD si nadie lo ha hecho antes);
 *  · las herramientas que leen la BD (consultar el chat, las reglas de un tema…).
 */
import fs from "node:fs";
import path from "node:path";
import type { ChatDatabase } from "../chat/chat-db.ts";

/** La variable de entorno que dice dónde está el estado (la carpeta de la base). */
export const VAR_ESTADO = "TELEGRAM_ESTADO_DIR";

/** La variable de entorno que dice qué nodo es este. */
export const VAR_NODO = "TELEGRAM_NODO";

/** El nodo de este bot. */
export type Nodo = "pc" | "vps";

/** Las rutas de la base del chat, según el nodo y la carpeta de estado. */
export type RutasBdChat = {
  /** El nodo de esta máquina. */
  nodo: Nodo;
  /** El nodo del otro lado (para leer su réplica). */
  otro: Nodo;
  /** La carpeta de estado. */
  raiz: string;
  /** La base de ESTE nodo. */
  propia: string;
  /** La base del otro nodo (su réplica, en solo lectura). */
  delOtro: string;
  /** La base antigua (sin nombre de nodo): se renombra al arrancar. */
  antigua: string;
  /** El historial en JSONL (la memoria del chat y el respaldo). */
  historial: string;
  /** El fichero donde se deja constancia de cómo está la conexión. */
  estado: string;
};

/** Una función de log (una línea por evento). */
export type Log = (mensaje: string) => void;

const logPorDefecto: Log = (mensaje) => console.log(mensaje);

/** El nodo de esta máquina (por el entorno; si no dice nada, la plataforma). */
export function nodoActual(env: Record<string, string | undefined> = process.env): Nodo {
  const dicho = String(env[VAR_NODO] ?? "").toLowerCase();
  if (dicho === "pc" || dicho === "vps") return dicho;
  return process.platform === "win32" ? "pc" : "vps";
}

/**
 * La carpeta de estado (donde viven la base del chat, el historial y los ficheros del bot).
 * Valor por defecto documentado: `datos/estado` debajo del directorio de trabajo.
 */
export function dirEstado(env: Record<string, string | undefined> = process.env): string {
  const bruto = env[VAR_ESTADO];
  if (typeof bruto === "string" && bruto.trim()) return path.resolve(bruto.trim());
  return path.resolve(process.cwd(), "datos", "estado");
}

/** Las rutas de la base del chat: la de este nodo, la del otro (réplica) y la antigua. */
export function rutasBdChat(env: Record<string, string | undefined> = process.env): RutasBdChat {
  const raiz = dirEstado(env);
  const nodo = nodoActual(env);
  const otro: Nodo = nodo === "vps" ? "pc" : "vps";
  return {
    nodo,
    otro,
    raiz,
    propia: path.join(raiz, `chat-${nodo}.sqlite`),
    delOtro: path.join(raiz, `chat-${otro}.sqlite`),
    antigua: path.join(raiz, "chat.sqlite"),
    historial: path.join(raiz, "historial.jsonl"),
    estado: path.join(raiz, "bd-estado.json"),
  };
}

/** ¿Este runtime puede consumir DER por CDN? Sólo Deno (Node no resuelve imports por https). */
export function puedeConsumirDer(): boolean {
  return typeof globalThis.Deno !== "undefined";
}

/**
 * La base antigua (sin nombre de nodo) pasa a la de este nodo SI esta no existe todavía (los datos
 * no se pierden: es el mismo fichero). Si ya existe la de este nodo, la antigua se deja como estaba
 * (no se pisa nada) y se avisa: sus datos también están en el historial.jsonl, que es la memoria del
 * chat y la fuente del respaldo.
 */
export function migrarNombreBd(rutas: RutasBdChat, log: Log = logPorDefecto): {
  migrada: boolean;
  antiguaIntacta: boolean;
  aviso: string | null;
} {
  const resultado = { migrada: false, antiguaIntacta: false, aviso: null as string | null };
  try {
    if (!fs.existsSync(rutas.antigua)) return resultado;
    if (fs.existsSync(rutas.propia)) {
      resultado.antiguaIntacta = true;
      resultado.aviso = `la base antigua ${rutas.antigua} sigue junto a la de este nodo (${
        path.basename(rutas.propia)
      }): no se toca. Lo que le falte se recupera del historial.jsonl.`;
      return resultado;
    }
    fs.renameSync(rutas.antigua, rutas.propia);
    resultado.migrada = true;
    log(`[bd] la base del chat ahora es ${path.basename(rutas.propia)} (el nombre lleva el nodo)`);
  } catch (e) {
    resultado.aviso = "no se pudo renombrar la base del chat: " + ((e as Error)?.message ?? e);
  }
  return resultado;
}

/**
 * Conecta la base del chat y la deja en `globalThis.__CHAT_DB__` (la interfaz que usa el bot).
 * Devuelve la base, o null si no se pudo (con el motivo escrito en el log y en `bd-estado.json`).
 */
export async function conectarBdChat(
  opts: { env?: Record<string, string | undefined>; log?: Log } = {},
): Promise<ChatDatabase | null> {
  const env = opts.env ?? process.env;
  const log = opts.log ?? logPorDefecto;
  const rutas = rutasBdChat(env);
  const estado = (datos: Record<string, unknown>) => {
    const completo = { ts: new Date().toISOString(), nodo: rutas.nodo, ...datos };
    try {
      fs.mkdirSync(rutas.raiz, { recursive: true });
      fs.writeFileSync(rutas.estado, JSON.stringify(completo, null, 1), "utf8");
    } catch {
      // si no se puede dejar constancia, al menos queda en el log
    }
  };

  const nom = migrarNombreBd(rutas, log);
  if (nom.aviso) log("[bd] " + nom.aviso);

  if (!puedeConsumirDer()) {
    const motivo =
      "este runtime no puede consumir DER por CDN (hace falta Deno): la conversación sólo queda en el historial.jsonl";
    log("[bd] SIN BD DEL CHAT: " + motivo);
    estado({ conectada: false, motivo, fichero: null });
    return null;
  }

  let modulo: { ChatDatabase: new (fichero: string) => ChatDatabase };
  try {
    modulo = await import("../chat/chat-db.ts");
  } catch (e) {
    const motivo = "no se pudo cargar la capa de DER (" + ((e as Error)?.message ?? e) + "). ¿Falta el import map?";
    log("[bd] SIN BD DEL CHAT: " + motivo);
    estado({ conectada: false, motivo, fichero: null });
    return null;
  }

  try {
    const bd = new modulo.ChatDatabase(rutas.propia);
    // El historial NO se importa aquí: el respaldo se arranca en segundo plano (arrancarRespaldo),
    // para que el bot conteste mientras entra el retraso.
    await bd.init({ historial: null });
    globalThis.__CHAT_DB__ = bd;
    log(`[bd] conversación en el plugin de DER: ${rutas.propia} (nodo ${rutas.nodo})`);
    estado({ conectada: true, fichero: rutas.propia, motivo: null });
    return bd;
  } catch (e) {
    const motivo = "la base del chat no se pudo abrir (" + ((e as Error)?.message ?? e) + ")";
    log("[bd] SIN BD DEL CHAT: " + motivo);
    estado({ conectada: false, motivo, fichero: rutas.propia });
    return null;
  }
}

/** El resumen de una importación del historial. */
export type ResumenRespaldo = {
  yaMigrada?: boolean;
  lineas?: number;
  desde?: number;
  insertados?: number;
  repetidos?: number;
  omitidos?: number;
  ts?: string;
};

/**
 * El RESPALDO: mete en la base lo que del historial.jsonl no estuviera. Idempotente (la identidad de
 * cada mensaje evita duplicados), así que se puede llamar cuantas veces se quiera.
 * Va en SEGUNDO PLANO: el bot no espera a que entre el retraso.
 */
export function arrancarRespaldo(
  bd: ChatDatabase | null,
  opts: { env?: Record<string, string | undefined>; log?: Log } = {},
): Promise<ResumenRespaldo | null> | null {
  const log = opts.log ?? logPorDefecto;
  if (!bd || typeof bd.respaldarHistorial !== "function") return null;
  if (globalThis.__CHAT_BACKFILL__) return globalThis.__CHAT_BACKFILL__; // sólo uno a la vez
  const rutas = rutasBdChat(opts.env ?? process.env);
  const promesa = (async () => {
    if (!fs.existsSync(rutas.historial)) return { insertados: 0, repetidos: 0, lineas: 0 };
    const resumen = await bd.respaldarHistorial(rutas.historial);
    if (resumen?.insertados) {
      log(
        `[bd] respaldo del historial: ${resumen.insertados} mensajes entrados en la base (${
          resumen.repetidos ?? 0
        } ya estaban)`,
      );
    } else {
      log(`[bd] respaldo del historial: no faltaba nada (${resumen?.repetidos ?? 0} mensajes revisados)`);
    }
    return resumen;
  })().catch((e) => {
    log("[bd] el respaldo del historial falló (" + ((e as Error)?.message ?? e) + ")");
    return null;
  });
  globalThis.__CHAT_BACKFILL__ = promesa;
  return promesa;
}

/**
 * La base que hay que LEER en este nodo: la propia si existe; si no, la antigua (`chat.sqlite`); si
 * no, la réplica del otro nodo. Sirve para las herramientas (que sólo leen).
 */
export function resolverBdChat(
  env: Record<string, string | undefined> = process.env,
): { ruta: string; cual: string; rutas: RutasBdChat } {
  const rutas = rutasBdChat(env);
  const candidatas = [
    { ruta: rutas.propia, cual: "propia" },
    { ruta: rutas.antigua, cual: "antigua" },
    { ruta: rutas.delOtro, cual: "del otro nodo" },
  ];
  for (const c of candidatas) {
    try {
      if (fs.existsSync(c.ruta)) return { ...c, rutas };
    } catch {
      // un fichero que no se puede mirar no sirve: se sigue con la siguiente
    }
  }
  return { ruta: rutas.propia, cual: "propia (aún no existe)", rutas };
}

declare global {
  /** La base del chat conectada (la interfaz que usa el bot). */
  var __CHAT_DB__: ChatDatabase | undefined;
  /** El respaldo del historial en marcha (para no lanzar dos). */
  var __CHAT_BACKFILL__: Promise<ResumenRespaldo | null> | undefined;
}
