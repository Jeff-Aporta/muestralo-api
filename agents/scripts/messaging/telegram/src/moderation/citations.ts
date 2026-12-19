/**
 * LAS CITAS: cuando el autor responde a un mensaje anterior.
 *
 * QUE RESUELVE
 *  Telegram entrega una cita de TRES maneras y hay que atenderlas todas:
 *   · `message.reply_to_message`: el mensaje citado COMPLETO (el caso normal: el bot ve quien lo
 *     escribio, de que chat y tema es, y si tiene texto o es una nota de voz, una imagen, un
 *     video o un sticker).
 *   · `message.quote`: solo el TEXTO citado. Aqui Telegram no da ni autor ni id: el bot lo dice
 *     con honestidad en vez de suponer.
 *   · `message.external_reply`: la referencia a un mensaje de otro chat o de otro canal.
 *
 *  Con esto el bot entiende de que mensaje se trata ("como te dije", "lo de antes", "este") y
 *  responde SOBRE ese mensaje, no sobre el texto nuevo:
 *    · si la cita es de un mensaje del PROPIO bot, se dice ("el autor cita TU mensaje");
 *    · si el mensaje citado NO tiene texto, se DESCRIBE (nota de voz, imagen, video, sticker):
 *      no se omite;
 *    · si es de otro chat o de otro tema, se dice (el bot no puede saber de mas);
 *    · si el mensaje citado no esta en el historial del bot, se dice con honestidad ("no lo
 *      tengo a la vista"): no se inventa el contexto.
 *
 *  La cita es INFORMACION PARA EL MODELO: no es un mensaje suelto del autor en el chat (el texto
 *  que se guarda en el historial es el que dijo, y punto).
 *
 *  Este modulo no toca disco: el historial (y si el mensaje citado esta en el) lo pone quien llama.
 */

import { type ChatTelegram, esObject, type MessageTelegram, type UserTelegram } from "../chat/threads.ts";

/** El texto citado se recorta a esto. */
export const MAX_TEXT_CITATION = 800;

/** Los tipos de contenido de Telegram y como se describen cuando no tienen texto. */
const TYPES_MEDIA: [string, string][] = [
  ["voice", "una nota de voz (sin transcribir)"],
  ["audio", "un audio (sin transcribir)"],
  ["video", "un video"],
  ["video_note", "un video corto"],
  ["animation", "una animacion"],
  ["photo", "una imagen"],
  ["sticker", "un sticker"],
  ["document", "un documento"],
  ["contact", "una ficha de contacto"],
  ["location", "una ubicacion"],
  ["venue", "un lugar"],
  ["poll", "una encuesta"],
  ["dice", "un dado"],
  ["game", "un juego"],
  ["story", "una historia"],
  ["invoice", "una factura"],
  ["paid_media", "un contenido de pago"],
];

/**
 * Que es el mensaje, para describirlo cuando no tiene texto.
 * Devuelve null si el mensaje no lleva ningun contenido conocido.
 */
export function describirMedia(message: MessageTelegram | null | undefined): string | null {
  if (!message) return null;
  for (const [field, text] of TYPES_MEDIA) {
    if (message[field]) return text;
  }
  return null;
}

/** El texto que tiene el mensaje (el del bot, o el pie de foto de una imagen o un video). */
export function textOf(message: MessageTelegram | null | undefined): string | null {
  if (!message) return null;
  const bruto = message.text ?? message.caption ?? null;
  return bruto != null && String(bruto).trim() ? String(bruto).trim() : null;
}

/** El nombre visible de quien escribe (el bot lo necesita para saber si se cita a si mismo). */
export function nameOf(quien: UserTelegram | null | undefined): string | null {
  if (!quien) return null;
  const name = [quien.first_name, quien.last_name].filter(Boolean).join(" ").trim();
  if (name) return name;
  if (quien.username) return "@" + quien.username;
  if (quien.is_bot) return "un bot";
  return null;
}

/** Recorta un texto para el bloque de la cita (sin partir palabras por la mitad si se puede). */
export function recortar(text: string | null | undefined, max: number = MAX_TEXT_CITATION): string {
  const t = String(text ?? "").trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max);
  const last = corte.lastIndexOf(" ");
  return (last > max * 0.6 ? corte.slice(0, last) : corte).trimEnd() + "…";
}

/** De donde viene la cita y que dice. */
export type Citation = {
  /** Como la entrego Telegram. */
  origen: "reply_to_message" | "external_reply" | "quote";
  /** Quien escribio el mensaje citado (null si Telegram no lo dice). */
  autor: string | null;
  /** El id de Telegram de quien escribio el mensaje citado. */
  autorId: number | null;
  /** ¿Lo escribio un bot? */
  esBot: boolean;
  /** El texto del mensaje citado (null si no tiene). */
  texto: string | null;
  /** Que es el mensaje citado cuando no tiene texto. */
  descripcion: string | null;
  /** El id del mensaje citado. */
  mensajeId: number | null;
  /** De que chat es el mensaje citado. */
  chatId: number | null;
  /** De que tema es el mensaje citado. */
  threadId: number | null;
  /** Cuando se escribio el mensaje citado. */
  fecha: number | null;
  /** ¿Telegram ha dado el chat del mensaje citado? */
  tieneChat: boolean;
  /** ¿El mensaje citado es del propio bot? */
  esPropio: boolean;
  /** ¿El mensaje citado tiene texto? */
  tieneTexto: boolean;
};

/**
 * Extrae la cita de un mensaje de Telegram.
 * Devuelve null si el mensaje no cita nada.
 * `botId` sirve para saber si el autor esta citando al propio bot.
 */
