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
export type CallApi = {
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
export type ResponseApi<T = unknown> = { ok: true; result: T } | {
  ok: false;
  error_code: number;
  description: string;
};

/** Un fallo de la API, con el código de Telegram (para poder decidir). */
export class TelegramFailure extends Error {
  /** El código que devolvió Telegram (429, 400, 403…). */
  readonly codigo: number;
  /** Lo que dijo Telegram (`description`). */
  readonly descripcion: string;

  constructor(code: number, description: string) {
    super(`Telegram ${code}: ${description}`);
    this.name = "ErrorTelegram";
    this.codigo = code;
    this.descripcion = description;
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
  sendMessage(destino: Destino, text: string, extra?: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** `editMessageText`: edita un mensaje ya enviado (el bot edita su respuesta). */
  editMessageText(
    chatId: number,
    messageId: number,
    text: string,
    extra?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** `deleteMessage`: borra un mensaje del bot (NUNCA los del autor). */
  deleteMessage(chatId: number, messageId: number): Promise<boolean>;
  /** `setMessageReaction`: la reacción de recepción (los ojos). */
  setMessageReaction(chatId: number, messageId: number, emojis: string[]): Promise<boolean>;
  /** `answerCallbackQuery`: responde a un botón. */
  answerCallbackQuery(callbackId: string, text?: string): Promise<boolean>;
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
function esperaOf(code: number, attempt: number): number {
  if (code === 429) return 2000;
  if (code >= 500) return Math.min(1000 * 2 ** attempt, 15000);
  return 0;
}

/**
 * Crea la cliente.
 *
 * `token` es un secreto: si falta, la cliente queda "no lista" y cada llamada falla con un error claro
 * (para que el bot lo diga y no se quede mudo en silencio).
 */
export function createClient(
  opt: { token: string; base?: string; timeoutMs?: number; intentos?: number },
): ClienteTelegram {
  const token = String(opt.token ?? "").trim();
  const base = (opt.base ?? "https://api.telegram.org").replace(/\/+$/, "");
  const timeoutMs = opt.timeoutMs ?? 30000;
  const attempts = opt.intentos ?? 3;

  /** Hace una llamada a la API (con reintentos) y devuelve el `result`. */
  async function llamar<T>(call: CallApi): Promise<T> {
    if (!token) throw new TelegramFailure(401, "falta TELEGRAM_TOKEN: el bot no puede hablar con Telegram");
    const url = `${base}/bot${token}/${call.metodo}`;
    let last: TelegramFailure | null = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), call.timeoutMs ?? timeoutMs);
        let res: Response;
        try {
          if (call.archivo) {
            const fd = new FormData();
            for (const [k, v] of Object.entries(call.cuerpo ?? {})) fd.append(k, String(v));
            fd.append(
              call.archivo.campo,
              new Blob([call.archivo.datos], { type: call.archivo.tipo }),
              call.archivo.nombre,
            );
            res = await fetch(url, { method: "POST", body: fd, signal: ctrl.signal });
          } else {
            res = await fetch(url, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(call.cuerpo ?? {}),
              signal: ctrl.signal,
            });
          }
        } finally {
          clearTimeout(t);
        }
        const text = await res.text();
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new TelegramFailure(res.status, `respuesta no JSON (${redactarUrl(url)})`);
        }
        const r = json as ResponseApi<T>;
        if (r.ok) return r.result;
        last = new TelegramFailure(r.ok ? 500 : r.error_code, r.ok ? "error" : r.description);
        const espera = esperaOf(last.codigo, attempt);
        if (!espera) throw last;
        await new Promise((res2) => setTimeout(res2, espera));
      } catch (e) {
        if (e instanceof TelegramFailure) {
          last = e;
          const espera = esperaOf(e.codigo, attempt);
          if (!espera) throw e;
          await new Promise((res2) => setTimeout(res2, espera));
          continue;
        }
        last = new TelegramFailure(0, e instanceof Error ? e.message : String(e));
        await new Promise((res2) => setTimeout(res2, Math.min(1000 * 2 ** attempt, 15000)));
      }
    }
    throw last ?? new TelegramFailure(0, "la llamada a Telegram falló");
  }

  return {
    base,
    listo: token.length > 0,
    async getMe() {
      return await llamar<Record<string, unknown>>({ metodo: "getMe" });
    },
    async getUpdates(offset: number, timeoutS: number, limit?: number) {
      const body: Record<string, unknown> = {
        offset,
        timeout: timeoutS,
        allowed_updates: ["message", "callback_query", "poll_answer"],
      };
      if (limit) body.limit = limit;
      const r = await llamar<unknown[]>({ metodo: "getUpdates", cuerpo: body, timeoutMs: (timeoutS + 15) * 1000 });
      return Array.isArray(r) ? r : [];
    },
    async sendMessage(destino: Destino, text: string, extra: Record<string, unknown> = {}) {
      const body: Record<string, unknown> = { chat_id: destino.chat, text: text, ...extra };
      if (destino.thread) body.message_thread_id = destino.thread;
      return await llamar<Record<string, unknown>>({ metodo: "sendMessage", cuerpo: body });
    },
    async editMessageText(chatId: number, messageId: number, text: string, extra: Record<string, unknown> = {}) {
      return await llamar<Record<string, unknown>>({
        metodo: "editMessageText",
        cuerpo: { chat_id: chatId, message_id: messageId, text: text, ...extra },
      });
    },
    async deleteMessage(chatId: number, messageId: number) {
      try {
        await llamar<boolean>({ metodo: "deleteMessage", cuerpo: { chat_id: chatId, message_id: messageId } });
        return true;
      } catch (e) {
        if (e instanceof TelegramFailure && e.codigo === 400) return false;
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
        if (e instanceof TelegramFailure && (e.codigo === 400 || e.codigo === 403)) return false;
        throw e;
      }
    },
    async answerCallbackQuery(callbackId: string, text?: string) {
      await llamar<boolean>({
        metodo: "answerCallbackQuery",
        cuerpo: { callback_query_id: callbackId, ...(text ? { text: text } : {}) },
      });
      return true;
    },
    async descargarArchivo(fileId: string) {
      const id = String(fileId ?? "").trim();
      if (!id) throw new TelegramFailure(400, "falta el file_id");
      const info = await llamar<{ file_path?: string; file_size?: number }>({ metodo: "getFile", cuerpo: { file_id: id } });
      const route = String(info?.file_path ?? "");
      if (!route) throw new TelegramFailure(404, "Telegram no dio la ruta del fichero");
      // La URL del fichero lleva el token dentro (no es un método de la API): se redacta al avisar.
      const url = `${base}/file/bot${token}/${route}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new TelegramFailure(res.status, `no se pudo descargar el fichero (${redactarUrl(url)})`);
      const data = new Uint8Array(await res.arrayBuffer());
      const name = route.split("/").pop() ?? "fichero";
      return { nombre: name, tipo: typePorName(name), datos: data };
    },
    async sendFichero(destino: Destino, fichero: Fichero, extra: Record<string, unknown> = {}) {
      const esVideo = fichero.tipo.startsWith("video/");
      const body: Record<string, unknown> = { chat_id: destino.chat, ...extra };
      if (destino.thread) body.message_thread_id = destino.thread;
      return await llamar<Record<string, unknown>>({
        metodo: esVideo ? "sendVideo" : "sendDocument",
        cuerpo: body,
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
export function typePorName(name: string): string {
  const n = String(name ?? "").toLowerCase();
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
export function msSince(t0: number, now: () => number = reloj): number {
  return Math.max(0, now() - t0);
}
