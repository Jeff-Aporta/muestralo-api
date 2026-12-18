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

import { type ChatTelegram, esObjeto, type MensajeTelegram, type UsuarioTelegram } from "../chat/threads.ts";

/** El texto citado se recorta a esto. */
export const MAX_TEXTO_CITA = 800;

/** Los tipos de contenido de Telegram y como se describen cuando no tienen texto. */
const TIPOS_MEDIA: [string, string][] = [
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
export function describirMedia(mensaje: MensajeTelegram | null | undefined): string | null {
  if (!mensaje) return null;
  for (const [campo, texto] of TIPOS_MEDIA) {
    if (mensaje[campo]) return texto;
  }
  return null;
}

/** El texto que tiene el mensaje (el del bot, o el pie de foto de una imagen o un video). */
export function textoDe(mensaje: MensajeTelegram | null | undefined): string | null {
  if (!mensaje) return null;
  const bruto = mensaje.text ?? mensaje.caption ?? null;
  return bruto != null && String(bruto).trim() ? String(bruto).trim() : null;
}

/** El nombre visible de quien escribe (el bot lo necesita para saber si se cita a si mismo). */
export function nombreDe(quien: UsuarioTelegram | null | undefined): string | null {
  if (!quien) return null;
  const nombre = [quien.first_name, quien.last_name].filter(Boolean).join(" ").trim();
  if (nombre) return nombre;
  if (quien.username) return "@" + quien.username;
  if (quien.is_bot) return "un bot";
  return null;
}

/** Recorta un texto para el bloque de la cita (sin partir palabras por la mitad si se puede). */
export function recortar(texto: string | null | undefined, max: number = MAX_TEXTO_CITA): string {
  const t = String(texto ?? "").trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max);
  const ultimo = corte.lastIndexOf(" ");
  return (ultimo > max * 0.6 ? corte.slice(0, ultimo) : corte).trimEnd() + "…";
}