export function extraerCitation(
  message: MessageTelegram | null | undefined,
  { botId = null }: { botId?: number | string | null } = {},
): Citation | null {
  if (!message || typeof message !== "object") return null;
  const answered = message.reply_to_message ?? null;
  const external = message.external_reply ?? null;
  const onlyText = message.quote ?? null;
  if (!answered && !external && !onlyText) return null;

  let citation: Citation;

  if (answered) {
    citation = {
      origen: "reply_to_message",
      autor: nameOf(answered.from),
      autorId: answered.from?.id ?? null,
      esBot: !!answered.from?.is_bot,
      texto: textOf(answered),
      descripcion: describirMedia(answered),
      mensajeId: answered.message_id ?? null,
      chatId: answered.chat?.id ?? null,
      threadId: answered.message_thread_id ?? null,
      fecha: answered.date ?? null,
      tieneChat: true,
      esPropio: false,
      tieneTexto: false,
    };
  } else if (external) {
    const origin = esObject(external.origin) ? external.origin : {};
    const emisor = esObject(origin["sender_user"]) ? (origin["sender_user"] as UserTelegram) : null;
    const chatOrigin = esObject(origin["chat"]) ? (origin["chat"] as ChatTelegram) : undefined;
    const chatEmisor = esObject(origin["sender_chat"]) ? (origin["sender_chat"] as { title?: string }) : undefined;
    citation = {
      origen: "external_reply",
      autor: emisor ? nameOf(emisor) : (chatEmisor?.title ?? null),
      autorId: emisor?.id ?? null,
      esBot: !!emisor?.is_bot,
      texto: textOf(external),
      descripcion: describirMedia(external),
      mensajeId: (origin["message_id"] as number | undefined) ?? external.message_id ?? null,
      chatId: chatOrigin?.id ?? external.chat?.id ?? null,
      threadId: external.message_thread_id ?? null,
      fecha: (origin["date"] as number | undefined) ?? null,
      tieneChat: true,
      esPropio: false,
      tieneTexto: false,
    };
  } else {
    // Solo el texto citado: Telegram no da autor ni id. Se dice con honestidad.
    citation = {
      origen: "quote",
      autor: null,
      autorId: null,
      esBot: false,
      texto: textOf(onlyText),
      descripcion: null,
      mensajeId: null,
      chatId: message.chat?.id ?? null,
      threadId: message.message_thread_id ?? null,
      fecha: null,
      tieneChat: false,
      esPropio: false,
      tieneTexto: false,
    };
  }

  // ¿El citado es el propio bot? (el autor responde a un mensaje del bot)
  citation.esPropio = botId != null && citation.autorId != null && String(citation.autorId) === String(botId);
  // ¿Lo citado tiene texto? (una nota de voz o una imagen no lo tienen)
  citation.tieneTexto = !!citation.texto;
  if (!citation.descripcion && !citation.tieneTexto) citation.descripcion = "un mensaje sin texto";
  return citation;
}

/** Donde esta el mensaje citado, visto desde el hilo en el que se cita. */
function whereOf(citation: Citation, chatCurrent: number | null, threadCurrent: number): string {
  const otherChat = citation.chatId != null && chatCurrent != null && Number(citation.chatId) !== Number(chatCurrent);
  const otherTopic = Number(citation.threadId ?? 0) !== Number(threadCurrent ?? 0);
  if (!otherChat && !otherTopic) return "este mismo hilo";
  const c = citation.chatId != null ? `chat ${citation.chatId}` : "otro chat";
  const t = Number(citation.threadId ?? 0) ? ` / tema ${citation.threadId}` : "";
  return `${c}${t} (otro chat o tema: no tengo ese hilo a la vista)`;
}

/** Lo que el bot sabe del mensaje citado si lo tiene guardado en su historial. */
export type EnHistory = { hay: boolean; texto?: string | null };

/**
 * El bloque de la cita que ve el modelo. Es texto para el agente: claro y sin ambiguedad.
 * `enHistorial` lo pone quien llama (el que tiene el historial): si el bot ya tiene el mensaje
 * guardado y el citado no tenia texto (una nota de voz que el bot transcribio), se usa esa
 * transcripcion: el autor si sabe de que va.
 */
export function bloqueOfCitation(
  citation: Citation | null | undefined,
  {
    chatActual: chatCurrent = null,
    threadActual: threadCurrent = 0,
    enHistorial: enHistory = null,
  }: { chatActual?: number | null; threadActual?: number | null; enHistorial?: EnHistory | null } = {},
): string {
  if (!citation) return "";
  const enView = enHistory?.hay === true;
  const quien = citation.esPropio
    ? "TU mensaje anterior"
    : citation.autor
    ? `un mensaje anterior de ${citation.autor}${citation.autorId != null ? ` (Telegram id ${citation.autorId})` : ""}`
    : "un mensaje anterior (Telegram solo me entrega el texto de la cita)";
  const where = whereOf(citation, chatCurrent, Number(threadCurrent ?? 0));
  const id = citation.mensajeId != null ? `mensaje #${citation.mensajeId}` : null;
  const details = [where, id].filter(Boolean).join(", ");
  const textHistory = !citation.tieneTexto && enHistory?.texto ? enHistory.texto : null;
  const body = citation.tieneTexto
    ? `"${recortar(citation.texto)}"`
    : textHistory
    ? `"${recortar(textHistory)}" (lo tengo transcrito en mi historial)`
    : `NO tiene texto: el autor cita ${citation.descripcion ?? "un mensaje sin texto"}`;
  const aviso = enView
    ? ""
    : " — no lo tengo en mi historial: es lo que Telegram me entrega de la cita, no lo tengo a la vista.";
  return `[Cita] El autor responde a ${quien} (${details}): ${body}${aviso}`;
}
