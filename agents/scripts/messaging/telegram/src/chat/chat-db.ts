/**
 * LA CONVERSACIÓN DEL CHAT, GUARDADA CON DER (el repo DER, consumido por CDN con el SHA fijo).
 *
 * REGLAS DE ESTA CAPA:
 *  · la conexión y todas las consultas pasan por DER/Kysely;
 *  · la única SQL directa son los PRAGMA de configuración de SQLite (WAL, busy_timeout), porque la
 *    fábrica `sqliteDatabase()` de DER no expone opciones de conexión;
 *  · la CONVERSACIÓN se guarda con el plugin de mensajes de DER (el transversal): las filas de
 *    `com_mensajes` (el índice en el hilo y el historial de versiones) y de `com_adjuntos` (las
 *    fichas de voz e imágenes). Esas tablas las crea el propio plugin;
 *  · la tabla companion `telegram_mensajes` guarda lo que es de Telegram y no del plugin: el
 *    msg_id, la dirección, el tipo, la fecha, las reacciones y el enlace con el hilo;
 *  · el cursor de getUpdates y el mensaje se escriben en la MISMA transacción;
 *  · el bot edita su propio mensaje (la traza que se vuelve la respuesta): el plugin guarda las
 *    versiones, así que lo anterior no se pierde;
 *  · la tabla `mensajes` (la que usaba la primera versión del bot, antes del plugin) sólo se lee:
 *    se migra al plugin sin perder nada y no se escribe más.
 *
 * QUÉ NO HAY AQUÍ: nada de una app concreta. Esto es la conversación, su trazabilidad y su
 * retención, y valen lo mismo en el PC que en el VPS.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  createServer,
  type Database,
  nodeSqliteAdapter,
  ServerController,
  type ServerCtx,
  type ServerPlugin,
  sqliteDatabase,
} from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { mensajesServer } from "@Jeff-Aporta/DER/src/03-plugins/com-mensajes/server.ts";
import { compararIndices } from "@Jeff-Aporta/DER/src/03-plugins/common/social.ts";
import {
  EventEntity,
  ThreadEntity,
  MessageTelegramEntity,
  OldMessageEntity,
  MetaEntity,
  TurnEntity,
} from "./chat-db-schema.ts";
import { type RowRetention, planPurgeChat } from "../moderation/retention.ts";

const CURSOR_KEY = "cursor_getupdates";
const MIGRACION_KEY = "migracion_historial_jsonl_v1";
const OLD_MIGRATION_KEY = "migracion_tabla_propia_v1";

/** El espacio del plugin donde vive la conversación de Telegram. */
export const SPACE_TELEGRAM = "telegram";

const now = () => new Date();
const iso = (v: unknown): string => v instanceof Date ? v.toISOString() : new Date(String(v ?? now())).toISOString();
const hash = (s: unknown) => crypto.createHash("sha256").update(String(s ?? "")).digest("hex");
const text = (v: unknown) => String(v ?? "");
const integer = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/** Una versión del contenido de un mensaje (la del plugin). */
export type Version = { contenido: string; fhcre: string; adjuntos: string[] };
/** Una fila del plugin de mensajes (la del hilo). */
export type RowThread = {
  tdespacio: string;
  iref: string;
  imensaje: string;
  jcontenido: Version[] | null;
  indexcita: string | null;
  bactivo: boolean;
  iusuario: string | null;
};
/** La ficha de un adjunto (voz, imagen) que se registra en el plugin. */
export type AdjuntoNew = {
  nombre: string;
  mime?: string | null | undefined;
  bytes?: number | null | undefined;
  clave?: string | null | undefined;
  url?: string | null | undefined;
  jmeta?: unknown | undefined;
};

export type StateTurn = "en_curso" | "hecho" | "fallo" | "interrumpido";

/** Una consulta de DER (la que acepta `query()`). */
type Query = Parameters<ServerController<any>["query"]>[0];

export type InputChat = {
  cursor: number;
  updateId?: number | null;
  chatId: string | number;
  threadId?: number | null;
  clave: string;
  tema?: string | null;
  usuarioId?: string | number | null;
  usuarioNombre?: string | null;
  msgId?: number | null;
  tipo?: string | null;
  texto: string;
  meta?: Record<string, unknown> | null;
  hash?: string | null;
  pendiente?: boolean;
  ts?: string | Date | null;
  /** A qué mensaje responde (msg_id de Telegram): se busca su índice en el hilo. */
  respondeA?: number | null;
  /** El índice del mensaje citado en el hilo (si ya se sabe). */
  indexcita?: string | null;
  /** Adjuntos (voz, imágenes): se registran en el plugin y se cuelgan del mensaje. */
  adjuntos?: AdjuntoNew[] | null;
};

export type OutputChat = {
  chatId: string | number;
  threadId?: number | null;
  clave: string;
  tema?: string | null;
  texto: string;
  tipo?: string | null;
  msgId?: number | null;
  turnoId?: number | null;
  entradaIds?: number[];
  hash?: string | null;
  meta?: Record<string, unknown> | null;
  enviado?: boolean;
  ts?: string | Date | null;
  /** El msg_id del mensaje de Telegram que se edita (la traza que se vuelve la respuesta). */
  editaMsgId?: number | null;
  /** El índice del mensaje del hilo que se edita (si ya se sabe). */
  editaI?: string | null;
  /** A qué mensaje responde (msg_id de Telegram). */
  respondeA?: number | null;
  adjuntos?: AdjuntoNew[] | null;
};

/** El bot escribe "out" y el autor "in". */
export class ChatDatabase {
  readonly file: string;
  raw: DatabaseSync | null = null;
  db: Database | null = null;
  /** El plugin de mensajes de DER (el transversal): aquí vive la conversación. */
  plugin: ServerPlugin | null = null;
  /** Controller del plugin para la entidad `mensajes` (el hilo). */
  mensajes: ServerController<any> | null = null;
  /** Controller del plugin para la entidad `adjuntos` (la ficha de voz e imágenes). */
  adjuntos: ServerController<any> | null = null;
  /** Tabla companion: los metadatos de Telegram y el enlace con el hilo del plugin. */
  tg: ServerController<any> | null = null;
  /** La tabla que usaba el bot antes del plugin: sólo se lee (para migrarla). */
  vieja: ServerController<any> | null = null;
  hilos: ServerController<any> | null = null;
  turnos: ServerController<any> | null = null;
  eventos: ServerController<any> | null = null;
  meta: ServerController<any> | null = null;
  listo = false;

  constructor(file: string) {
    this.file = file;
  }

  /**
   * Abre la base y la deja lista.
   *
   * `historial` es el JSONL de respaldo (se importa si se pasa); `cursorInicial` es el cursor con el
   * que se arranca (sólo si no hay ninguno guardado); `migrarTablaVieja` decide si se migra la tabla
   * legacy al plugin.
   */
  async init(
    opts: {
      historial?: string | null;
      cursorInicial?: number | null;
      chatRespaldo?: string | number | null;
      migrarTablaVieja?: boolean;
    } = {},
  ): Promise<this> {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.raw = new DatabaseSync(this.file);

    // Única SQL directa: configuración de la conexión. DER no expone opciones al crear
    // `sqliteDatabase()`; no hay consultas ni datos fuera de DER.
    this.raw.exec("PRAGMA journal_mode = WAL;");
    this.raw.exec("PRAGMA busy_timeout = 5000;");
    this.raw.exec("PRAGMA synchronous = NORMAL;");
    this.raw.exec("PRAGMA foreign_keys = ON;");

    // `nodeSqliteAdapter` es el adaptador oficial de DER para node:sqlite y conserva el contrato de
    // parámetros de Kysely (Deno 2 y Node 22+).
    this.db = sqliteDatabase(nodeSqliteAdapter(this.raw) as never);

    // El plugin de mensajes de DER: el hilo de la conversación (com_mensajes) y las fichas de los
    // adjuntos (com_adjuntos). Los crea el propio plugin.
    this.plugin = createServer(mensajesServer, { db: this.db, cfg: {} });
    this.mensajes = this.plugin.controllers["mensajes"];
    this.adjuntos = this.plugin.controllers["adjuntos"];

    // La tabla companion (los metadatos de Telegram) y el resto.
    this.tg = new ServerController(MessageTelegramEntity, {
      db: this.db,
      indexes: [
        { columns: ["clave", "ts"], name: "ix_tg_mensajes_hilo_ts" },
        { columns: ["direccion", "respondido"], name: "ix_tg_mensajes_respuesta" },
        { columns: ["turno_id"], name: "ix_tg_mensajes_turno" },
        { columns: ["update_id"], name: "ix_tg_mensajes_update" },
        { columns: ["chat_id", "msg_id_telegram"], name: "ix_tg_mensajes_msgid" },
      ],
    });
    this.vieja = new ServerController(OldMessageEntity, { db: this.db, register: false });
    this.hilos = new ServerController(ThreadEntity, {
      db: this.db,
      indexes: [{ columns: ["chat_id", "thread_id"], name: "ix_hilos_chat_thread" }],
    });
    this.turnos = new ServerController(TurnEntity, {
      db: this.db,
      indexes: [{ columns: ["clave", "estado"], name: "ix_turnos_clave_estado" }],
    });
    this.eventos = new ServerController(EventEntity, {
      db: this.db,
      indexes: [{ columns: ["ts"], name: "ix_eventos_ts" }],
    });
    this.meta = new ServerController(MetaEntity, { db: this.db });

    await this.db.seed();
    // Sincroniza columnas nuevas con DER (no SQL crudo). Se hace una sola vez al arrancar; luego
    // las consultas calientes son una lectura por clave.
    await this.mensajes!.syncSchema({ keepExtra: true });
    await this.adjuntos!.syncSchema({ keepExtra: true });
    await this.tg!.syncSchema({ keepExtra: true });
    await this.hilos!.syncSchema({ keepExtra: true });
    await this.turnos!.syncSchema({ keepExtra: true });
    await this.eventos!.syncSchema({ keepExtra: true });
    await this.meta!.syncSchema({ keepExtra: true });
    this.listo = true;

    // La tabla que usaba el bot antes del plugin pasa al plugin (sin perder nada).
    if (opts.migrarTablaVieja !== false) await this.migrarTablaVieja();
    if (opts.historial) {
      await this.migrarHistorial(opts.historial, opts.chatRespaldo ?? null);
    }
    if (opts.cursorInicial !== null && opts.cursorInicial !== undefined) {
      const current = await this.cursor();
      if (current === null) await this.setCursor(Number(opts.cursorInicial));
    }
    return this;
  }

