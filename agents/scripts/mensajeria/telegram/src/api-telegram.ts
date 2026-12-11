/**
 * LA CLIENTE DE LA API DE TELEGRAM (lo general del canal).
 *
 * QUÉ ES: la capa mínima que habla con `api.telegram.org`: recibir updates, mandar texto, editar,
 * borrar, Reaction, Callback y mandar ficheros (vídeo/documento). No sabe nada de apps ni de estudios.
 *
 * REGLA DURA: el token es un SECRETO. Nunca se escribe en el log ni en un error: la URL de la API lo
 * lleva dentro, así que aquí se redacta siempre (`bot<token>` → `bot***`).
 *
 * CÓMO FALLA: un error de Telegram (por ejemplo 429, "demasiadas peticiones") se reintenta con espera;
 * un error definitivo (400, 403) se devuelve tal cual. El bot NUNCA se queda mudo por un fallo de envío:
 * quien llama decide qué hacer (reintentar, avisar o seguir).
 */

/** Una llamada a la API de Telegram. */
export type LlamadaApi = {
  /** El método de Telegram (`sendMessage`, `getUpdates`…). */
  metodo: string;
  /** Los parámetros (en JSON, sin el token). */
  cuerpo?: Record<string, unknown>;
  /** El fichero a subir (si lo hay): su contenido y su nombre. */
  archivo?: { campo: string; nombre: string; tipo: string; datos: Uint8Array<ArrayBuffer> };
  /** Los milisegundos que se espera. */
  timeoutMs?: number;
};

/** La respuesta de la API de Telegram (el `result` de Telegram). */
export type RespuestaApi<T = unknown> = { ok: true; result: T } | {
  ok: false;
  error_code: number;
  description: string;
};

/** Un fallo de la API, con el código de Telegram (para poder decidir). */
export class ErrorTelegram extends Error {
  /** El código que devolvió Telegram (429, 400, 403…). */
  readonly codigo: number;
  /** Lo que dijo Telegram (`description`). */
  readonly descripcion: string;

  constructor(codigo: number, descripcion: string) {
    super(`Telegram ${codigo}: ${descripcion}`);
    this.name = "ErrorTelegram";
    this.codigo = codigo;
    this.descripcion = descripcion;
  }
}

