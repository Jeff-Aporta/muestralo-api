/**
 * HILOS Y TEMAS DEL BOT (la parte general, sin negocio de ninguna app).
 *
 * QUE RESUELVE
 *  Un grupo de Telegram con "temas" (forum topics) reparte la conversacion en hilos: cada tema
 *  tiene su propio `message_thread_id`. A partir de ahi, TODO lo que sea "por hilo" se identifica
 *  con la clave  chat_id + message_thread_id  (en el chat privado, el hilo es 0):
 *
 *    · el historial que se le pasa al agente,
 *    · la sesion del agente (cada hilo tiene la suya),
 *    · la cola de mensajes (un hilo lento no bloquea a otro),
 *    · y las respuestas (cada respuesta vuelve a su tema).
 *
 *  Ademas lleva la SEGURIDAD: quien puede hablar con el bot y donde.
 *    · el autor (el chat privado de siempre) puede en todas partes;
 *    · la lista global (permitidos.json) puede en privado y en el tema general;
 *    · en un tema con nombre hace falta una asignacion explicita.
 *
 *  Un usuario no autorizado NO llega nunca al agente: se le avisa una sola vez y queda registrado.
 *
 * DONDE VIVE EL ESTADO
 *  Todo el estado (los permitidos, los temas, los grupos, los chats de cliente) vive en una carpeta
 *  que dice la variable de entorno `TELEGRAM_ESTADO_DIR`. Si no esta puesta, se usa el valor por
 *  defecto `datos/estado` debajo del directorio de trabajo. No hay ninguna ruta fija en el codigo.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

// ---------- el vocabulario de Telegram que usa el bot ----------

/** El chat de Telegram, con lo unico que el bot necesita de el. */
export type ChatTelegram = {
  id?: number;
  type?: string;
  title?: string;
  is_forum?: boolean;
};

/** Quien escribe: el bot necesita el id y el nombre visible. */
export type UserTelegram = {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_bot?: boolean;
};

/** La referencia a un mensaje de otro chat o de otro canal (citation de Telegram). */
export type OriginExternal = {
  type?: string;
  date?: number;
  sender_user?: UserTelegram;
  sender_chat?: { id?: number; title?: string; type?: string };
  chat?: ChatTelegram;
  message_id?: number;
  link?: string;
  [key: string]: unknown;
};

/** La cita a un mensaje de otro chat (`external_reply`). */
export type ReplyExternal = {
  origin?: OriginExternal;
  chat?: ChatTelegram;
  message_id?: number;
  message_thread_id?: number;
  date?: number;
  text?: string;
  caption?: string;
  [key: string]: unknown;
};

/**
 * El mensaje de Telegram tal como lo manda la API: solo los campos que el bot lee.
 * El indice abierto deja pasar el resto de campos sin que TS se queje.
 */
export type MessageTelegram = {
  message_id?: number;
  date?: number;
  chat?: ChatTelegram;
  from?: UserTelegram;
  message_thread_id?: number;
  is_topic_message?: boolean;
  text?: string;
  caption?: string;
  voice?: unknown;
  audio?: unknown;
  video?: unknown;
  video_note?: unknown;
  animation?: unknown;
  photo?: unknown;
  sticker?: unknown;
  document?: unknown;
  contact?: unknown;
  location?: unknown;
  venue?: unknown;
  poll?: unknown;
  dice?: unknown;
  game?: unknown;
  story?: unknown;
  invoice?: unknown;
  paid_media?: unknown;
  forum_topic_created?: { name?: string };
  forum_topic_edited?: { name?: string };
  reply_to_message?: MessageTelegram;
  quote?: { text?: string; position?: number; entities?: unknown[] };
  external_reply?: ReplyExternal;
  [key: string]: unknown;
};