  async close(): Promise<void> {
    this.listo = false;
    if (this.db) {
      // `destroy()` cierra la conexión (y con ella el `node:sqlite` de debajo).
      await this.db.destroy();
      this.db = null;
    }
    this.raw = null;
  }

  // ------------------------------------------------------------------ helpers DER

  /** El contexto de una llamada: si hay transacción, la usa (el mensaje y el cursor van juntos). */
  #ctx(tx?: Partial<ServerCtx>): ServerCtx {
    return {
      exec: tx?.exec ?? this.db!.kysely,
      inTransaction: !!tx?.inTransaction,
      state: {},
      session: null,
    };
  }

  async #metaGet(ctx: Partial<ServerCtx>, key: string) {
    const rows = await this.meta!.query({ where: { clave: key }, pageSize: 1 }, ctx);
    return rows[0] ?? null;
  }

  async #metaSet(ctx: Partial<ServerCtx>, key: string, value: unknown) {
    const row = await this.#metaGet(ctx, key);
    const data = {
      clave: key,
      valor: typeof value === "string" ? value : JSON.stringify(value ?? null),
      actualizado_ts: now(),
    };
    if (row) return await this.meta!.put(data, ctx);
    return await this.meta!.post(data, ctx);
  }

  async #event(ctx: Partial<ServerCtx>, tipo: string, detail: string, meta: Record<string, unknown> | null = null) {
    return await this.eventos!.post(
      { ts: now(), tipo, detalle: detail, meta_json: meta ?? {} },
      ctx,
    );
  }

  async #upsertThread(
    ctx: Partial<ServerCtx>,
    d: {
      clave: string;
      chatId: string | number;
      threadId: number;
      nombre?: string | null;
      ts?: Date;
      msgId?: number | null;
      estado?: string;
    },
  ) {
    const key = String(d.clave);
    const chatId = String(d.chatId);
    const threadId = Number(d.threadId ?? 0);
    const ts = d.ts ?? now();
    const name = String(d.nombre ?? (threadId > 0 ? `tema ${threadId}` : "chat privado"));
    const state = String(d.estado ?? "activo");
    const previo = await this.hilos!.get({ clave: key }, ctx);
    if (!previo) {
      return await this.hilos!.post({
        clave: key,
        chat_id: chatId,
        thread_id: threadId,
        nombre: name,
        creado_ts: ts,
        ultimo_ts: ts,
        ultimo_msg_id: d.msgId ?? null,
        estado: state,
      }, ctx);
    }
    return await this.hilos!.put({
      clave: key,
      chat_id: chatId,
      thread_id: threadId,
      nombre: name,
      ultimo_ts: ts,
      ultimo_msg_id: d.msgId ?? null,
      estado: state,
    }, ctx);
  }

  // ------------------------------------------------------------------ el plugin de mensajes (DER)

  /** `POST mensajes/publicar`: el plugin calcula el índice siguiente del hilo. */
  async #publish(input: Record<string, unknown>, ctx: Partial<ServerCtx>): Promise<RowThread> {
    const handler = this.mensajes!.config.paths?.["publicar"]?.handler;
    if (!handler) throw new Error("el plugin de mensajes no expone la acción publicar");
    const llamar = async (body: Record<string, unknown>) =>
      await handler(
        {
          request: new Request("http://mensajes.local/"),
          params: {},
          query: new URLSearchParams(),
          body: body,
        },
        this.#ctx(ctx),
      ) as RowThread;
    try {
      return await llamar(input);
    } catch (e) {
      // Si el DER fijado fuera más antiguo (sin `iusuario`/`fhcre`), se publica sin ellos: el chat
      // no se cae por una versión vieja.
      const msg = String((e as Error)?.message ?? e);
      const tiene = "iusuario" in input || "fhcre" in input;
      if (!tiene || !/iusuario|fhcre|unrecognized|invalid/i.test(msg)) throw e;
      const resto: Record<string, unknown> = { ...input };
      delete resto.iusuario;
      delete resto.fhcre;
      return await llamar(resto);
    }
  }

  /** `PUT mensaje/{tdespacio}/{iref}/{imensaje}/editar`: agrega una versión (lo anterior se conserva). */
  async #edit(
    tdespacio: string,
    iref: string,
    imensaje: string,
    input: Record<string, unknown>,
    ctx: Partial<ServerCtx>,
  ): Promise<RowThread> {
    const handler = this.mensajes!.config.paths?.["editar"]?.handler;
    if (!handler) throw new Error("el plugin de mensajes no expone la acción editar");
    return await handler(
      {
        request: new Request("http://mensajes.local/"),
        params: { tdespacio, iref, imensaje },
        pks: [tdespacio, iref, imensaje],
        query: new URLSearchParams(),
        body: input,
      },
      this.#ctx(ctx),
    ) as RowThread;
  }

  /** `GET mensajes/hilo?tdespacio=&iref=`: el hilo en árbol. */
  async #hilo(tdespacio: string, iref: string, ctx: Partial<ServerCtx>): Promise<RowThread[]> {
    const handler = this.mensajes!.config.paths?.["hilo"]?.handler;
    if (!handler) throw new Error("el plugin de mensajes no expone la acción hilo");
    return await handler(
      {
        request: new Request("http://mensajes.local/"),
        params: {},
        query: new URLSearchParams({ tdespacio, iref }),
        body: undefined,
      },
      this.#ctx(ctx),
    ) as RowThread[];
  }

  /** `POST adjuntos/registrar`: la ficha de un adjunto (los bytes los mueve el consumidor). */
  async #registrarAdjunto(adjunto: AdjuntoNew, ctx: Partial<ServerCtx>): Promise<{ iadjunto?: string }> {
    const handler = this.adjuntos!.config.paths?.["registrarAdjunto"]?.handler;
    if (!handler) throw new Error("el plugin de mensajes no expone la acción registrarAdjunto");
    return await handler(
      {
        request: new Request("http://mensajes.local/"),
        params: {},
        query: new URLSearchParams(),
        body: {
          nombre: adjunto.nombre,
          mime: adjunto.mime ?? null,
          bytes: adjunto.bytes ?? null,
          clave: adjunto.clave ?? null,
          url: adjunto.url ?? null,
          jmeta: adjunto.jmeta ?? null,
        },
      },
      this.#ctx(ctx),
    ) as { iadjunto?: string };
  }

  /**
   * Todas las filas de una consulta (pagina: el plugin y la companion topan a 1000 por página).
   */
  async #all(ctrl: ServerController<any>, q: Query, ctx: Partial<ServerCtx>, maxPaginas = 50) {
    const out: unknown[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      const rows = await ctrl.query({ ...q, page, pageSize: 1000 }, ctx);
      out.push(...rows);
      if (rows.length < 1000) break;
    }
    return out;
  }

  /** Las filas de un hilo en el plugin, ordenadas por su índice. */
  async #rowsThread(key: string, ctx?: Partial<ServerCtx>): Promise<RowThread[]> {
    const rows = await this.#all(
      this.mensajes!,
      { where: { tdespacio: SPACE_TELEGRAM, iref: key } },
      ctx ?? this.#ctx(),
    ) as unknown as RowThread[];
    return [...rows].sort((a, b) => compararIndices(String(a.imensaje), String(b.imensaje)));
  }

  /** La fila companion de un mensaje del hilo (por clave + índice). */
  async #rowPorMessage(ctx: Partial<ServerCtx>, key: string, imensaje: string) {
    const rows = await this.tg!.query({ where: { clave: key, imensaje: String(imensaje) }, pageSize: 1 }, ctx);
    return rows[0] ?? null;
  }

  /** La fila companion de una identidad (hash): para no duplicar. */
  async #rowPorHash(ctx: Partial<ServerCtx>, hashValue: string) {
    const rows = await this.tg!.query({ where: { hash: hashValue }, pageSize: 1 }, ctx);
    if (rows[0]) return rows[0];
    // La identidad puede ser la de una versión posterior (la traza que se editó).
    const others = await this.tg!.query({ where: { hash_ultimo: hashValue }, pageSize: 1 }, ctx);
    return others[0] ?? null;
  }

  /** La fila companion de un msg_id de Telegram (el mapa msg_id → hilo). */
  async #rowPorMsgId(ctx: Partial<ServerCtx>, chatId: string | number, msgId: number | null) {
    if (msgId === null || msgId === undefined) return null;
    const rows = await this.tg!.query({
      where: { chat_id: String(chatId), msg_id_telegram: Number(msgId) },
      pageSize: 1,
    }, ctx);
    return rows[0] ?? null;
  }

  /**
   * La identidad de un mensaje (para no duplicarlo, llegue como llegue): el msg_id de Telegram si lo
   * hay; si no, su contenido con su fecha. El mismo mensaje tiene la misma identidad tanto si llega
   * del bot como si viene del JSONL o de la tabla legacy.
   */
  #identidad(
    d: {
      clave: string;
      chatId: string | number;
      msgId: number | null;
      ts: Date;
      direccion: string;
      texto: string;
    },
    n = 1,
  ) {
    const base = d.msgId !== null && d.msgId !== undefined
      ? `m:${d.chatId}:${d.msgId}`
      : `c:${d.clave}|${d.ts.toISOString()}|${d.direccion}|${hash(d.texto).slice(0, 16)}`;
    return n > 1 ? `${base}|${n}` : base;
  }

  /** La última salida del bot que todavía espera su respuesta final (la traza que se edita). */
  async #trazaPending(ctx: Partial<ServerCtx>, key: string) {
    const rows = await this.tg!.query({
      where: { clave: key, direccion: "out", tipo: "traza" },
      orderBy: [{ field: "ts", dir: "desc" }],
      pageSize: 1,
    }, ctx);
    return rows[0] ?? null;
  }

  /**
   * Escribe un mensaje: lo publica en el plugin (o lo edita, si es la respuesta que sustituye a la
   * traza) y guarda su fila companion. Devuelve la fila companion.
   */
  async #writeMessage(
    ctx: Partial<ServerCtx>,
    d: {
      direccion: "in" | "out";
      clave: string;
      chatId: string | number;
      threadId: number;
      ts: Date;
      texto: string;
      tipo: string;
      tema?: string | null;
      usuarioId?: string | null;
      usuarioNombre?: string | null;
      msgId?: number | null;
      updateId?: number | null;
      turnoId?: number | null;
      respondido?: boolean;
      enviado?: boolean;
      meta?: Record<string, unknown> | null;
      identidad: string;
      indexcita?: string | null;
      editaI?: string | null;
      adjuntos?: AdjuntoNew[] | null;
    },
  ) {
    const previo = await this.#rowPorHash(ctx, d.identidad);

    // ¿Este mensaje sustituye a otro? (la traza del bot que se vuelve la respuesta)
    let editaI = d.editaI ?? null;
    if (
      !editaI && previo && d.direccion === "out" && d.tipo === "mensaje" &&
      String(previo.tipo ?? "") === "traza"
    ) {
      // Mismo mensaje de Telegram (el msg_id es el mismo): lo que hay es su versión anterior.
      editaI = String(previo.imensaje);
    }
    if (previo && !editaI) return { fila: previo, insertado: false };

    // Las fichas de los adjuntos (voz, imágenes) van al plugin antes de publicar.
    const fichas: string[] = [];
    for (const a of d.adjuntos ?? []) {
      const ficha = await this.#registrarAdjunto(a, ctx);
      if (ficha?.iadjunto) fichas.push(String(ficha.iadjunto));
    }

    if (!editaI && d.direccion === "out" && d.tipo === "mensaje") {
      const traza = await this.#trazaPending(ctx, d.clave);
      if (traza) editaI = String(traza.imensaje);
    }

    let imensaje = "";
    if (editaI) {
      await this.#edit(SPACE_TELEGRAM, d.clave, editaI, {
        contenido: d.texto,
        fhcre: d.ts.toISOString(),
        adjuntos: fichas,
      }, ctx);
      imensaje = editaI;
      const oldRow = await this.#rowPorMessage(ctx, d.clave, editaI);
      if (oldRow) {
        // La fila conserva su identidad original (la de la traza) y apunta a la última versión.
        const actualizada = await this.tg!.put({
          id: Number(oldRow.id),
          tipo: d.tipo,
          hash_ultimo: d.identidad,
          msg_id_telegram: d.msgId ?? oldRow.msg_id_telegram ?? null,
          enviado: d.enviado ?? true,
          meta_json: d.meta ?? oldRow.meta_json ?? {},
        }, ctx);
        return { fila: actualizada, insertado: true };
      }
    } else {
      const publicada = await this.#publish({
        tdespacio: SPACE_TELEGRAM,
        iref: d.clave,
        contenido: d.texto,
        indexcita: d.indexcita ?? null,
        iusuario: d.usuarioId ?? null,
        fhcre: d.ts.toISOString(),
        adjuntos: fichas,
      }, ctx);
      imensaje = String(publicada.imensaje);
    }

    const row = await this.tg!.post({
      tdespacio: SPACE_TELEGRAM,
      clave: d.clave,
      imensaje,
      ts: d.ts,
      direccion: d.direccion,
      chat_id: String(d.chatId),
      thread_id: Number(d.threadId ?? 0),
      tema: d.tema ?? null,
      usuario_id: d.usuarioId === null || d.usuarioId === undefined ? null : String(d.usuarioId),
      usuario_nombre: d.usuarioNombre ?? null,
      msg_id_telegram: integer(d.msgId),
      tipo: d.tipo,
      hash: d.identidad,
      hash_ultimo: d.identidad,
      update_id: integer(d.updateId),
      turno_id: integer(d.turnoId),
      respondido: d.respondido ?? false,
      enviado: d.enviado ?? true,
      reacciones: null,
      meta_json: d.meta ?? {},
    }, ctx);
    return { fila: row, insertado: true };
  }

  // ------------------------------------------------------------------ la API que usa el bot

  /**
   * Publica un mensaje del chat (la que llama el bot). La dirección la dice `dir` si viene; si no, se
   * deduce: lo que trae autor es del autor (in) y lo que no, del bot (out).
   */
  async publicar(base: {
    chatId: string | number;
    threadId?: number | null;
    clave?: string | null;
    tema?: string | null;
    texto: string;
    tipo?: string | null;
    msgId?: number | null;
    ts?: string | Date | null;
    usuarioId?: string | number | null;
    usuarioNombre?: string | null;
    cursor?: number | null;
    updateId?: number | null;
    dir?: string | null;
    /** Lo que va en el campo meta del mensaje (la cita del autor, por ejemplo). */
    meta?: Record<string, unknown> | null;
    /** El msg_id del mensaje al que responde este. */
    respondeA?: number | null;
  }) {
    const dir = String(base.dir ?? (base.usuarioId === null || base.usuarioId === undefined ? "out" : "in"));
    const key = String(base.clave ?? `${base.chatId}:${base.threadId ?? 0}`);
    if (dir === "in") {
      return await this.guardarEntradaConCursor({
        cursor: Number(base.cursor ?? 0),
        updateId: base.updateId ?? null,
        chatId: base.chatId,
        threadId: base.threadId ?? 0,
        clave: key,
        tema: base.tema ?? null,
        usuarioId: base.usuarioId ?? null,
        usuarioNombre: base.usuarioNombre ?? null,
        msgId: base.msgId ?? null,
        tipo: base.tipo ?? "mensaje",
        texto: base.texto,
        ts: base.ts ?? null,
        pendiente: true,
        meta: base.meta ?? null,
        respondeA: base.respondeA ?? null,
      });
    }
    return await this.guardarMensajeSuelto({
      chatId: base.chatId,
      threadId: base.threadId ?? 0,
      clave: key,
      tema: base.tema ?? null,
      texto: base.texto,
      tipo: base.tipo ?? "mensaje",
      msgId: base.msgId ?? null,
      ts: base.ts ?? null,
      meta: base.meta ?? null,
      respondeA: base.respondeA ?? null,
    });
  }

  /**
   * Edita un mensaje ya publicado (la traza en vivo que se vuelve la respuesta): el plugin guarda las
   * dos versiones.
   *
   * La TRAZA EN VIVO (el razonamiento que se va pintando) NO se guarda: sólo queda el evento. Para
   * que el llamante lo diga de forma explícita, pasa `traza: true`; también se reconoce el prefijo
   * `[traza]` en el texto.
   */
  async editar(base: {
    chatId: string | number;
    threadId?: number | null;
    clave?: string | null;
    msgId?: number | null;
    texto: string;
    version?: string | null;
    /** El texto es la traza en vivo (el razonamiento): no se guarda. */
    traza?: boolean;
  }) {
    const key = String(base.clave ?? `${base.chatId}:${base.threadId ?? 0}`);
    const content = text(base.texto);
    const ctx = this.#ctx();

    // 1. el mensaje por su msg_id de Telegram; 2. si no, la traza que espera su respuesta
    let row = await this.#rowPorMsgId(ctx, base.chatId, integer(base.msgId));
    if (!row) row = await this.#trazaPending(ctx, key);
    if (!row) return null;

    if (base.traza === true || esTraza(content)) {
      // La traza en vivo: el razonamiento no se guarda (sólo el evento, sin contenido).
      await this.registrarEvento("traza", "edicion de la traza en vivo; el contenido no se guarda", {
        clave: key,
        imensaje: String(row.imensaje),
      });
      return null;
    }

    const edited = await this.#edit(SPACE_TELEGRAM, key, String(row.imensaje), {
      contenido: content,
      fhcre: now().toISOString(),
      adjuntos: [],
    }, ctx);
    await this.tg!.put({
      id: Number(row.id),
      tipo: "mensaje",
      msg_id_telegram: integer(base.msgId) ?? row.msg_id_telegram ?? null,
    }, ctx);
    return edited;
  }

  // ------------------------------------------------------------------ cursor + entradas

  /** Cursor y mensaje de entrada en una sola transacción de DER. */
  async guardarEntradaConCursor(input: InputChat) {
    const tipo = String(input.tipo ?? "mensaje");
    const ts = input.ts ? new Date(iso(input.ts)) : now();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: integer(input.msgId),
      ts,
      direccion: "in",
      texto: text(input.texto),
    });
    const pendiente = input.pendiente === true;

    return await this.db!.transaction(async (ctx) => {
      const previo = await this.#rowPorHash(ctx, identidad);
      if (previo) {
        // Ya se había guardado: sólo se confirma el cursor, sin duplicar.
        if (Number(input.cursor) > 0) await this.#metaSet(ctx, CURSOR_KEY, Number(input.cursor));
        return { fila: previo, insertado: false };
      }

      // Si responde a otro mensaje del mismo hilo, se cuelga de él (índice del plugin).
      let indexcita = input.indexcita ?? null;
      if (!indexcita && input.respondeA) {
        const parent = await this.#rowPorMsgId(ctx, input.chatId, Number(input.respondeA));
        if (parent && String(parent.clave) === String(input.clave)) indexcita = String(parent.imensaje);
      }

      const { fila: row } = await this.#writeMessage(ctx, {
        direccion: "in",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: text(input.texto),
        tipo,
        tema: input.tema ?? null,
        usuarioId: input.usuarioId === null || input.usuarioId === undefined ? null : String(input.usuarioId),
        usuarioNombre: input.usuarioNombre ?? null,
        msgId: integer(input.msgId),
        updateId: integer(input.updateId),
        respondido: !pendiente,
        enviado: true,
        meta: input.meta ?? null,
        identidad,
        indexcita,
        adjuntos: input.adjuntos ?? null,
      });

      await this.#upsertThread(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: row.id,
        estado: pendiente ? "pendiente" : "activo",
      });
      if (Number(input.cursor) > 0) await this.#metaSet(ctx, CURSOR_KEY, Number(input.cursor));
      return { fila: row, insertado: true };
    });
  }

  /** Cursor sin mensaje (update de servicio, voto ajeno, etc.). */
  async setCursor(cursor: number, event?: { tipo: string; detalle?: string; meta?: Record<string, unknown> }) {
    return await this.db!.transaction(async (ctx) => {
      await this.#metaSet(ctx, CURSOR_KEY, Number(cursor));
      if (event) await this.#event(ctx, event.tipo, event.detalle ?? "", event.meta ?? null);
      return cursor;
    });
  }

  async cursor(): Promise<number | null> {
    const row = await this.#metaGet(this.#ctx(), CURSOR_KEY);
    if (!row) return null;
    const n = Number(row.valor);
    return Number.isFinite(n) ? n : null;
  }

  // ------------------------------------------------------------------ salidas y turnos

  /** Mensaje suelto del bot (sistema, comando, aviso). La traza se publica: luego el bot la edita. */
  async guardarMensajeSuelto(input: OutputChat) {
    const tipo = String(input.tipo ?? "mensaje");
    const ts = input.ts ? new Date(iso(input.ts)) : now();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: integer(input.msgId),
      ts,
      direccion: "out",
      texto: text(input.texto),
    });

    return await this.db!.transaction(async (ctx) => {
      let editaI = input.editaI ?? null;
      if (!editaI && input.editaMsgId) {
        const destino = await this.#rowPorMsgId(ctx, input.chatId, Number(input.editaMsgId));
        if (destino && String(destino.clave) === String(input.clave)) editaI = String(destino.imensaje);
      }

      const { fila: row } = await this.#writeMessage(ctx, {
        direccion: "out",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: text(input.texto),
        tipo,
        tema: input.tema ?? null,
        msgId: integer(input.msgId),
        turnoId: integer(input.turnoId),
        respondido: true,
        enviado: input.enviado !== false,
        meta: input.meta ?? null,
        identidad,
        editaI,
        adjuntos: input.adjuntos ?? null,
      });

      if (tipo === "traza") {
        // La traza no es conversación: queda el evento (sin contenido) para la trazabilidad.
        await this.#event(ctx, "traza", "mensaje de traza recibido; el contenido no se guarda", {
          clave: String(input.clave),
          imensaje: String(row.imensaje),
        });
      }

      await this.#upsertThread(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: row.id,
        estado: "activo",
      });
      return row;
    });
  }

  /**
   * Guarda la respuesta final antes de enviarla a Telegram. Así una muerte justo después no pierde
   * la respuesta: queda enviada=false y se reenvía al arrancar.
   */
  async prepararSalida(
    input: OutputChat & {
      marcarEntrada?: boolean;
      estadoTurno?: StateTurn;
      error?: string | null;
      charsRespuesta?: number | null;
    },
  ) {
    const tipo = String(input.tipo ?? "mensaje");
    if (tipo === "traza") throw new Error("Una traza no puede guardarse como respuesta");
    const ts = input.ts ? new Date(iso(input.ts)) : now();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: integer(input.msgId),
      ts,
      direccion: "out",
      texto: text(input.texto),
    });

    return await this.db!.transaction(async (ctx) => {
      const { fila: row, insertado } = await this.#writeMessage(ctx, {
        direccion: "out",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: text(input.texto),
        tipo,
        tema: input.tema ?? null,
        msgId: integer(input.msgId),
        turnoId: integer(input.turnoId),
        respondido: true,
        enviado: false,
        meta: input.meta ?? null,
        identidad,
        editaI: input.editaI ?? null,
        adjuntos: input.adjuntos ?? null,
      });
      if (!insertado) {
        // ya estaba (la traza que el bot edita): queda pendiente de entregar
        await this.#updateMessage(ctx, Number(row.id), { enviado: false });
      }

      if (input.marcarEntrada !== false) {
        for (const id of input.entradaIds ?? []) {
          await this.#updateMessage(ctx, Number(id), {
            respondido: true,
            turno_id: integer(input.turnoId),
          });
        }
      }

      if (input.turnoId) {
        await this.#finishTurnTx(ctx, Number(input.turnoId), input.estadoTurno ?? "hecho", {
          error: input.error ?? null,
          charsRespuesta: input.charsRespuesta ?? text(input.texto).length,
        });
      }
      await this.#upsertThread(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: row.id,
        estado: (input.estadoTurno ?? "hecho") === "hecho" ? "activo" : "pendiente",
      });
      return row;
    });
  }

  async #updateMessage(ctx: Partial<ServerCtx>, id: number, cambios: Record<string, unknown>) {
    const previo = await this.tg!.get({ id }, ctx);
    if (!previo) return null;
    return await this.tg!.put({ id, ...cambios }, ctx);
  }

  async #finishTurnTx(
    ctx: Partial<ServerCtx>,
    id: number,
    state: StateTurn,
    d: { error?: string | null; charsRespuesta?: number | null; ms?: number | null } = {},
  ) {
    const previo = await this.turnos!.get({ id }, ctx);
    if (!previo) return null;
    const end = now();
    const start = previo.ts_inicio instanceof Date ? previo.ts_inicio : new Date(iso(previo.ts_inicio));
    const ms = d.ms ?? Math.max(0, end.getTime() - start.getTime());
    return await this.turnos!.put({
      id,
      ts_fin: end,
      estado: state,
      ms,
      chars_respuesta: d.charsRespuesta ?? previo.chars_respuesta ?? 0,
      error: d.error ?? null,
    }, ctx);
  }

  /** Abre un turno del modelo en el hilo (si no hay uno en curso). */
  async iniciarTurno(d: {
    clave: string;
    usuarioId?: string | number | null;
    mensajeIds?: number[];
    charsPrompt?: number | null;
    modelo?: string | null;
  }) {
    return await this.db!.transaction(async (ctx) => {
      const activos = await this.turnos!.query({
        where: { clave: String(d.clave), estado: "en_curso" },
        orderBy: [{ field: "ts_inicio", dir: "desc" }],
        pageSize: 1,
      }, ctx);
      if (activos[0]) return { id: Number(activos[0].id), yaExistia: true };

      const ids = (d.mensajeIds ?? []).map(Number).filter(Number.isFinite);
      const row = await this.turnos!.post({
        ts_inicio: now(),
        ts_fin: null,
        clave: String(d.clave),
        usuario_id: d.usuarioId === null || d.usuarioId === undefined ? null : String(d.usuarioId),
        estado: "en_curso",
        ms: 0,
        chars_prompt: Number(d.charsPrompt ?? 0),
        chars_respuesta: 0,
        modelo: d.modelo ?? "dsh-headless",
        error: null,
        mensaje_id: ids[0] ?? null,
      }, ctx);
      for (const id of ids) await this.#updateMessage(ctx, id, { turno_id: row.id });
      const hilo = await this.hilos!.get({ clave: String(d.clave) }, ctx);
      if (hilo) {
        await this.hilos!.put({ clave: String(d.clave), estado: "en_curso" }, ctx);
      }
      return { id: Number(row.id), yaExistia: false };
    });
  }

  /** Cierra un turno del modelo. */
  async terminarTurno(
    id: number,
    state: StateTurn,
    d: { error?: string | null; charsRespuesta?: number | null; ms?: number | null } = {},
  ) {
    return await this.db!.transaction(async (ctx) => {
      const row = await this.#finishTurnTx(ctx, Number(id), state, d);
      const previo = await this.turnos!.get({ id: Number(id) }, ctx);
      if (previo) {
        await this.#upsertThread(ctx, {
          clave: String(previo.clave),
          chatId: threadChatId(previo.clave),
          threadId: threadThreadId(previo.clave),
          estado: state === "hecho" ? "activo" : "pendiente",
        });
      }
      return row;
    });
  }

  /** Marca como respondidos los mensajes de entrada que ya tienen respuesta. */
  async marcarRespondidos(ids: number[]) {
    if (!ids?.length) return;
    await this.db!.transaction(async (ctx) => {
      for (const id of ids) await this.#updateMessage(ctx, Number(id), { respondido: true });
    });
  }

  /** Marca un mensaje como enviado (con su msg_id de Telegram, si ya se sabe). */
  async marcarEnviado(id: number, msgId?: number | null) {
    await this.db!.transaction(async (ctx) => {
      await this.#updateMessage(ctx, Number(id), {
        enviado: true,
        ...(msgId ? { msg_id_telegram: Number(msgId) } : {}),
      });
    });
  }

  /** Anota un evento (la trazabilidad). */
  async registrarEvento(tipo: string, detail: string, meta: Record<string, unknown> | null = null) {
    return await this.db!.transaction(async (ctx) => await this.#event(ctx, tipo, detail, meta));
  }

  /** Reacción con ojos u otra reacción: es un EVENTO, nunca conversación. */
  async registrarReaccion(d: {
    clave: string;
    chatId?: string | number | null;
    threadId?: number | null;
    usuarioId?: string | number | null;
    emojis?: string[];
    updateId?: number | null;
    msgId?: number | null;
  }) {
    const emojis = Array.isArray(d.emojis) ? d.emojis.map(String) : [];
    // Si se sabe a qué mensaje es, la reacción también queda en su fila companion.
    if (d.msgId) {
      await this.db!.transaction(async (ctx) => {
        const row = await this.#rowPorMsgId(ctx, d.chatId ?? "", Number(d.msgId));
        if (!row) return;
        const previas = Array.isArray(row.reacciones) ? row.reacciones : [];
        await this.tg!.put({
          id: Number(row.id),
          reacciones: [...previas, {
            usuario: d.usuarioId ?? null,
            emojis,
            ts: now().toISOString(),
            update_id: d.updateId ?? null,
          }],
        }, ctx);
      });
    }
    return await this.registrarEvento("reaccion", emojis.join(" "), {
      clave: d.clave,
      chat_id: d.chatId ?? null,
      thread_id: d.threadId ?? null,
      usuario_id: d.usuarioId ?? null,
      update_id: d.updateId ?? null,
    });
  }

  // ------------------------------------------------------------------ perfiles por hilo

  /** Perfil asignado al hilo. Una sola lectura por clave; null = chat/default. */
  async perfilDeHilo(key: string): Promise<string | null> {
    const row = await this.hilos!.get({ clave: String(key) });
    return row?.perfil ? String(row.perfil) : null;
  }

  /** Asigna un perfil a un hilo y deja trazabilidad de quién y cuándo. */
  async asignarPerfil(key: string, profile: string, author: string | number | null = null) {
    const name = String(profile ?? "").trim();
    if (!name) throw new Error("el perfil no puede estar vacío");
    const moment = now();
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(key) }, ctx);
      const data = {
        clave: String(key),
        perfil: name,
        perfil_quien: author === null || author === undefined ? null : String(author),
        perfil_ts: moment,
      };
      if (!previo) {
        const chat = threadChatId(String(key));
        const thread = threadThreadId(String(key));
        await this.hilos!.post({
          chat_id: chat,
          thread_id: thread,
          nombre: thread > 0 ? `tema ${thread}` : "chat privado",
          creado_ts: moment,
          ultimo_ts: moment,
          ultimo_msg_id: null,
          estado: "activo",
          reglas_json: null,
          ...data,
        }, ctx);
      } else {
        await this.hilos!.put(data, ctx);
      }
      await this.#event(ctx, "perfil_asignado", `${key} -> ${name}`, {
        clave: String(key),
        perfil: name,
        quien: data.perfil_quien,
        cuando: moment.toISOString(),
      });
      return {
        clave: String(key),
        perfil: name,
        quien: data.perfil_quien,
        cuando: moment.toISOString(),
      };
    });
  }

  /** Quita el perfil de un hilo. */
  async quitarPerfil(key: string) {
    const moment = now();
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(key) }, ctx);
      if (!previo) return null;
      const saved = await this.hilos!.put({
        clave: String(key),
        perfil: null,
        perfil_quien: null,
        perfil_ts: moment,
      }, ctx);
      await this.#event(ctx, "perfil_quitado", String(key), {
        clave: String(key),
        cuando: moment.toISOString(),
      });
      return saved;
    });
  }

  /** Declara los permisos de un perfil (por ejemplo: puede_escribir, puede_ejecutar). */
  async definirPermisosPerfil(name: string, permissions: unknown, author: string | number | null = null) {
    const profile = String(name ?? "").trim();
    if (!profile) throw new Error("el perfil no puede estar vacío");
    const key = `perfil_permisos:${profile}`;
    const value = {
      nombre: profile,
      permisos: permissions && typeof permissions === "object" ? permissions : { valor: permissions ?? true },
      quien: author === null || author === undefined ? null : String(author),
      cuando: now().toISOString(),
    };
    await this.db!.transaction(async (ctx) => {
      await this.#metaSet(ctx, key, JSON.stringify(value));
      await this.#event(ctx, "permisos_perfil", `${profile}: ${JSON.stringify(value.permisos)}`, value);
    });
    return value;
  }

  /** Permisos declarados por un perfil; null si no declara ninguno. Una lectura de meta. */
  async permisosPerfil(name: string): Promise<Record<string, unknown> | null> {
    const row = await this.#metaGet(this.#ctx(), `perfil_permisos:${String(name)}`);
    if (!row) return null;
    try {
      const value = JSON.parse(String(row.valor));
      return value?.permisos && typeof value.permisos === "object" ? value.permisos : value;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ reglas por hilo

  /** Reglas guardadas de un hilo; null si no tiene reglas. */
  async reglasHilo(key: string): Promise<Record<string, unknown> | null> {
    const row = await this.hilos!.get({ clave: String(key) });
    const data = plano(row ?? {});
    const rules = data.reglas_json;
    return rules && typeof rules === "object" ? rules : null;
  }

  /**
   * Fija las reglas de un hilo. Las reglas libres quedan como texto; para una comprobación
   * automática, el llamante puede incluir patrones/allowedTemas.
   */
  async fijarReglas(key: string, rules: unknown, author: string | number | null = null) {
    const textRules = typeof rules === "string"
      ? rules
      : String((rules as any)?.texto ?? (rules as any)?.reglas ?? "");
    const original = rules && typeof rules === "object" ? rules as Record<string, unknown> : {};
    const saved = {
      ...original,
      quien: String(author ?? "sistema"),
      cuando: now().toISOString(),
      texto: textRules,
    };
    await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(key) }, ctx);
      if (!previo) {
        const chat = threadChatId(String(key));
        const thread = threadThreadId(String(key));
        await this.hilos!.post({
          clave: String(key),
          chat_id: chat,
          thread_id: thread,
          nombre: thread > 0 ? `tema ${thread}` : "chat privado",
          creado_ts: now(),
          ultimo_ts: now(),
          ultimo_msg_id: null,
          estado: "activo",
          reglas_json: saved,
        }, ctx);
      } else {
        await this.hilos!.put({ clave: String(key), reglas_json: saved }, ctx);
      }
    });
    return saved;
  }

  /** Alias compatible con el módulo de reglas por tema. */
  async guardarReglasHilo(key: string, rules: unknown) {
    const author = (rules as any)?.autor ?? null;
    return await this.fijarReglas(key, rules, author);
  }

  /** Todas las reglas guardadas, indexadas por clave de hilo. */
  async listarReglasHilos(): Promise<Record<string, unknown>> {
    const rows = await this.hilos!.query({ pageSize: 1000 });
    const out: Record<string, unknown> = {};
    for (const f of rows) {
      const data = plano(f);
      if (data.reglas_json) out[String(data.clave)] = data.reglas_json;
    }
    return out;
  }

  /** Borra las reglas de un hilo. */
  async borrarReglas(key: string) {
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(key) }, ctx);
      if (!previo) return null;
      return await this.hilos!.put({ clave: String(key), reglas_json: null }, ctx);
    });
  }

  /**
   * Comprobación conservadora y SIN LLM:
   *  · prohibido/patrones: frase o regex explícita -> se nega;
   *  · allowedTemas + contexto.tema -> se nega si el tema no está permitido;
   *  · en cualquier otro caso se permite (una regla de texto libre necesita que otro componente la
   *    interprete; aquí no se inventa una contradicción).
   */
  async guarded(
    key: string,
    peticion: string,
    context: { tema?: string | null; autor?: string | number | null } | null = null,
  ): Promise<{ allowed: boolean; regla?: string; motivo?: string }> {
    const rules = await this.reglasHilo(key);
    if (!rules) return { allowed: true };
    const textPeticion = String(peticion ?? "").toLocaleLowerCase("es");
    const original = (rules.reglas && typeof rules.reglas === "object")
      ? rules.reglas as Record<string, any>
      : rules as Record<string, any>;
    const prohibidos: string[] = [
      ...(Array.isArray(original.prohibido) ? original.prohibido : []),
      ...(Array.isArray(original.prohibidas) ? original.prohibidas : []),
      ...(Array.isArray(original.palabrasProhibidas) ? original.palabrasProhibidas : []),
    ].map(String);
    for (const phrase of prohibidos) {
      if (phrase && textPeticion.includes(phrase.toLocaleLowerCase("es"))) {
        return { allowed: false, regla: phrase, motivo: `la petición contiene «${phrase}»` };
      }
    }
    const patterns = Array.isArray(original.patterns) ? original.patterns : [];
    for (const p of patterns) {
      const textPatron = typeof p === "string" ? p : String(p?.regex ?? p?.texto ?? "");
      if (!textPatron) continue;
      try {
        if (new RegExp(textPatron, "iu").test(String(peticion ?? ""))) {
          const rule = typeof p === "string" ? p : String(p?.motivo ?? p?.regla ?? textPatron);
          return { allowed: false, regla: rule, motivo: `coincide el patrón «${textPatron}»` };
        }
      } catch {
        if (textPeticion.includes(textPatron.toLocaleLowerCase("es"))) {
          return { allowed: false, regla: textPatron, motivo: `la petición contiene «${textPatron}»` };
        }
      }
    }
    const allowed = Array.isArray(original.allowedTemas) ? original.allowedTemas.map(String) : [];
    const topic = context?.tema ? String(context.tema) : null;
    if (allowed.length && topic && !allowed.includes(topic)) {
      return {
        allowed: false,
        regla: allowed.join(", "),
        motivo: `«${topic}» no está entre los temas permitidos (${allowed.join(", ")})`,
      };
    }
    return { allowed: true };
  }

  // ------------------------------------------------------------------ consultas

  /** Los últimos hilos que hablaron. */
  async ultimosPorHilo(n = 100) {
    const rows = await this.hilos!.query({
      orderBy: [{ field: "ultimo_ts", dir: "desc" }],
      pageSize: Math.max(1, Math.min(1000, Number(n))),
    });
    return rows.map((f: any) => ({ ...plano(f), ultimo_ts: iso(f.ultimo_ts) }));
  }

  /** Los turnos que siguen en curso. */
  async turnosEnCurso() {
    return await this.turnosPorEstado("en_curso");
  }

  /** Los turnos en un estado dado. */
  async turnosPorEstado(state: StateTurn, limite = 1000) {
    const rows = await this.turnos!.query({
      where: { estado: state },
      orderBy: [{ field: "ts_inicio", dir: "asc" }],
      pageSize: Math.max(1, Math.min(1000, Number(limite))),
    });
    return rows.map((f: any) => ({
      ...plano(f),
      ts_inicio: iso(f.ts_inicio),
      ts_fin: f.ts_fin ? iso(f.ts_fin) : null,
    }));
  }

  /** Los turnos que se quedaron a medias (el proceso se murió). */
  async turnosInterrumpidos(limite = 1000) {
    return await this.turnosPorEstado("interrumpido", limite);
  }

  /** Quién habló y cuántos mensajes, en un hilo o en todos. */
  async quienHablo(key: string | null = null, limite = 1000) {
    const where: Record<string, unknown> = { direccion: "in" };
    if (key) where.clave = String(key);
    const rows = await this.tg!.query({
      where,
      orderBy: [{ field: "ts", dir: "asc" }],
      pageSize: Math.max(1, Math.min(1000, Number(limite))),
    });
    const account = new Map<string, {
      usuario_id: string;
      usuario_nombre: string;
      mensajes: number;
      ultimo_ts: string;
    }>();
    for (const f of rows) {
      const id = String(f.usuario_id ?? "?");
      const current = account.get(id) ?? {
        usuario_id: id,
        usuario_nombre: String(f.usuario_nombre ?? ""),
        mensajes: 0,
        ultimo_ts: iso(f.ts),
      };
      current.mensajes++;
      current.ultimo_ts = iso(f.ts);
      if (!current.usuario_nombre && f.usuario_nombre) current.usuario_nombre = String(f.usuario_nombre);
      account.set(id, current);
    }
    return [...account.values()].sort((a, b) => b.mensajes - a.mensajes);
  }

  /** El texto vigente de los mensajes que pide la tabla companion (lo vive el plugin). */
  async #texts(ctx: Partial<ServerCtx>, rows: unknown[]) {
    const keys = [...new Set(rows.map((f: any) => String(f.clave)))];
    const porKey = new Map<string, Map<string, { texto: string; versiones: number }>>();
    for (const key of keys) {
      const delThread = await this.#rowsThread(key, ctx);
      const mapa = new Map<string, { texto: string; versiones: number }>();
      for (const f of delThread) {
        const versions = (f.jcontenido ?? []) as Version[];
        if (!versions.length) continue;
        const vigente = versions[versions.length - 1];
        mapa.set(String(f.imensaje), {
          texto: String(vigente.contenido ?? ""),
          versiones: versions.length,
        });
      }
      porKey.set(key, mapa);
    }
    return (row: any) => {
      const mapa = porKey.get(String(row.clave));
      const v = mapa?.get(String(row.imensaje));
      return { texto: v?.texto ?? "", versiones: v?.versiones ?? 0 };
    };
  }

  /** Las filas de la tabla companion con su texto (el del plugin). */
  async #history(key: string | null, onlyDialogo: boolean): Promise<RowNormalizada[]> {
    const ctx = this.#ctx();
    const where: Record<string, unknown> = {};
    if (key) where.clave = String(key);
    const comp = await this.#all(this.tg!, {
      where,
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textOf = await this.#texts(ctx, comp);
    const output: RowNormalizada[] = [];
    for (const f of comp) {
      const row = f as any;
      const { texto: content, versiones: versions } = textOf(row);
      if (
        onlyDialogo &&
        !esDialogo({
          dir: String(row.direccion),
          tipo: String(row.tipo ?? ""),
          texto: content,
        })
      ) continue;
      output.push(normaliza(row, content, versions));
    }
    return output;
  }

  /** Los mensajes del autor que aún no tienen respuesta. */
  async sinRespuesta(limite = 1000) {
    const ctx = this.#ctx();
    const rows = await this.#all(this.tg!, {
      where: { direccion: "in", respondido: false },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textOf = await this.#texts(ctx, rows);
    return rows.slice(0, limite).map((f: any) => {
      const v = textOf(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Los mensajes que son de Telegram y siguen sin respuesta (los que hay que atender). */
  async pendientesPorHilo(limite = 1000) {
    const ctx = this.#ctx();
    const rows = await this.#all(this.tg!, {
      where: {
        direccion: "in",
        respondido: false,
        update_id: { isNull: false },
        tipo: { in: ["mensaje", "voto"] },
      },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textOf = await this.#texts(ctx, rows);
    return rows.slice(0, limite).map((f: any) => {
      const v = textOf(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Las respuestas del bot que aún no se han enviado a Telegram. */
  async salidasPendientes(limite = 1000) {
    const ctx = this.#ctx();
    const rows = await this.#all(this.tg!, {
      where: { direccion: "out", enviado: false },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textOf = await this.#texts(ctx, rows);
    return rows.slice(0, limite).map((f: any) => {
      const v = textOf(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Historial de UN hilo. Si soloDialogo, fuera los rechazos y los avisos automáticos. */
  async historialHilo(n = 40, onlyDialogo = false, key: string | null = null): Promise<RowNormalizada[]> {
    const limite = Math.max(1, Math.min(1000, Number(n)));
    const rows = await this.#history(key, onlyDialogo);
    return rows.slice(-limite);
  }

  /**
   * El CONTEXTO de un hilo (lo que se le pasa al agente): las filas del plugin (por índice) con los
   * metadatos de la tabla companion. En orden cronológico.
   */
  async contextoHilo(key: string | null, n = 80, onlyDialogo = true) {
    if (!key) return [];
    const limite = Math.max(1, Math.min(1000, Number(n)));
    const rows = await this.#history(String(key), onlyDialogo);
    return rows.slice(-limite).map((f: any) => ({
      dir: f.dir,
      texto: f.texto,
      usuario: f.usuario_nombre ?? f.usuario_id ?? (f.dir === "out" ? "AGENTE" : null),
      ts: f.ts,
      imensaje: f.imensaje,
      tipo: f.tipo,
      indexcita: f.indexcita ?? null,
      versiones: f.versiones,
      msg_id: f.msg_id_telegram,
    }));
  }

  /** Los mensajes a partir de una fecha. */
  async mensajesDesde(fromIndex: string | Date, limite = 1000) {
    const d = fromIndex instanceof Date ? fromIndex : new Date(fromIndex);
    const ctx = this.#ctx();
    const rows = await this.#all(this.tg!, {
      where: { ts: { gte: d } },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textOf = await this.#texts(ctx, rows);
    return rows.slice(0, limite).map((f: any) => {
      const v = textOf(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Un resumen por hilo: cuántos mensajes, cuántas entradas y cuántas salidas. */
  async resumenPorHilo() {
    const threads = await this.hilos!.query({
      orderBy: [{ field: "ultimo_ts", dir: "desc" }],
      pageSize: 1000,
    });
    const messages = await this.#all(this.tg!, {}, this.#ctx());
    const porKey = new Map<string, any>();
    for (const h of threads) {
      porKey.set(String(h.clave), {
        ...plano(h),
        mensajes: 0,
        entradas: 0,
        salidas: 0,
        ultimo_texto: null,
      });
    }
    for (const m of messages) {
      const h = porKey.get(String((m as any).clave));
      if (!h) continue;
      h.mensajes++;
      if ((m as any).direccion === "in") h.entradas++;
      else h.salidas++;
    }
    return [...porKey.values()];
  }

  // ------------------------------------------------------------------ el plugin, en crudo (para el arnés)

  /**
   * Edita un mensaje del hilo (el plugin guarda la versión nueva; lo anterior no se pierde).
   */
  async editarMensaje(d: {
    clave: string;
    imensaje: string;
    texto: string;
    fhcre?: string | Date | null;
    adjuntos?: AdjuntoNew[] | null;
  }) {
    const ctx = this.#ctx();
    const ts = d.fhcre ? new Date(iso(d.fhcre)) : now();
    const fichas: string[] = [];
    for (const a of d.adjuntos ?? []) {
      const ficha = await this.#registrarAdjunto(a, ctx);
      if (ficha?.iadjunto) fichas.push(String(ficha.iadjunto));
    }
    return await this.#edit(SPACE_TELEGRAM, String(d.clave), String(d.imensaje), {
      contenido: text(d.texto),
      fhcre: ts.toISOString(),
      adjuntos: fichas,
    }, ctx);
  }

  /** Las filas del plugin de un hilo (con su historial de versiones). */
  async filasPlugin(key: string) {
    return await this.#rowsThread(String(key), this.#ctx());
  }

  /** El hilo del plugin en árbol (el índice del hilo y sus respuestas). */
  async hiloPlugin(key: string) {
    return await this.#hilo(SPACE_TELEGRAM, String(key), this.#ctx());
  }

  /** Las fichas de adjuntos del plugin (voz, imágenes). */
  async adjuntosPlugin() {
    return await this.adjuntos!.query({ pageSize: 1000 }, this.#ctx());
  }

  /** El mensaje del hilo con un msg_id de Telegram (el mapa msg_id → hilo). */
  async mensajePorMsgId(chatId: string | number, msgId: number) {
    const ctx = this.#ctx();
    const row = await this.#rowPorMsgId(ctx, chatId, Number(msgId));
    if (!row) return null;
    const delThread = await this.#rowsThread(String(row.clave), ctx);
    const su = delThread.find((f) => String(f.imensaje) === String(row.imensaje)) ?? null;
    return { ...plano(row), hilo: su };
  }

  // ------------------------------------------------------------------ recuperación y migración

  /**
   * Al arrancar: los turnos en curso pasan a "interrumpido" y sus mensajes vivos sin respuesta
   * vuelven a la cola. No toca mensajes históricos migrados.
   */
  async recuperar() {
    return await this.db!.transaction(async (ctx) => {
      const activos = await this.turnos!.query({
        where: { estado: "en_curso" },
        pageSize: 1000,
      }, ctx);
      for (const t of activos) {
        await this.#finishTurnTx(ctx, Number(t.id), "interrumpido", { error: "proceso reiniciado" });
        await this.#event(ctx, "recuperacion", `turno ${t.id} interrumpido tras reinicio`, {
          clave: t.clave,
          turno_id: t.id,
        });
      }
      const pending = await this.tg!.query({
        where: {
          direccion: "in",
          respondido: false,
          update_id: { isNull: false },
          tipo: { in: ["mensaje", "voto"] },
        },
        orderBy: [{ field: "ts", dir: "asc" }],
        pageSize: 1000,
      }, ctx);
      return {
        turnosInterrumpidos: activos.map((t: any) => Number(t.id)),
        pendientes: pending.map((f: any) => normaliza(f, "")),
      };
    });
  }

  /**
   * LA RETENCIÓN (8 horas): purga la conversación que ya pasó su ventana.
   *
   * Se van: los mensajes de solo texto del plugin de más de 8 h (con su texto emptied, para que no
   * sobreviva a la ventana), sus filas de Telegram (`telegram_mensajes`) y los turnos (`turnos`) de
   * más de 8 h.
   *
   * NO se van: los mensajes con adjunto (el archivo y su ficha se quedan, con su descripción), las
   * fichas de los adjuntos (`com_adjuntos`) ni los informes de auditoría.
   *
   * Devuelve el plan: lo purgado y los mensajes de Telegram que hay que borrar del chat (sólo los
   * del bot: los del autor no se borran nunca).
   */
  async purgarRetencion(hours = 8): Promise<{
    mensajes: number;
    filas: number;
    turnos: number;
    telegram: { chat_id: string; message_id: number; direccion: string }[];
  }> {
    const moment = new Date();
    const ctx = this.#ctx();
    const messages = await this.#all(
      this.mensajes!,
      { where: { tdespacio: SPACE_TELEGRAM } },
      ctx,
    ) as RowRetention[];
    const rows = await this.#all(this.tg!, {}, ctx) as RowRetention[];
    const turns = await this.#all(this.turnos!, {}, ctx) as RowRetention[];
    const plan = planPurgeChat({ mensajes: messages, companion: rows, turnos: turns }, moment, hours);
    for (const m of plan.mensajes) {
      const iref = String((m as any).iref ?? "");
      const imensaje = String((m as any).imensaje ?? "");
      if (!iref || !imensaje) continue;
      try {
        // El texto no sobrevive a la ventana: se vacía el historial de versiones.
        await this.mensajes!.put({
          tdespacio: SPACE_TELEGRAM,
          iref,
          imensaje,
          jcontenido: [],
        }, ctx);
        // Y la fila se da de baja (la baja del plugin es lógica: marca `bactivo` false).
        await this.mensajes!.delete({ tdespacio: SPACE_TELEGRAM, iref, imensaje }, ctx);
      } catch {
        // el mensaje ya no está: sigue
      }
    }
    for (const f of plan.companion) {
      try {
        await this.tg!.delete({ id: Number((f as any).id) }, ctx);
      } catch {
        // la fila ya no está: sigue
      }
    }
    for (const t of plan.turnos) {
      try {
        await this.turnos!.delete({ id: Number((t as any).id) }, ctx);
      } catch {
        // el turno ya no está: sigue
      }
    }
    return {
      mensajes: plan.mensajes.length,
      filas: plan.companion.length,
      turnos: plan.turnos.length,
      telegram: plan.telegram.map((t) => ({
        chat_id: t.chat_id,
        message_id: t.message_id,
        direccion: t.direccion,
      })),
    };
  }

  /**
   * Importa el JSONL a la BD (al plugin). Es INCREMENTAL e IDEMPOTENTE, así que se puede llamar
   * cada vez que arranca el bot (es el RESPALDO de lo que falte):
   *
   *   · la marca (meta) dice cuántas líneas del JSONL ya están dentro: sólo se importan las nuevas
   *     (el JSONL sólo crece);
   *   · cada línea tiene una IDENTIDAD (su msg_id de Telegram si lo tiene; si no, su contenido con su
   *     fecha): si ya hay una fila con esa identidad, NO se duplica.
   */
  async migrarHistorial(fichero: string, chatRespaldo: string | number | null = null) {
    const yaMigrada = await this.#metaGet(this.#ctx(), MIGRACION_KEY);
    let brandPrevia: any = null;
    let linesDone = 0;
    if (yaMigrada) {
      try {
        brandPrevia = JSON.parse(String(yaMigrada.valor));
      } catch {
        brandPrevia = null;
      }
      linesDone = Number(brandPrevia?.lineas ?? 0);
    }

    let crudo = "";
    try {
      crudo = fs.readFileSync(fichero, "utf8");
    } catch {
      // sin fichero de historial: no hay nada que importar
    }
    const lines = crudo.split(/\r?\n/).filter(Boolean);

    // Se preparan TODAS las líneas: el número de repeticiones es GLOBAL (el mismo texto con la
    // misma fecha es el mismo mensaje; el sufijo sólo se usa cuando se repite de verdad), y el índice
    // de cada línea es el que se guarda en la marca (así se sabe por dónde seguir).
    const retries = new Map<string, number>();
    let omitidos = 0;
    const preparadas: (null | {
      x: any;
      dir: string;
      tipo: string;
      contenido: string;
      chat: string;
      hilo: number;
      clave: string;
      ts: Date;
      identidad: string;
    })[] = new Array(lines.length);
    for (let i = 0; i < lines.length; i++) {
      let x: any;
      try {
        x = JSON.parse(lines[i]);
      } catch {
        omitidos++;
        continue;
      }
      const dir = String(x.dir ?? "");
      if (dir !== "in" && dir !== "out") {
        omitidos++;
        continue;
      }
      const tipo = String(x.tipo ?? "mensaje");
      const content = String(x.texto ?? "");
      const chat = String(x.chat ?? chatRespaldo ?? "desconocido");
      const hilo = Number(x.hilo ?? 0);
      const key = String(x.clave ?? `${chat}:${hilo}`);
      const ts = x.ts ? new Date(iso(x.ts)) : now();
      const quien = {
        clave: key,
        chatId: chat,
        msgId: integer(x.msg_id),
        ts,
        direccion: dir,
        texto: content,
      };
      const base = this.#identidad(quien);
      const n = (retries.get(base) ?? 0) + 1;
      retries.set(base, n);
      preparadas[i] = {
        x,
        dir,
        tipo,
        contenido: content,
        chat,
        hilo,
        clave: key,
        ts,
        identidad: this.#identidad(quien, n),
      };
    }

    // Por dónde se sigue: si el JSONL se ha truncado o cambiado, se vuelve a empezar (la identidad
    // de cada mensaje evita duplicados).
    const fromIndex = linesDone > 0 && linesDone <= lines.length ? linesDone : 0;

    let inserted = 0;
    let repetidos = 0;
    // Lotes cortos: cada lote escribe (y bloquea la base un momento). Con 50, el bot puede escribir
    // entre lote y lote sin esperar a que se libere el candado.
    const LOTE = 50;
    for (let i = fromIndex; i < lines.length; i += LOTE) {
      const end = Math.min(i + LOTE, lines.length);
      await this.db!.transaction(async (ctx) => {
        for (let j = i; j < end; j++) {
          const p = preparadas[j];
          if (!p) continue;
          const previo = await this.#rowPorHash(ctx, p.identidad);
          if (previo) {
            repetidos++;
            continue;
          }

          const x = p.x;
          const { fila: row } = await this.#writeMessage(ctx, {
            direccion: p.dir === "in" ? "in" : "out",
            clave: p.clave,
            chatId: p.chat,
            threadId: p.hilo,
            ts: p.ts,
            texto: p.contenido,
            tipo: p.tipo,
            tema: x.tema ?? null,
            usuarioId: x.usuario_id === null || x.usuario_id === undefined ? null : String(x.usuario_id),
            usuarioNombre: x.usuario ?? null,
            msgId: integer(x.msg_id),
            updateId: integer(x.update_id),
            respondido: p.dir === "out" ? true : false,
            enviado: true,
            meta: { origen: "migracion_jsonl", extra: extraMeta(x) },
            identidad: p.identidad,
            adjuntos: null,
          });
          inserted++;

          await this.#upsertThread(ctx, {
            clave: p.clave,
            chatId: p.chat,
            threadId: p.hilo,
            nombre: x.tema ?? null,
            ts: p.ts,
            msgId: row.id,
            estado: "activo",
          });
        }
        // La marca va con el lote: si el proceso se muere a mitad, no se repite lo hecho.
        const brand = {
          version: 3,
          destino: "plugin",
          lineas: end,
          insertados: inserted,
          omitidos,
          repetidos,
          ts: now().toISOString(),
        };
        await this.#metaSet(ctx, MIGRACION_KEY, JSON.stringify(brand));
      });
    }

    // El resumen: lo que faltaba y lo que ya estaba (lo que se salta por identidad).
    const summary = {
      yaMigrada: !!yaMigrada,
      lineas: lines.length,
      desde: fromIndex,
      insertados: inserted,
      repetidos,
      omitidos,
      ts: now().toISOString(),
    };
    if (inserted > 0) {
      await this.registrarEvento(
        "migracion",
        `historial JSONL importado al plugin: ${inserted} mensajes nuevos`,
        summary,
      );
    }
    return summary;
  }

  /**
   * El RESPALDO a demanda: mete en la BD lo que del historial.jsonl no estuviera (idempotente: se
   * puede llamar tantas veces como haga falta, no duplica nada).
   */
  async respaldarHistorial(fichero: string, chatRespaldo: string | number | null = null) {
    return await this.migrarHistorial(fichero, chatRespaldo);
  }

  /**
   * La tabla que usaba el bot antes del plugin pasa al plugin (una sola vez). No se pierde nada: lo
   * que ya está (por identidad) sólo se completa con sus metadatos.
   */
  async migrarTablaVieja() {
    const yaMigrada = await this.#metaGet(this.#ctx(), OLD_MIGRATION_KEY);
    if (yaMigrada) {
      try {
        return { yaMigrada: true, ...JSON.parse(String(yaMigrada.valor)) };
      } catch {
        return { yaMigrada: true };
      }
    }

    let rows: any[] = [];
    try {
      rows = await this.vieja!.query({
        orderBy: [{ field: "ts", dir: "asc" }],
        pageSize: 1000,
      }, this.#ctx());
    } catch {
      await this.#metaSet(
        this.#ctx(),
        OLD_MIGRATION_KEY,
        JSON.stringify({ version: 1, sinTabla: true }),
      );
      return { sinTabla: true, insertados: 0, actualizados: 0 };
    }

    const retries = new Map<string, number>();
    let inserted = 0;
    let actualizados = 0;

    const summary = await this.db!.transaction(async (ctx) => {
      for (const f of rows) {
        const key = String(f.clave);
        const content = String(f.texto ?? "");
        const ts = f.ts instanceof Date ? f.ts : new Date(iso(f.ts));
        const quien = {
          clave: key,
          chatId: String(f.chat_id),
          msgId: integer(f.msg_id_telegram),
          ts,
          direccion: String(f.direccion),
          texto: content,
        };
        const base = this.#identidad(quien);
        const n = (retries.get(base) ?? 0) + 1;
        retries.set(base, n);
        const identidad = this.#identidad(quien, n);

        const previo = await this.#rowPorHash(ctx, identidad);
        if (previo) {
          // Ya está en el plugin: se completan los metadatos que sólo la tabla legacy tenía.
          await this.tg!.put({
            id: Number(previo.id),
            tema: f.tema ?? previo.tema ?? null,
            usuario_id: f.usuario_id ?? previo.usuario_id ?? null,
            usuario_nombre: f.usuario_nombre ?? previo.usuario_nombre ?? null,
            msg_id_telegram: integer(f.msg_id_telegram) ?? previo.msg_id_telegram ?? null,
            update_id: integer(f.update_id) ?? previo.update_id ?? null,
            turno_id: integer(f.turno_id) ?? previo.turno_id ?? null,
            respondido: !!f.respondido,
            enviado: !!f.enviado,
          }, ctx);
          actualizados++;
          continue;
        }

        await this.#writeMessage(ctx, {
          direccion: f.direccion === "in" ? "in" : "out",
          clave: key,
          chatId: String(f.chat_id),
          threadId: Number(f.thread_id ?? 0),
          ts,
          texto: content,
          tipo: String(f.tipo ?? "mensaje"),
          tema: f.tema ?? null,
          usuarioId: f.usuario_id === null || f.usuario_id === undefined ? null : String(f.usuario_id),
          usuarioNombre: f.usuario_nombre ?? null,
          msgId: integer(f.msg_id_telegram),
          updateId: integer(f.update_id),
          turnoId: integer(f.turno_id),
          respondido: !!f.respondido,
          enviado: !!f.enviado,
          meta: { origen: "migracion_tabla_propia", extra: f.meta_json ?? {} },
          identidad,
          adjuntos: null,
        });
        inserted++;
      }
      const brand = {
        version: 1,
        destino: "plugin",
        filas: rows.length,
        insertados: inserted,
        actualizados,
        ts: now().toISOString(),
      };
      await this.#metaSet(ctx, OLD_MIGRATION_KEY, JSON.stringify(brand));
      await this.#event(ctx, "migracion", `tabla propia pasada al plugin: ${inserted} mensajes`, brand);
      return brand;
    });
    return summary;
  }
}

/** La traza en vivo del bot (el razonamiento): se registra como evento, su texto no se guarda. */
function esTraza(t: unknown): boolean {
  return typeof t === "string" && t.trimStart().startsWith("[traza]");
}

/** Diálogo de verdad: lo que dice el autor y lo que le contesta el agente (igual que el bot). */
function esDialogo(x: { dir: string; tipo: string; texto: string }): boolean {
  if (x.tipo === "rechazado") return false;
  if (x.dir === "in") return true;
  if (x.dir !== "out") return false;
  if (x.tipo && x.tipo !== "mensaje") return false;
  return true;
}

/** Lo que queda de una línea del historial que no es lo conocido (para la traza). */
function extraMeta(x: any): Record<string, unknown> {
  const outside = new Set([
    "ts",
    "dir",
    "texto",
    "tipo",
    "chat",
    "hilo",
    "clave",
    "tema",
    "usuario_id",
    "usuario",
    "msg_id",
  ]);
  return Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => !outside.has(k)));
}

/** El chat de una clave de hilo (`chat_id:thread_id`). */
export function threadChatId(key: string): string {
  const s = String(key);
  const i = s.lastIndexOf(":");
  return i >= 0 ? s.slice(0, i) : s;
}

/** El tema de una clave de hilo (`chat_id:thread_id`). En el chat privado es 0. */
export function threadThreadId(key: string): number {
  const s = String(key);
  const i = s.lastIndexOf(":");
  const n = i >= 0 ? Number(s.slice(i + 1)) : 0;
  return Number.isFinite(n) ? n : 0;
}

/** Una fila del DER, en plano (sin la clase). */
function plano(f: any): Record<string, any> {
  if (f && typeof f.toJSON === "function") return f.toJSON();
  return { ...f };
}

/** Una fila de la tabla companion con su texto (el del plugin) y todo lo de Telegram. */
export type RowNormalizada = {
  ts: string;
  dir: string;
  direccion: string;
  clave: string;
  imensaje: string;
  texto: string;
  usuario: string | null;
  usuario_nombre: string | null;
  usuario_id: string | null;
  tipo: string;
  versiones: number;
  indexcita: string | null;
  msg_id_telegram: number | null;
  respondido: boolean;
  enviado: boolean;
  [field: string]: unknown;
};

/** Una fila de la tabla companion con su texto (el del plugin) y todo lo de Telegram. */
function normaliza(f: any, content: string, versions = 0): RowNormalizada {
  return {
    ...plano(f),
    ts: iso(f.ts),
    dir: String(f.direccion ?? "in"),
    direccion: String(f.direccion ?? "in"),
    clave: String(f.clave ?? ""),
    imensaje: String(f.imensaje ?? ""),
    texto: String(content ?? ""),
    usuario: f.usuario_nombre ?? null,
    usuario_nombre: f.usuario_nombre ?? null,
    usuario_id: f.usuario_id ?? null,
    tipo: String(f.tipo ?? ""),
    versiones: Number(versions ?? 0),
    indexcita: f.indexcita ?? null,
    msg_id_telegram: f.msg_id_telegram ?? null,
    respondido: !!f.respondido,
    enviado: !!f.enviado,
  };
}