/** De donde viene la cita y que dice. */
export type Cita = {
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
export function extraerCita(
  mensaje: MensajeTelegram | null | undefined,
  { botId = null }: { botId?: number | string | null } = {},
): Cita | null {
  if (!mensaje || typeof mensaje !== "object") return null;
  const respondido = mensaje.reply_to_message ?? null;
  const externo = mensaje.external_reply ?? null;
  const soloTexto = mensaje.quote ?? null;
  if (!respondido && !externo && !soloTexto) return null;

  let cita: Cita;

  if (respondido) {
    cita = {
      origen: "reply_to_message",
      autor: nombreDe(respondido.from),
      autorId: respondido.from?.id ?? null,
      esBot: !!respondido.from?.is_bot,
      texto: textoDe(respondido),
      descripcion: describirMedia(respondido),
      mensajeId: respondido.message_id ?? null,
      chatId: respondido.chat?.id ?? null,
      threadId: respondido.message_thread_id ?? null,
      fecha: respondido.date ?? null,
      tieneChat: true,
      esPropio: false,
      tieneTexto: false,
    };
  } else if (externo) {
    const origen = esObjeto(externo.origin) ? externo.origin : {};
    const emisor = esObjeto(origen["sender_user"]) ? (origen["sender_user"] as UsuarioTelegram) : null;
    const chatOrigen = esObjeto(origen["chat"]) ? (origen["chat"] as ChatTelegram) : undefined;
    const chatEmisor = esObjeto(origen["sender_chat"]) ? (origen["sender_chat"] as { title?: string }) : undefined;
    cita = {
      origen: "external_reply",
      autor: emisor ? nombreDe(emisor) : (chatEmisor?.title ?? null),
      autorId: emisor?.id ?? null,
      esBot: !!emisor?.is_bot,
      texto: textoDe(externo),
      descripcion: describirMedia(externo),
      mensajeId: (origen["message_id"] as number | undefined) ?? externo.message_id ?? null,
      chatId: chatOrigen?.id ?? externo.chat?.id ?? null,
      threadId: externo.message_thread_id ?? null,
      fecha: (origen["date"] as number | undefined) ?? null,
      tieneChat: true,
      esPropio: false,
      tieneTexto: false,
    };
  } else {
    // Solo el texto citado: Telegram no da autor ni id. Se dice con honestidad.
    cita = {
      origen: "quote",
      autor: null,
      autorId: null,
      esBot: false,
      texto: textoDe(soloTexto),
      descripcion: null,
      mensajeId: null,
      chatId: mensaje.chat?.id ?? null,
      threadId: mensaje.message_thread_id ?? null,
      fecha: null,
      tieneChat: false,
      esPropio: false,
      tieneTexto: false,
    };
  }

  // ¿El citado es el propio bot? (el autor responde a un mensaje del bot)
  cita.esPropio = botId != null && cita.autorId != null && String(cita.autorId) === String(botId);
  // ¿Lo citado tiene texto? (una nota de voz o una imagen no lo tienen)
  cita.tieneTexto = !!cita.texto;
  if (!cita.descripcion && !cita.tieneTexto) cita.descripcion = "un mensaje sin texto";
  return cita;
}

/** Donde esta el mensaje citado, visto desde el hilo en el que se cita. */
function dondeDe(cita: Cita, chatActual: number | null, threadActual: number): string {
  const otroChat = cita.chatId != null && chatActual != null && Number(cita.chatId) !== Number(chatActual);
  const otroTema = Number(cita.threadId ?? 0) !== Number(threadActual ?? 0);
  if (!otroChat && !otroTema) return "este mismo hilo";
  const c = cita.chatId != null ? `chat ${cita.chatId}` : "otro chat";
  const t = Number(cita.threadId ?? 0) ? ` / tema ${cita.threadId}` : "";
  return `${c}${t} (otro chat o tema: no tengo ese hilo a la vista)`;
}

/** Lo que el bot sabe del mensaje citado si lo tiene guardado en su historial. */
export type EnHistorial = { hay: boolean; texto?: string | null };

/**
 * El bloque de la cita que ve el modelo. Es texto para el agente: claro y sin ambiguedad.
 * `enHistorial` lo pone quien llama (el que tiene el historial): si el bot ya tiene el mensaje
 * guardado y el citado no tenia texto (una nota de voz que el bot transcribio), se usa esa
 * transcripcion: el autor si sabe de que va.
 */
export function bloqueDeCita(
  cita: Cita | null | undefined,
  {
    chatActual = null,
    threadActual = 0,
    enHistorial = null,
  }: { chatActual?: number | null; threadActual?: number | null; enHistorial?: EnHistorial | null } = {},
): string {
  if (!cita) return "";
  const enVista = enHistorial?.hay === true;
  const quien = cita.esPropio
    ? "TU mensaje anterior"
    : cita.autor
    ? `un mensaje anterior de ${cita.autor}${cita.autorId != null ? ` (Telegram id ${cita.autorId})` : ""}`
    : "un mensaje anterior (Telegram solo me entrega el texto de la cita)";
  const donde = dondeDe(cita, chatActual, Number(threadActual ?? 0));
  const id = cita.mensajeId != null ? `mensaje #${cita.mensajeId}` : null;
  const detalles = [donde, id].filter(Boolean).join(", ");
  const textoHistorial = !cita.tieneTexto && enHistorial?.texto ? enHistorial.texto : null;
  const cuerpo = cita.tieneTexto
    ? `"${recortar(cita.texto)}"`
    : textoHistorial
    ? `"${recortar(textoHistorial)}" (lo tengo transcrito en mi historial)`
    : `NO tiene texto: el autor cita ${cita.descripcion ?? "un mensaje sin texto"}`;
  const aviso = enVista
    ? ""
    : " — no lo tengo en mi historial: es lo que Telegram me entrega de la cita, no lo tengo a la vista.";
  return `[Cita] El autor responde a ${quien} (${detalles}): ${cuerpo}${aviso}`;
}