/** ¿Es esto un objeto con campos (y no un null, un array ni un valor simple)? */
export function esObject(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

// ---------- donde vive el estado ----------

/** La variable de entorno que dice donde vive el estado del bot. */
export const VAR_STATE = "TELEGRAM_ESTADO_DIR";

/** Los ficheros del estado (dentro de la carpeta de estado). */
export const FICHEROS = {
  permitidos: "permitidos.json",
  gruposAbiertos: "grupos-abiertos.json",
  temas: "temas.json",
  clientes: "clientes.json",
  denegados: "denegados.jsonl",
} as const;

/**
 * La carpeta de estado.
 * Valor por defecto documentado: `datos/estado` debajo del directorio de trabajo.
 */
export function dirState(): string {
  const bruto = process.env[VAR_STATE];
  if (typeof bruto === "string" && bruto.trim()) return path.resolve(bruto.trim());
  return path.resolve(process.cwd(), "datos", "estado");
}

/** La ruta de un fichero del estado. */
export function routeState(name: string): string {
  return path.join(dirState(), name);
}

const now = (): string => new Date().toISOString();

/** Lee un JSON del estado; si no esta o esta roto, devuelve el valor por defecto. */
function readJson(fichero: string, porDefecto: unknown): unknown {
  try {
    return JSON.parse(fs.readFileSync(fichero, "utf8")) as unknown;
  } catch {
    return porDefecto;
  }
}

/** Escribe un JSON del estado (crea la carpeta si hace falta). */
function saveJson(fichero: string, dato: unknown): boolean {
  try {
    fs.mkdirSync(path.dirname(fichero), { recursive: true });
    fs.writeFileSync(fichero, JSON.stringify(dato, null, 1), "utf8");
    return true;
  } catch {
    return false;
  }
}

// ---------- la clave del hilo ----------

/**
 * LA CLAVE DE UN HILO: `chat_id:message_thread_id`.
 * En el chat privado solo hay un hilo: el 0.
 */
export function keyThread(chat: number | string | null | undefined, thread?: number | string | null): string {
  const c = Number(chat ?? 0) || 0;
  const t = Number(thread ?? 0) || 0;
  return `${c}:${t}`;
}

/** Como queda un hilo: el chat, el tema y su clave. */
export type Thread = {
  chat: number;
  thread: number;
  clave: string;
  esGrupo: boolean;
  esForo: boolean;
  tipo: string;
};

// ---------- los temas (el nombre de cada hilo) ----------

/** La ficha de un tema: que chat, que hilo y como se llama. */
export type Topic = {
  chat: number;
  thread: number;
  nombre: string | null;
  actualizado: string;
};

/** Los temas que ya conocemos, por clave de hilo. */
export type Topics = Record<string, Topic>;

/** Los temas (nombre de cada hilo). */
export function topics(): Topics {
  const bruto = readJson(routeState(FICHEROS.temas), {});
  return esObject(bruto) ? (bruto as Topics) : {};
}

/** Guarda la lista de temas. */
export function saveTopics(list: Topics): boolean {
  return saveJson(routeState(FICHEROS.temas), list);
}

/**
 * Guarda el nombre de un tema (mensaje de servicio `forum_topic_created`).
 * Devuelve la ficha que se ha guardado.
 */
export function registrarTopic(
  chat: number | string,
  thread: number | string | null | undefined,
  name: string | null | undefined,
): Topic {
  const key = keyThread(chat, thread);
  const list = topics();
  const topic: Topic = {
    chat: Number(chat) || 0,
    thread: Number(thread ?? 0) || 0,
    nombre: String(name ?? "").trim() || null,
    actualizado: now(),
  };
  list[key] = topic;
  saveTopics(list);
  return topic;
}

/** El nombre del tema, o "tema <id>" si todavia no se sabe el nombre. */
export function nameTopic(chat: number | string, thread?: number | string | null): string {
  const saved = topics()[keyThread(chat, thread)];
  if (saved?.nombre) return saved.nombre;
  const n = Number(thread ?? 0) || 0;
  return n > 0 ? `tema ${n}` : "tema general";
}

/** ¿Este hilo es un tema con nombre propio (no el "general" del foro)? */
function esTopicConName(chat: number | string, thread?: number | string | null): boolean {
  const saved = topics()[keyThread(chat, thread)];
  const name = String(saved?.nombre ?? "").trim();
  return !!(name && !/^general$/i.test(name));
}

/**
 * Normaliza el hilo de un mensaje de Telegram.
 * En privado solo hay un hilo (0). En un foro, el tema General (que Telegram manda con
 * `message_thread_id` 1) se traduce a 0, salvo que ese hilo tenga un nombre propio.
 */
export function threadOf(msg: { chat?: ChatTelegram; message_thread_id?: number | null }): Thread {
  const chat = Number(msg?.chat?.id ?? 0) || 0;
  const tipo = String(msg?.chat?.type ?? "private");
  const esGroup = tipo === "group" || tipo === "supergroup";
  const esForo = esGroup && (msg?.chat?.is_forum === true || Number(msg?.message_thread_id ?? 0) > 0);
  let thread = Number(msg?.message_thread_id ?? 0) || 0;
  if (!esGroup) thread = 0;
  else if (thread === 1 && !esTopicConName(chat, 1)) thread = 0;
  return { chat, thread, clave: keyThread(chat, thread), esGrupo: esGroup, esForo, tipo };
}

// ---------- quien puede hablar con el bot ----------

/** La lista de permitidos: el owner, la lista global, las asignaciones por tema y los grupos. */
export type Allowed = {
  chat: number | null;
  owner: number | null;
  usuarios: number[];
  temas: Record<string, number[]>;
  grupos: Record<string, Group>;
  avisados: Record<string, number[]>;
};

/** La ficha de un grupo. */
export type Group = {
  chat: number;
  nombre: string | null;
  activo: boolean;
  abierto?: boolean;
  ultimo?: string;
  actualizado?: string;
};

/** Los permitidos (leidos del estado). */
export function allowed(): Allowed {
  const read = readJson(routeState(FICHEROS.permitidos), {});
  const bruto: Record<string, unknown> = esObject(read) ? read : {};
  const usersBruto = bruto["usuarios"];
  const users: number[] = Array.isArray(usersBruto)
    ? usersBruto.map((x: unknown) => Number(x)).filter((x: number) => Number.isFinite(x))
    : [];
  const numero = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    chat: numero(bruto["chat"]),
    owner: numero(bruto["owner"]),
    usuarios: users,
    temas: esObject(bruto["temas"]) ? (bruto["temas"] as Record<string, number[]>) : {},
    grupos: esObject(bruto["grupos"]) ? (bruto["grupos"] as Record<string, Group>) : {},
    avisados: esObject(bruto["avisados"]) ? (bruto["avisados"] as Record<string, number[]>) : {},
  };
}

