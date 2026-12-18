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
export type UsuarioTelegram = {
  id?: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  is_bot?: boolean;
};

/** La referencia a un mensaje de otro chat o de otro canal (citation de Telegram). */
export type OrigenExterno = {
  type?: string;
  date?: number;
  sender_user?: UsuarioTelegram;
  sender_chat?: { id?: number; title?: string; type?: string };
  chat?: ChatTelegram;
  message_id?: number;
  link?: string;
  [clave: string]: unknown;
};

/** La cita a un mensaje de otro chat (`external_reply`). */
export type ReplyExterno = {
  origin?: OrigenExterno;
  chat?: ChatTelegram;
  message_id?: number;
  message_thread_id?: number;
  date?: number;
  text?: string;
  caption?: string;
  [clave: string]: unknown;
};

/**
 * El mensaje de Telegram tal como lo manda la API: solo los campos que el bot lee.
 * El indice abierto deja pasar el resto de campos sin que TS se queje.
 */
export type MensajeTelegram = {
  message_id?: number;
  date?: number;
  chat?: ChatTelegram;
  from?: UsuarioTelegram;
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
  reply_to_message?: MensajeTelegram;
  quote?: { text?: string; position?: number; entities?: unknown[] };
  external_reply?: ReplyExterno;
  [clave: string]: unknown;
};

/** ¿Es esto un objeto con campos (y no un null, un array ni un valor simple)? */
export function esObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

// ---------- donde vive el estado ----------

/** La variable de entorno que dice donde vive el estado del bot. */
export const VAR_ESTADO = "TELEGRAM_ESTADO_DIR";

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
export function dirEstado(): string {
  const bruto = process.env[VAR_ESTADO];
  if (typeof bruto === "string" && bruto.trim()) return path.resolve(bruto.trim());
  return path.resolve(process.cwd(), "datos", "estado");
}

/** La ruta de un fichero del estado. */
export function rutaEstado(nombre: string): string {
  return path.join(dirEstado(), nombre);
}

const ahora = (): string => new Date().toISOString();

/** Lee un JSON del estado; si no esta o esta roto, devuelve el valor por defecto. */
function leerJson(fichero: string, porDefecto: unknown): unknown {
  try {
    return JSON.parse(fs.readFileSync(fichero, "utf8")) as unknown;
  } catch {
    return porDefecto;
  }
}

