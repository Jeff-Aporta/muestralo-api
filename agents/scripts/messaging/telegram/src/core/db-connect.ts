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
export const VAR_STATE = "TELEGRAM_ESTADO_DIR";

/** La variable de entorno que dice qué nodo es este. */
export const VAR_NODO = "TELEGRAM_NODO";

/** El nodo de este bot. */
export type Nodo = "pc" | "vps";

/** Las rutas de la base del chat, según el nodo y la carpeta de estado. */
export type RoutesBdChat = {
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
export type Log = (message: string) => void;

const logPorDefecto: Log = (message) => console.log(message);

/** El nodo de esta máquina (por el entorno; si no dice nada, la plataforma). */
export function nodoCurrent(env: Record<string, string | undefined> = process.env): Nodo {
  const dicho = String(env[VAR_NODO] ?? "").toLowerCase();
  if (dicho === "pc" || dicho === "vps") return dicho;
  return process.platform === "win32" ? "pc" : "vps";
}

/**
 * La carpeta de estado (donde viven la base del chat, el historial y los ficheros del bot).
 * Valor por defecto documentado: `datos/estado` debajo del directorio de trabajo.
 */
export function dirState(env: Record<string, string | undefined> = process.env): string {
  const bruto = env[VAR_STATE];
  if (typeof bruto === "string" && bruto.trim()) return path.resolve(bruto.trim());
  return path.resolve(process.cwd(), "datos", "estado");
}

/** Las rutas de la base del chat: la de este nodo, la del otro (réplica) y la antigua. */
export function routesBdChat(env: Record<string, string | undefined> = process.env): RoutesBdChat {
  const raiz = dirState(env);
  const nodo = nodoCurrent(env);
  const other: Nodo = nodo === "vps" ? "pc" : "vps";
  return {
    nodo,
    otro: other,
    raiz,
    propia: path.join(raiz, `chat-${nodo}.sqlite`),
    delOtro: path.join(raiz, `chat-${other}.sqlite`),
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
export function migrarNameBd(routes: RoutesBdChat, log: Log = logPorDefecto): {
  migrada: boolean;
  antiguaIntacta: boolean;
  aviso: string | null;
} {
  const resultado = { migrada: false, antiguaIntacta: false, aviso: null as string | null };
  try {
    if (!fs.existsSync(routes.antigua)) return resultado;
    if (fs.existsSync(routes.propia)) {
      resultado.antiguaIntacta = true;
      resultado.aviso = `la base antigua ${routes.antigua} sigue junto a la de este nodo (${
        path.basename(routes.propia)
      }): no se toca. Lo que le falte se recupera del historial.jsonl.`;
      return resultado;
    }
    fs.renameSync(routes.antigua, routes.propia);
    resultado.migrada = true;
    log(`[bd] la base del chat ahora es ${path.basename(routes.propia)} (el nombre lleva el nodo)`);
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
  const routes = routesBdChat(env);
  const state = (data: Record<string, unknown>) => {
    const complete = { ts: new Date().toISOString(), nodo: routes.nodo, ...data };
    try {
      fs.mkdirSync(routes.raiz, { recursive: true });
      fs.writeFileSync(routes.estado, JSON.stringify(complete, null, 1), "utf8");
    } catch {
      // si no se puede dejar constancia, al menos queda en el log
    }
  };

  const nom = migrarNameBd(routes, log);
  if (nom.aviso) log("[bd] " + nom.aviso);

  if (!puedeConsumirDer()) {
    const reason =
      "este runtime no puede consumir DER por CDN (hace falta Deno): la conversación sólo queda en el historial.jsonl";
    log("[bd] SIN BD DEL CHAT: " + reason);
    state({ conectada: false, motivo: reason, fichero: null });
    return null;
  }

  let modulo: { ChatDatabase: new (fichero: string) => ChatDatabase };
  try {
    modulo = await import("../chat/chat-db.ts");
  } catch (e) {
    const reason = "no se pudo cargar la capa de DER (" + ((e as Error)?.message ?? e) + "). ¿Falta el import map?";
    log("[bd] SIN BD DEL CHAT: " + reason);
    state({ conectada: false, motivo: reason, fichero: null });
    return null;
  }

  try {
    const bd = new modulo.ChatDatabase(routes.propia);
    // El historial NO se importa aquí: el respaldo se arranca en segundo plano (arrancarRespaldo),
    // para que el bot conteste mientras entra el retraso.
    await bd.init({ historial: null });
    globalThis.__CHAT_DB__ = bd;
    log(`[bd] conversación en el plugin de DER: ${routes.propia} (nodo ${routes.nodo})`);
    state({ conectada: true, fichero: routes.propia, motivo: null });
    return bd;
  } catch (e) {
    const reason = "la base del chat no se pudo abrir (" + ((e as Error)?.message ?? e) + ")";
    log("[bd] SIN BD DEL CHAT: " + reason);
    state({ conectada: false, motivo: reason, fichero: routes.propia });
    return null;
  }
}

/** El resumen de una importación del historial. */
export type SummaryRespaldo = {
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
export function startBackup(
  bd: ChatDatabase | null,
  opts: { env?: Record<string, string | undefined>; log?: Log } = {},
): Promise<SummaryRespaldo | null> | null {
  const log = opts.log ?? logPorDefecto;
  if (!bd || typeof bd.respaldarHistorial !== "function") return null;
  if (globalThis.__CHAT_BACKFILL__) return globalThis.__CHAT_BACKFILL__; // sólo uno a la vez
  const routes = routesBdChat(opts.env ?? process.env);
  const promesa = (async () => {
    if (!fs.existsSync(routes.historial)) return { insertados: 0, repetidos: 0, lineas: 0 };
    const summary = await bd.respaldarHistorial(routes.historial);
    if (summary?.insertados) {
      log(
        `[bd] respaldo del historial: ${summary.insertados} mensajes entrados en la base (${
          summary.repetidos ?? 0
        } ya estaban)`,
      );
    } else {
      log(`[bd] respaldo del historial: no faltaba nada (${summary?.repetidos ?? 0} mensajes revisados)`);
    }
    return summary;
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
export function resolveBdChat(
  env: Record<string, string | undefined> = process.env,
): { ruta: string; cual: string; rutas: RoutesBdChat } {
  const routes = routesBdChat(env);
  const candidatas = [
    { ruta: routes.propia, cual: "propia" },
    { ruta: routes.antigua, cual: "antigua" },
    { ruta: routes.delOtro, cual: "del otro nodo" },
  ];
  for (const c of candidatas) {
    try {
      if (fs.existsSync(c.ruta)) return { ...c, rutas: routes };
    } catch {
      // un fichero que no se puede mirar no sirve: se sigue con la siguiente
    }
  }
  return { ruta: routes.propia, cual: "propia (aún no existe)", rutas: routes };
}

declare global {
  /** La base del chat conectada (la interfaz que usa el bot). */
  var __CHAT_DB__: ChatDatabase | undefined;
  /** El respaldo del historial en marcha (para no lanzar dos). */
  var __CHAT_BACKFILL__: Promise<SummaryRespaldo | null> | undefined;
}