/** Guarda la lista de permitidos. */
export function saveAllowed(list: Allowed): boolean {
  return saveJson(routeState(FICHEROS.permitidos), list);
}

// ---------- los grupos ----------

/** La marca de grupo abierto (en un fichero propio: nadie la borra por accidente). */
export type GroupOpen = { chat: number; abierto: boolean; ts: string };

/** Los grupos marcados como abiertos a todo el mundo. */
export function groupsOpen(): Record<string, GroupOpen> {
  const bruto = readJson(routeState(FICHEROS.gruposAbiertos), {});
  return esObject(bruto) ? (bruto as Record<string, GroupOpen>) : {};
}

/**
 * ¿Este grupo esta abierto para todo el mundo?
 * ("estar en el grupo es la puerta de acceso"): cualquier miembro puede hablar con el bot
 * en CUALQUIER tema, sin listas.
 */
export function groupOpen(chat: number | string): boolean {
  const key = String(chat);
  const propio = groupsOpen()[key];
  if (propio && typeof propio === "object") return propio.abierto !== false; // fichero propio: manda
  const group = groups()[key];
  return !!(group?.activo && group?.abierto);
}

/** Abre (o cierra) un grupo para todos sus miembros. Devuelve el estado nuevo. */
export function openGroup(chat: number | string, open = true): Group {
  const key = String(chat);
  // 1) fichero propio (fuente de la verdad)
  const abiertos = groupsOpen();
  abiertos[key] = { chat: Number(chat) || 0, abierto: !!open, ts: now() };
  saveJson(routeState(FICHEROS.gruposAbiertos), abiertos);
  // 2) y tambien en permitidos.json (informativo)
  const list = allowed();
  const anterior = list.grupos[key] ?? { chat: Number(chat) || 0, nombre: null, activo: true };
  const group: Group = {
    ...anterior,
    chat: Number(chat) || 0,
    activo: anterior.activo !== false,
    abierto: !!open,
    actualizado: now(),
  };
  list.grupos[key] = group;
  saveAllowed(list);
  return group;
}