/** Escribe un JSON del estado (crea la carpeta si hace falta). */
function guardarJson(fichero: string, dato: unknown): boolean {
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
export function claveHilo(chat: number | string | null | undefined, thread?: number | string | null): string {
  const c = Number(chat ?? 0) || 0;
  const t = Number(thread ?? 0) || 0;
  return `${c}:${t}`;
}

/** Como queda un hilo: el chat, el tema y su clave. */
export type Hilo = {
  chat: number;
  thread: number;
  clave: string;
  esGrupo: boolean;
  esForo: boolean;
  tipo: string;
};

// ---------- los temas (el nombre de cada hilo) ----------

/** La ficha de un tema: que chat, que hilo y como se llama. */
export type Tema = {
  chat: number;
  thread: number;
  nombre: string | null;
  actualizado: string;
};

/** Los temas que ya conocemos, por clave de hilo. */
export type Temas = Record<string, Tema>;

/** Los temas (nombre de cada hilo). */
export function temas(): Temas {
  const bruto = leerJson(rutaEstado(FICHEROS.temas), {});
  return esObjeto(bruto) ? (bruto as Temas) : {};
}

/** Guarda la lista de temas. */
export function guardarTemas(lista: Temas): boolean {
  return guardarJson(rutaEstado(FICHEROS.temas), lista);
}

/**
 * Guarda el nombre de un tema (mensaje de servicio `forum_topic_created`).
 * Devuelve la ficha que se ha guardado.
 */
export function registrarTema(
  chat: number | string,
  thread: number | string | null | undefined,
  nombre: string | null | undefined,
): Tema {
  const clave = claveHilo(chat, thread);
  const lista = temas();
  const tema: Tema = {
    chat: Number(chat) || 0,
    thread: Number(thread ?? 0) || 0,
    nombre: String(nombre ?? "").trim() || null,
    actualizado: ahora(),
  };
  lista[clave] = tema;
  guardarTemas(lista);
  return tema;
}

/** El nombre del tema, o "tema <id>" si todavia no se sabe el nombre. */
export function nombreTema(chat: number | string, thread?: number | string | null): string {
  const guardado = temas()[claveHilo(chat, thread)];
  if (guardado?.nombre) return guardado.nombre;
  const n = Number(thread ?? 0) || 0;
  return n > 0 ? `tema ${n}` : "tema general";
}

/** ¿Este hilo es un tema con nombre propio (no el "general" del foro)? */
function esTemaConNombre(chat: number | string, thread?: number | string | null): boolean {
  const guardado = temas()[claveHilo(chat, thread)];
  const nombre = String(guardado?.nombre ?? "").trim();
  return !!(nombre && !/^general$/i.test(nombre));
}

/**
 * Normaliza el hilo de un mensaje de Telegram.
 * En privado solo hay un hilo (0). En un foro, el tema General (que Telegram manda con
 * `message_thread_id` 1) se traduce a 0, salvo que ese hilo tenga un nombre propio.
 */
export function hiloDe(msg: { chat?: ChatTelegram; message_thread_id?: number | null }): Hilo {
  const chat = Number(msg?.chat?.id ?? 0) || 0;
  const tipo = String(msg?.chat?.type ?? "private");
  const esGrupo = tipo === "group" || tipo === "supergroup";
  const esForo = esGrupo && (msg?.chat?.is_forum === true || Number(msg?.message_thread_id ?? 0) > 0);
  let thread = Number(msg?.message_thread_id ?? 0) || 0;
  if (!esGrupo) thread = 0;
  else if (thread === 1 && !esTemaConNombre(chat, 1)) thread = 0;
  return { chat, thread, clave: claveHilo(chat, thread), esGrupo, esForo, tipo };
}

// ---------- quien puede hablar con el bot ----------

/** La lista de permitidos: el owner, la lista global, las asignaciones por tema y los grupos. */
export type Permitidos = {
  chat: number | null;
  owner: number | null;
  usuarios: number[];
  temas: Record<string, number[]>;
  grupos: Record<string, Grupo>;
  avisados: Record<string, number[]>;
};

/** La ficha de un grupo. */
export type Grupo = {
  chat: number;
  nombre: string | null;
  activo: boolean;
  abierto?: boolean;
  ultimo?: string;
  actualizado?: string;
};

/** Los permitidos (leidos del estado). */
export function permitidos(): Permitidos {
  const leido = leerJson(rutaEstado(FICHEROS.permitidos), {});
  const bruto: Record<string, unknown> = esObjeto(leido) ? leido : {};
  const usuariosBruto = bruto["usuarios"];
  const usuarios: number[] = Array.isArray(usuariosBruto)
    ? usuariosBruto.map((x: unknown) => Number(x)).filter((x: number) => Number.isFinite(x))
    : [];
  const numero = (v: unknown): number | null => {
    if (v == null || v === "") return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  return {
    chat: numero(bruto["chat"]),
    owner: numero(bruto["owner"]),
    usuarios,
    temas: esObjeto(bruto["temas"]) ? (bruto["temas"] as Record<string, number[]>) : {},
    grupos: esObjeto(bruto["grupos"]) ? (bruto["grupos"] as Record<string, Grupo>) : {},
    avisados: esObjeto(bruto["avisados"]) ? (bruto["avisados"] as Record<string, number[]>) : {},
  };
}

/** Guarda la lista de permitidos. */
export function guardarPermitidos(lista: Permitidos): boolean {
  return guardarJson(rutaEstado(FICHEROS.permitidos), lista);
}

// ---------- los grupos ----------

/** La marca de grupo abierto (en un fichero propio: nadie la borra por accidente). */
export type GrupoAbierto = { chat: number; abierto: boolean; ts: string };

/** Los grupos marcados como abiertos a todo el mundo. */
export function gruposAbiertos(): Record<string, GrupoAbierto> {
  const bruto = leerJson(rutaEstado(FICHEROS.gruposAbiertos), {});
  return esObjeto(bruto) ? (bruto as Record<string, GrupoAbierto>) : {};
}

/**
 * ¿Este grupo esta abierto para todo el mundo?
 * ("estar en el grupo es la puerta de acceso"): cualquier miembro puede hablar con el bot
 * en CUALQUIER tema, sin listas.
 */
export function grupoAbierto(chat: number | string): boolean {
  const clave = String(chat);
  const propio = gruposAbiertos()[clave];
  if (propio && typeof propio === "object") return propio.abierto !== false; // fichero propio: manda
  const grupo = grupos()[clave];
  return !!(grupo?.activo && grupo?.abierto);
}

/** Abre (o cierra) un grupo para todos sus miembros. Devuelve el estado nuevo. */
export function abrirGrupo(chat: number | string, abierto = true): Grupo {
  const clave = String(chat);
  // 1) fichero propio (fuente de la verdad)
  const abiertos = gruposAbiertos();
  abiertos[clave] = { chat: Number(chat) || 0, abierto: !!abierto, ts: ahora() };
  guardarJson(rutaEstado(FICHEROS.gruposAbiertos), abiertos);
  // 2) y tambien en permitidos.json (informativo)
  const lista = permitidos();
  const anterior = lista.grupos[clave] ?? { chat: Number(chat) || 0, nombre: null, activo: true };
  const grupo: Grupo = {
    ...anterior,
    chat: Number(chat) || 0,
    activo: anterior.activo !== false,
    abierto: !!abierto,
    actualizado: ahora(),
  };
  lista.grupos[clave] = grupo;
  guardarPermitidos(lista);
  return grupo;
}

/** Los grupos que el bot conoce. */
export function grupos(): Record<string, Grupo> {
  return permitidos().grupos;
}

/**
 * El autor ha hablado en el grupo: el grupo queda activo y con su nombre.
 * OJO: se MERGEAN los campos anteriores (en especial `abierto`): si no, cada mensaje del autor
 * en el grupo borraba la marca y el bot volvia a bloquear el grupo.
 */
export function registrarGrupo(chat: number | string, nombre: string | null | undefined): Grupo {
  const lista = permitidos();
  const clave = String(chat);
  const anterior = lista.grupos[clave] ?? { chat: Number(chat) || 0, nombre: null, activo: true };
  const grupo: Grupo = {
    ...anterior,
    chat: Number(chat) || 0,
    nombre: String(nombre ?? anterior.nombre ?? "").trim() || null,
    activo: true,
    ultimo: ahora(),
    actualizado: ahora(),
  };
  lista.grupos[clave] = grupo;
  guardarPermitidos(lista);
  return grupo;
}

/** ¿Esta activo el grupo? (un grupo se activa cuando el autor habla en el). */
export function grupoActivo(chat: number | string): boolean {
  return !!(grupos()[String(chat)]?.activo);
}

/** El ultimo grupo en el que hablo el autor. */
export function ultimoGrupo(): number | null {
  const activos = Object.values(grupos())
    .filter((x) => x?.activo)
    .sort((a, b) => String(b?.ultimo ?? "").localeCompare(String(a?.ultimo ?? "")));
  return activos[0]?.chat ?? null;
}

// ---------- los chats de cliente ----------

/** La ficha de un chat de cliente. */
export type Cliente = {
  chat: number;
  nombre: string | null;
  activo: boolean;
  autor: number | null;
  ts: string;
};

/** Los chats marcados como de cliente. */
export function clientes(): Record<string, Cliente> {
  const bruto = leerJson(rutaEstado(FICHEROS.clientes), {});
  return esObjeto(bruto) ? (bruto as Record<string, Cliente>) : {};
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
export function marcarCliente(
  chat: number | string,
  { autor = null, nombre = null }: { autor?: number | null; nombre?: string | null } = {},
): Cliente | null {
  const id = Number(chat);
  if (!Number.isFinite(id) || id === 0) return null;
  const lista = clientes();
  const clave = String(id);
  const anterior = lista[clave] ?? ({} as Cliente);
  const ficha: Cliente = {
    ...anterior,
    chat: id,
    nombre: String(nombre ?? anterior.nombre ?? "").trim() || null,
    activo: true,
    autor: autor != null ? Number(autor) : (anterior.autor ?? null),
    ts: ahora(),
  };
  lista[clave] = ficha;
  guardarJson(rutaEstado(FICHEROS.clientes), lista);
  return ficha;
}

/** Quita la marca de cliente (devuelve la ficha que habia, o null). */
export function quitarCliente(chat: number | string): Cliente | null {
  const id = Number(chat);
  const lista = clientes();
  const clave = String(id);
  const anterior = lista[clave] ?? null;
  if (!anterior) return null;
  delete lista[clave];
  guardarJson(rutaEstado(FICHEROS.clientes), lista);
  return anterior;
}

/** Los chats en modo cliente. */
export function listaClientes(): Cliente[] {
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
  usuarioId,
  ownerId,
  esGrupo,
  ignorarAbiertos = false,
}: {
  chat: number | string;
  thread?: number | string | null;
  usuarioId: number | string | null | undefined;
  ownerId: number | string | null | undefined;
  esGrupo: boolean;
  ignorarAbiertos?: boolean;
}): boolean {
  const uid = Number(usuarioId);
  if (!Number.isFinite(uid)) return false;
  if (uid > 0 && Number(ownerId) === uid) return true; // el autor: siempre
  if (esGrupo && !ignorarAbiertos && grupoAbierto(chat)) return true; // grupo abierto: todo el mundo
  const lista = permitidos();
  const asignados = (lista.temas?.[claveHilo(chat, thread)] ?? []).map(Number);
  if (asignados.includes(uid)) return true; // asignado a este tema
  if (!lista.usuarios.map(Number).includes(uid)) return false; // no esta en la lista global
  if (esGrupo) return Number(thread ?? 0) === 0; // en un grupo: solo el tema general
  return true; // en privado: si
}

/** Asigna (o quita, si `usuarioId` es null) un usuario de un tema. Devuelve la lista del tema. */
export function asignarTema(
  chat: number | string,
  thread: number | string | null | undefined,
  usuarioId: number | string | null,
): number[] {
  const lista = permitidos();
  const clave = claveHilo(chat, thread);
  const asignados = new Set((lista.temas?.[clave] ?? []).map(Number));
  if (usuarioId == null) asignados.clear();
  else asignados.add(Number(usuarioId));
  lista.temas = lista.temas ?? {};
  lista.temas[clave] = [...asignados];
  guardarPermitidos(lista);
  return lista.temas[clave];
}

/** Quita un usuario de un tema. Devuelve la lista del tema. */
export function quitarTema(
  chat: number | string,
  thread: number | string | null | undefined,
  usuarioId: number | string,
): number[] {
  const lista = permitidos();
  const clave = claveHilo(chat, thread);
  lista.temas = lista.temas ?? {};
  lista.temas[clave] = (lista.temas[clave] ?? []).map(Number).filter((x) => x !== Number(usuarioId));
  guardarPermitidos(lista);
  return lista.temas[clave];
}

/** Avisa UNA sola vez por usuario y hilo. Devuelve true si es la primera vez. */
export function avisoUnico(clave: string, usuarioId: number | string): boolean {
  const lista = permitidos();
  const avisados = (lista.avisados?.[clave] ?? []).map(Number);
  if (avisados.includes(Number(usuarioId))) return false;
  lista.avisados = lista.avisados ?? {};
  lista.avisados[clave] = [...new Set([...avisados, Number(usuarioId)])].slice(-100);
  guardarPermitidos(lista);
  return true;
}

/** Queda registrado el intento (para revisarlo despues). */
export function anotarDenegado({
  chat,
  thread,
  usuarioId,
  nombre,
  texto,
}: {
  chat: number | string;
  thread?: number | string | null;
  usuarioId: number | string | null | undefined;
  nombre?: string | null;
  texto?: string | null;
}): void {
  try {
    const linea = JSON.stringify({
      ts: ahora(),
      chat: Number(chat) || 0,
      thread: Number(thread ?? 0) || 0,
      usuario_id: Number(usuarioId) || 0,
      usuario: String(nombre ?? ""),
      texto: String(texto ?? "").slice(0, 500),
    });
    fs.mkdirSync(path.dirname(rutaEstado(FICHEROS.denegados)), { recursive: true });
    fs.appendFileSync(rutaEstado(FICHEROS.denegados), linea + "\n", "utf8");
  } catch {
    // registrar un denegado no puede romper el bot
  }
}
