/**
 * LA RECEPCION: normalizar un update de Telegram a un mensaje que el bot puede atender.
 *
 * QUE RESUELVE
 *  Lo que llega de Telegram es un `update` con un `message` que trae el texto en campos distintos
 *  segun lo que se mando. Este modulo lo deja en una sola forma:
 *
 *   · el TEXTO: una foto, un video o un documento llevan su texto en `caption`, NO en `text`.
 *     Sin mirar ahi, la idea que el autor escribe al mandar una imagen se perdia (fallo real del
 *     18-nov-2026). Aqui el texto sale de `text` o, si no hay, de `caption`.
 *   · el HILO: el chat y el tema (con la clave `chat_id:message_thread_id`), normalizados.
 *   · el AUTOR: el id y el nombre visible de quien escribe.
 *   · la HUELLA: una huella idempotente del mensaje. LLEVA la clave del hilo, asi que no se pierde
 *     ni se repite nada de ningun tema (el mismo `message_id` en dos temas son dos mensajes).
 *   · el TEMA NUEVO: los mensajes de servicio del foro (`forum_topic_created`) dicen como se
 *     llama el tema que se acaba de crear.
 *
 *  Este modulo NO escribe en disco: devuelve el mensaje ya normalizado y que lo repita el motor
 *  (que es quien guarda las huellas y registra el nombre del tema) es decision de quien llama.
 */

import { createHash } from "node:crypto";
import { keyThread, esObject, threadOf, type MessageTelegram } from "../chat/threads.ts";
import { type Citation, describirMedia, extraerCitation, nameOf } from "../moderation/citations.ts";

/** Un mensaje ya normalizado, listo para que lo atienda el bot. */
export type MessageReceived = {
  tipo: "mensaje";
  /** El chat de donde viene. */
  chatId: number;
  /** El tema (0 si no hay foro, o si es el tema general). */
  threadId: number;
  /** La clave del hilo: `chat_id:message_thread_id`. */
  clave: string;
  /** ¿Es un grupo? */
  esGrupo: boolean;
  /** ¿Es un grupo con temas? */
  esForo: boolean;
  /** El tipo de chat que dice Telegram ("private", "group", "supergroup"...). */
  tipoChat: string;
  /** El id del mensaje en el chat. */
  mensajeId: number | null;
  /** Cuando se mando (segundos). */
  fecha: number | null;
  /** Quien escribe (id de Telegram; 0 si el mensaje no venia de alguien). */
  usuarioId: number;
  /** Quien escribe (nombre visible). */
  usuario: string | null;
  /** El texto del mensaje (de `text` o de `caption`). */
  texto: string;
  /** ¿Tiene texto? */
  tieneTexto: boolean;
  /** ¿Es una nota de voz (hay que transcribirla)? */
  esNotaVoz: boolean;
  /**
   * El `file_id` de la nota de voz (o del audio), para bajarla de Telegram y transcribirla.
   *
   * POR QUÉ: Telegram no manda los bytes en el update: da un `file_id` (el fichero se baja luego).
   */
  archivoId: string | null;
  /** El tipo que dice Telegram del fichero (`audio/ogg` en las notas de voz). */
  archivoTipo: string | null;
  /** ¿Lleva imagen, video, documento... ? */
  tieneMedio: boolean;
  /** ¿El autor responde a un mensaje anterior (una cita)? */
  tieneCita: boolean;
  /** Que lleva el mensaje cuando no tiene texto. */
  descripcion: string | null;
  /** La huella idempotente del mensaje (lleva la clave del hilo). */
  huella: string;
  /** La cita, si el autor esta respondiendo a un mensaje anterior. */
  cita: Citation | null;
};

/** Un mensaje de servicio del foro: se ha creado (o renombrado) un tema. */
export type TopicNew = {
  tipo: "tema";
  chatId: number;
  threadId: number;
  clave: string;
  nombre: string;
};

/** Lo que sale de la recepcion. */
export type Recepcion = MessageReceived | TopicNew;

/**
 * EL TEXTO del mensaje: `text` o, si no hay, `caption` (la foto, el video y el documento
 * llevan ahi el pie de foto del autor).
 */
export function textOf(message: MessageTelegram | null | undefined): string {
  if (!message) return "";
  return String(message.text || message.caption || "").trim();
}

/**
 * LA HUELLA del mensaje: sirve para no atenderlo dos veces.
 * LLEVA la clave del hilo: el mismo `message_id` en dos temas son dos mensajes distintos.
 * `marca` distingue, por ejemplo, una nota de voz (la huella no cambia cuando se transcribe).
 */