/** Los grupos que el bot conoce. */
export function groups(): Record<string, Group> {
  return allowed().grupos;
}

/**
 * El autor ha hablado en el grupo: el grupo queda activo y con su nombre.
 * OJO: se MERGEAN los campos anteriores (en especial `abierto`): si no, cada mensaje del autor
 * en el grupo borraba la marca y el bot volvia a bloquear el grupo.
 */
export function registrarGroup(chat: number | string, name: string | null | undefined): Group {
  const list = allowed();
  const key = String(chat);
  const anterior = list.grupos[key] ?? { chat: Number(chat) || 0, nombre: null, activo: true };
  const group: Group = {
    ...anterior,
    chat: Number(chat) || 0,
    nombre: String(name ?? anterior.nombre ?? "").trim() || null,
    activo: true,
    ultimo: now(),
    actualizado: now(),
  };
  list.grupos[key] = group;
  saveAllowed(list);
  return group;
}

/** ¿Esta activo el grupo? (un grupo se activa cuando el autor habla en el). */
export function groupActive(chat: number | string): boolean {
  return !!(groups()[String(chat)]?.activo);
}

/** El ultimo grupo en el que hablo el autor. */
export function lastGroup(): number | null {
  const activos = Object.values(groups())
    .filter((x) => x?.activo)
    .sort((a, b) => String(b?.ultimo ?? "").localeCompare(String(a?.ultimo ?? "")));
  return activos[0]?.chat ?? null;
}

// ---------- los chats de cliente ----------

/** La ficha de un chat de cliente. */
export type Client = {
  chat: number;
  nombre: string | null;
  activo: boolean;
  autor: number | null;
  ts: string;
};

/** Los chats marcados como de cliente. */
export function clientes(): Record<string, Client> {
  const bruto = readJson(routeState(FICHEROS.clientes), {});
  return esObject(bruto) ? (bruto as Record<string, Client>) : {};
}

/** ¿Este chat esta en modo cliente? */
export function esCliente(chat: number | string): boolean {
  const id = Number(chat);
  if (!Number.isFinite(id) || id === 0) return false;
  const ficha = clientes()[String(id)];
  if (!ficha || typeof ficha !== "object") return false;
  return ficha.activo !== false;
}

/** Marca un chat como de cliente (devuelve la ficha). */
export function markCliente(
  chat: number | string,
  { autor: author = null, nombre: name = null }: { autor?: number | null; nombre?: string | null } = {},
): Client | null {
  const id = Number(chat);
  if (!Number.isFinite(id) || id === 0) return null;
  const list = clientes();
  const key = String(id);
  const anterior = list[key] ?? ({} as Client);
  const ficha: Client = {
    ...anterior,
    chat: id,
    nombre: String(name ?? anterior.nombre ?? "").trim() || null,
    activo: true,
    autor: author != null ? Number(author) : (anterior.autor ?? null),
    ts: now(),
  };
  list[key] = ficha;
  saveJson(routeState(FICHEROS.clientes), list);
  return ficha;
}

/** Quita la marca de cliente (devuelve la ficha que habia, o null). */
export function removeCliente(chat: number | string): Client | null {
  const id = Number(chat);
  const list = clientes();
  const key = String(id);
  const anterior = list[key] ?? null;
  if (!anterior) return null;
  delete list[key];
  saveJson(routeState(FICHEROS.clientes), list);
  return anterior;
}

/** Los chats en modo cliente. */
export function listClientes(): Client[] {
  return Object.values(clientes()).filter((x) => x && typeof x === "object" && x.activo !== false);
}

// ---------- la puerta: quien puede hablar con el bot ----------