/** La cliente de Telegram. */
export type ClienteTelegram = {
  /** La base de la API (sin la ruta del token). */
  base: string;
  /** Si hay token (si no, la cliente no puede hacer nada). */
  listo: boolean;
  /** `getMe`: la identidad real del bot. */
  getMe(): Promise<Record<string, unknown>>;
  /** `getUpdates`: los mensajes nuevos (con `offset` para no repetirlos). */
  getUpdates(offset: number, timeoutS: number, limit?: number): Promise<unknown[]>;
  /** `sendMessage`: manda texto a un chat (con `message_thread_id` si es un tema). */
  sendMessage(destino: Destino, texto: string, extra?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** `editMessageText`: edita un mensaje ya enviado (el bot edita su respuesta). */
  editMessageText(
    chatId: number,
    messageId: number,
    texto: string,
    extra?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** `deleteMessage`: borra un mensaje del bot (NUNCA los del autor). */
  deleteMessage(chatId: number, messageId: number): Promise<boolean>;
  /** `setMessageReaction`: la reacción de recepción (los ojos). */
  setMessageReaction(chatId: number, messageId: number, emojis: string[]): Promise<boolean>;
  /** `answerCallbackQuery`: responde a un botón. */
  answerCallbackQuery(callbackId: string, texto?: string): Promise<boolean>;
  /** `sendVideo` / `sendDocument`: manda un fichero (con hilo). */
  sendFichero(destino: Destino, fichero: Fichero, extra?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /**
   * `descargarArchivo`: baja un fichero de Telegram (la nota de voz) por su `file_id`.
   *
   * POR QUÉ DOS PASOS: Telegram no manda los bytes en el update: da un `file_id`. Con ese id se pide la
   * ruta (`getFile`) y esa ruta se baja por la URL del fichero (que también lleva el token dentro).
   */
  descargarArchivo(fileId: string): Promise<{ nombre: string; tipo: string; datos: Uint8Array }>;
};

/** A dónde se manda un mensaje: el chat y el tema (0 = el tema general o el chat privado). */
export type Destino = { chat: number; thread?: number };

/** Un fichero a enviar por la API. */
export type Fichero = { nombre: string; tipo: string; datos: Uint8Array<ArrayBuffer> };

/** Quita el token de una URL (para poder escribirla en un log). */
export function redactarUrl(url: string): string {
  return String(url ?? "").replace(/bot[^/]+/, "bot***");
}

/** La espera (ms) antes de reintentar según el código de Telegram. */
function esperaDe(codigo: number, intento: number): number {
  if (codigo === 429) return 2000;
  if (codigo >= 500) return Math.min(1000 * 2 ** intento, 15000);
  return 0;
}

/**
 * Crea la cliente.
 *
 * `token` es un secreto: si falta, la cliente queda "no lista" y cada llamada falla con un error claro
 * (para que el bot lo diga y no se quede mudo en silencio).
 */
export function crearCliente(
  opt: { token: string; base?: string; timeoutMs?: number; intentos?: number },
): ClienteTelegram {
  const token = String(opt.token ?? "").trim();
  const base = (opt.base ?? "https://api.telegram.org").replace(/\/+$/, "");
  const timeoutMs = opt.timeoutMs ?? 30000;
  const intentos = opt.intentos ?? 3;

  /** Hace una llamada a la API (con reintentos) y devuelve el `result`. */
  async function llamar<T>(llamada: LlamadaApi): Promise<T> {
    if (!token) throw new ErrorTelegram(401, "falta TELEGRAM_TOKEN: el bot no puede hablar con Telegram");
    const url = `${base}/bot${token}/${llamada.metodo}`;
    let ultimo: ErrorTelegram | null = null;
    for (let intento = 0; intento < intentos; intento++) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), llamada.timeoutMs ?? timeoutMs);
        let res: Response;
        try {
          if (llamada.archivo) {
            const fd = new FormData();
            for (const [k, v] of Object.entries(llamada.cuerpo ?? {})) fd.append(k, String(v));
            fd.append(
              llamada.archivo.campo,
              new Blob([llamada.archivo.datos], { type: llamada.archivo.tipo }),
              llamada.archivo.nombre,
            );
            res = await fetch(url, { method: "POST", body: fd, signal: ctrl.signal });
          } else {
            res = await fetch(url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(llamada.cuerpo ?? {}),
              signal: ctrl.signal,
            });
          }
        } finally {
          clearTimeout(t);
        }
        const texto = await res.text();
        let json: unknown;
        try {
          json = JSON.parse(texto);
        } catch {
          throw new ErrorTelegram(res.status, `respuesta no JSON (${redactarUrl(url)})`);
        }
        const r = json as RespuestaApi<T>;
        if (r.ok) return r.result;
        ultimo = new ErrorTelegram(r.ok ? 500 : r.error_code, r.ok ? "error" : r.description);
        const espera = esperaDe(ultimo.codigo, intento);
        if (!espera) throw ultimo;
        await new Promise((res2) => setTimeout(res2, espera));
      } catch (e) {
        if (e instanceof ErrorTelegram) {
          ultimo = e;
          const espera = esperaDe(e.codigo, intento);
          if (!espera) throw e;
          await new Promise((res2) => setTimeout(res2, espera));
          continue;
        }
        ultimo = new ErrorTelegram(0, e instanceof Error ? e.message : String(e));
        await new Promise((res2) => setTimeout(res2, Math.min(1000 * 2 ** intento, 15000)));
      }
    }
    throw ultimo ?? new ErrorTelegram(0, "la llamada a Telegram falló");
  }

  return {
    base,
    listo: token.length > 0,
    async getMe() {
      return await llamar<Record<string, unknown>>({ metodo: "getMe" });
    },
    async getUpdates(offset: number, timeoutS: number, limit?: number) {
      const cuerpo: Record<string, unknown> = {
        offset,
        timeout: timeoutS,
        allowed_updates: ["message", "callback_query", "poll_answer"],
      };
      if (limit) cuerpo.limit = limit;
      const r = await llamar<unknown[]>({ metodo: "getUpdates", cuerpo, timeoutMs: (timeoutS + 15) * 1000 });
      return Array.isArray(r) ? r : [];
    },
    async sendMessage(destino: Destino, texto: string, extra: Record<string, unknown> = {}) {
      const cuerpo: Record<string, unknown> = { chat_id: destino.chat, text: texto, ...extra };
      if (destino.thread) cuerpo.message_thread_id = destino.thread;
      return await llamar<Record<string, unknown>>({ metodo: "sendMessage", cuerpo });
    },
    async editMessageText(chatId: number, messageId: number, texto: string, extra: Record<string, unknown> = {}) {
      return await llamar<Record<string, unknown>>({
        metodo: "editMessageText",
        cuerpo: { chat_id: chatId, message_id: messageId, text: texto, ...extra },
      });
    },
    async deleteMessage(chatId: number, messageId: number) {
      try {
        await llamar<boolean>({ metodo: "deleteMessage", cuerpo: { chat_id: chatId, message_id: messageId } });
        return true;
      } catch (e) {
        if (e instanceof ErrorTelegram && e.codigo === 400) return false;
        throw e;
      }
    },
    async setMessageReaction(chatId: number, messageId: number, emojis: string[]) {
      try {
        await llamar<boolean>({
          metodo: "setMessageReaction",
          cuerpo: {
            chat_id: chatId,
            message_id: messageId,
            reaction: emojis.map((e) => ({ type: "emoji", emoji: e })),
          },
        });
        return true;
      } catch (e) {
        if (e instanceof ErrorTelegram && (e.codigo === 400 || e.codigo === 403)) return false;
        throw e;
      }
    },
    async answerCallbackQuery(callbackId: string, texto?: string) {
      await llamar<boolean>({
        metodo: "answerCallbackQuery",
        cuerpo: { callback_query_id: callbackId, ...(texto ? { text: texto } : {}) },
      });
      return true;
    },
    async descargarArchivo(fileId: string) {
      const id = String(fileId ?? "").trim();
      if (!id) throw new ErrorTelegram(400, "falta el file_id");
      const info = await llamar<{ file_path?: string; file_size?: number }>({ metodo: "getFile", cuerpo: { file_id: id } });
      const ruta = String(info?.file_path ?? "");
      if (!ruta) throw new ErrorTelegram(404, "Telegram no dio la ruta del fichero");
      // La URL del fichero lleva el token dentro (no es un método de la API): se redacta al avisar.
      const url = `${base}/file/bot${token}/${ruta}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new ErrorTelegram(res.status, `no se pudo descargar el fichero (${redactarUrl(url)})`);
      const datos = new Uint8Array(await res.arrayBuffer());
      const nombre = ruta.split("/").pop() ?? "fichero";
      return { nombre, tipo: tipoPorNombre(nombre), datos };
    },
    async sendFichero(destino: Destino, fichero: Fichero, extra: Record<string, unknown> = {}) {
      const esVideo = fichero.tipo.startsWith("video/");
      const cuerpo: Record<string, unknown> = { chat_id: destino.chat, ...extra };
      if (destino.thread) cuerpo.message_thread_id = destino.thread;
      return await llamar<Record<string, unknown>>({
        metodo: esVideo ? "sendVideo" : "sendDocument",
        cuerpo,
        archivo: {
          campo: esVideo ? "video" : "document",
          nombre: fichero.nombre,
          tipo: fichero.tipo,
          datos: fichero.datos,
        },
      });
    },
  };
}

/**
 * EL TIPO DE UN FICHERO DE TELEGRAM por su nombre (las notas de voz son `.ogg`).
 *
 * Groq (el STT) mira la extensión del nombre: si no se sabe el tipo, se manda `audio/ogg`.
 */
export function tipoPorNombre(nombre: string): string {
  const n = String(nombre ?? "").toLowerCase();
  if (n.endsWith(".ogg") || n.endsWith(".oga")) return "audio/ogg";
  if (n.endsWith(".mp3")) return "audio/mpeg";
  if (n.endsWith(".wav")) return "audio/wav";
  if (n.endsWith(".m4a")) return "audio/mp4";
  if (n.endsWith(".webm")) return "audio/webm";
  if (n.endsWith(".flac")) return "audio/flac";
  return "application/octet-stream";
}

/** El instante actual en ms (se separa para poder probarlo sin reloj real). */
export const reloj = (): number => Date.now();

/** Cuánto tiempo lleva esperando el bot (para el diagnóstico). */
export function msDesde(t0: number, ahora: () => number = reloj): number {
  return Math.max(0, ahora() - t0);
}