export function huellaMessage(
  key: string,
  messageId: number | null | undefined,
  text: string | null | undefined,
  brand = "",
): string {
  const semilla = `${key}|${Number(messageId ?? 0) || 0}|${String(text ?? "")}|${brand}`;
  return createHash("sha256").update(semilla).digest("hex").slice(0, 16);
}

/**
 * Normaliza un update de Telegram.
 * Devuelve null si el update no trae un mensaje que atender (una pulsacion de boton, un voto en
 * una encuesta, o un mensaje sin texto ni contenido).
 */
export function normalizeUpdate(
  update: unknown,
  { botId = null }: { botId?: number | string | null } = {},
): Recepcion | null {
  if (!esObject(update)) return null;
  const crudo = update["message"];
  if (!esObject(crudo)) return null;
  const message = crudo as MessageTelegram;
  if (!message.chat || message.chat.id == null) return null;

  const hilo = threadOf(message);

  // 1. Los mensajes de servicio del foro: dicen como se llama el tema que se acaba de crear.
  //    Se usa el hilo CRUDO (sin normalizar): el hilo 1 es un tema con su propio nombre.
  const nameTopic = message.forum_topic_created?.name ?? message.forum_topic_edited?.name;
  if (nameTopic != null && String(nameTopic).trim()) {
    const thread = Number(message.message_thread_id ?? 0) || 0;
    if (!thread) return null;
    return {
      tipo: "tema",
      chatId: hilo.chat,
      threadId: thread,
      clave: keyThread(hilo.chat, thread),
      nombre: String(nameTopic).trim(),
    };
  }

  // 2. El texto (de `text` o de `caption`), el autor y el contenido.
  const text = textOf(message);
  const description = describirMedia(message);
  const esNoteVoice = message.voice != null || message.audio != null;
  // El fichero de la nota de voz: su `file_id` (para bajarlo) y su tipo.
  const medio = (message.voice ?? message.audio ?? null) as Record<string, unknown> | null;
  const fileId = medio?.["file_id"] != null ? String(medio["file_id"]) : null;
  const fileType = medio?.["mime_type"] != null ? String(medio["mime_type"]) : null;
  if (!text && !description) return null; // un mensaje sin texto ni contenido no se atiende

  const de = message.from;
  const userId = de?.id != null ? Number(de.id) : 0;
  const citation = extraerCitation(message, { botId });

  return {
    tipo: "mensaje",
    chatId: hilo.chat,
    threadId: hilo.thread,
    clave: hilo.clave,
    esGrupo: hilo.esGrupo,
    esForo: hilo.esForo,
    tipoChat: hilo.tipo,
    mensajeId: message.message_id ?? null,
    fecha: message.date ?? null,
    usuarioId: Number.isFinite(userId) ? userId : 0,
    usuario: nameOf(de),
    texto: text,
    tieneTexto: !!text,
    esNotaVoz: esNoteVoice,
    archivoId: fileId,
    archivoTipo: fileType,
    tieneMedio: description != null,
    tieneCita: citation != null,
    descripcion: description,
    huella: huellaMessage(hilo.clave, message.message_id, text, esNoteVoice ? "voz" : ""),
    cita: citation,
  };
}

/**
 * Las huellas de los mensajes ya atendidos.
 * Es solo la memoria de las huellas (el que las guarda en disco es el motor): cuando se llena,
 * se queda con las ultimas, para no crecer sin fin.
 */
export class FingerprintRegistry {
  #list: string[] = [];

  constructor(
    private readonly maximo: number = 4000,
    private readonly conservar: number = 2000,
  ) {}

  /** Carga las huellas que ya habia (de donde las tenga el motor). */
  cargar(list: Iterable<string>): void {
    this.#list = [...list];
  }

  /** ¿Esta vista esta huella? (el mensaje ya se atendio). */
  visto(huella: string): boolean {
    return this.#list.includes(huella);
  }

  /** Apunta la huella. Devuelve true si es nueva (false si ya estaba). */
  marcar(huella: string): boolean {
    if (!huella || this.#list.includes(huella)) return false;
    this.#list.push(huella);
    if (this.#list.length > this.maximo) this.#list = this.#list.slice(-this.conservar);
    return true;
  }

  /** Las huellas guardadas. */
  listar(): string[] {
    return [...this.#list];
  }

  /** Cuantas hay. */
  tamano(): number {
    return this.#list.length;
  }
}