/**
 * ¿Puede este usuario hablar con el bot en este hilo?
 *   · el autor (owner): siempre, en privado y en cualquier tema;
 *   · un grupo abierto: cualquiera que este dentro, en cualquier tema;
 *   · la lista global: en el chat privado y en el tema general de un grupo;
 *   · la asignacion del tema: solo en ese tema.
 *
 * `ignorarAbiertos`: en un chat de cliente el grupo abierto NO vale (en los grupos de cliente solo
 * se obedece al autor o a quien el autor haya autorizado).
 */
export function autorizado({
  chat,
  thread,
  usuarioId: userId,
  ownerId,
  esGrupo: esGroup,
  ignorarAbiertos: ignorarOpen = false,
}: {
  chat: number | string;
  thread?: number | string | null;
  usuarioId: number | string | null | undefined;
  ownerId: number | string | null | undefined;
  esGrupo: boolean;
  ignorarAbiertos?: boolean;
}): boolean {
  const uid = Number(userId);
  if (!Number.isFinite(uid)) return false;
  if (uid > 0 && Number(ownerId) === uid) return true; // el autor: siempre
  if (esGroup && !ignorarOpen && groupOpen(chat)) return true; // grupo abierto: todo el mundo
  const list = allowed();
  const asignados = (list.temas?.[keyThread(chat, thread)] ?? []).map(Number);
  if (asignados.includes(uid)) return true; // asignado a este tema
  if (!list.usuarios.map(Number).includes(uid)) return false; // no esta en la lista global
  if (esGroup) return Number(thread ?? 0) === 0; // en un grupo: solo el tema general
  return true; // en privado: si
}

/** Asigna (o quita, si `usuarioId` es null) un usuario de un tema. Devuelve la lista del tema. */
export function asignarTopic(
  chat: number | string,
  thread: number | string | null | undefined,
  userId: number | string | null,
): number[] {
  const list = allowed();
  const key = keyThread(chat, thread);
  const asignados = new Set((list.temas?.[key] ?? []).map(Number));
  if (userId == null) asignados.clear();
  else asignados.add(Number(userId));
  list.temas = list.temas ?? {};
  list.temas[key] = [...asignados];
  saveAllowed(list);
  return list.temas[key];
}

/** Quita un usuario de un tema. Devuelve la lista del tema. */
export function removeTopic(
  chat: number | string,
  thread: number | string | null | undefined,
  userId: number | string,
): number[] {
  const list = allowed();
  const key = keyThread(chat, thread);
  list.temas = list.temas ?? {};
  list.temas[key] = (list.temas[key] ?? []).map(Number).filter((x) => x !== Number(userId));
  saveAllowed(list);
  return list.temas[key];
}

/** Avisa UNA sola vez por usuario y hilo. Devuelve true si es la primera vez. */
export function uniqueNotice(key: string, userId: number | string): boolean {
  const list = allowed();
  const avisados = (list.avisados?.[key] ?? []).map(Number);
  if (avisados.includes(Number(userId))) return false;
  list.avisados = list.avisados ?? {};
  list.avisados[key] = [...new Set([...avisados, Number(userId)])].slice(-100);
  saveAllowed(list);
  return true;
}

/** Queda registrado el intento (para revisarlo despues). */
export function anotarDenegado({
  chat,
  thread,
  usuarioId: userId,
  nombre: name,
  texto: text,
}: {
  chat: number | string;
  thread?: number | string | null;
  usuarioId: number | string | null | undefined;
  nombre?: string | null;
  texto?: string | null;
}): void {
  try {
    const line = JSON.stringify({
      ts: now(),
      chat: Number(chat) || 0,
      thread: Number(thread ?? 0) || 0,
      usuario_id: Number(userId) || 0,
      usuario: String(name ?? ""),
      texto: String(text ?? "").slice(0, 500),
    });
    fs.mkdirSync(path.dirname(routeState(FICHEROS.denegados)), { recursive: true });
    fs.appendFileSync(routeState(FICHEROS.denegados), line + "\n", "utf8");
  } catch {
    // registrar un denegado no puede romper el bot
  }
}
