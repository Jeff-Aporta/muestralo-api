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
import { mensajesServer } from "@Jeff-Aporta/DER/src/03-plugins/03-communication/com-messages/server.ts";
import { compararIndices } from "@Jeff-Aporta/DER/src/03-plugins/00-common/social.ts";
import {
  EventoEntity,
  HiloEntity,
  MensajeTelegramEntity,
  MensajeViejoEntity,
  MetaEntity,
  TurnoEntity,
} from "./chat-db-esquema.ts";
import { type FilaRetencion, planPurgaChat } from "./retencion.ts";

const CURSOR_CLAVE = "cursor_getupdates";
const MIGRACION_CLAVE = "migracion_historial_jsonl_v1";
const MIGRACION_VIEJA_CLAVE = "migracion_tabla_propia_v1";

/** El espacio del plugin donde vive la conversación de Telegram. */
export const ESPACIO_TELEGRAM = "telegram";

const ahora = () => new Date();
const iso = (v: unknown): string => v instanceof Date ? v.toISOString() : new Date(String(v ?? ahora())).toISOString();
const hash = (s: unknown) => crypto.createHash("sha256").update(String(s ?? "")).digest("hex");
const texto = (v: unknown) => String(v ?? "");
const entero = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
};

/** Una versión del contenido de un mensaje (la del plugin). */
export type Version = { contenido: string; fhcre: string; adjuntos: string[] };
/** Una fila del plugin de mensajes (la del hilo). */
export type FilaHilo = {
  tdespacio: string;
  iref: string;
  imensaje: string;
  jcontenido: Version[] | null;
  indexcita: string | null;
  bactivo: boolean;
  iusuario: string | null;
};
/** La ficha de un adjunto (voz, imagen) que se registra en el plugin. */
export type AdjuntoNuevo = {
  nombre: string;
  mime?: string | null | undefined;
  bytes?: number | null | undefined;
  clave?: string | null | undefined;
  url?: string | null | undefined;
  jmeta?: unknown | undefined;
};

export type EstadoTurno = "en_curso" | "hecho" | "fallo" | "interrumpido";

/** Una consulta de DER (la que acepta `query()`). */
type Consulta = Parameters<ServerController<any>["query"]>[0];

export type EntradaChat = {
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
  adjuntos?: AdjuntoNuevo[] | null;
};

export type SalidaChat = {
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
  adjuntos?: AdjuntoNuevo[] | null;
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
    this.tg = new ServerController(MensajeTelegramEntity, {
      db: this.db,
      indexes: [
        { columns: ["clave", "ts"], name: "ix_tg_mensajes_hilo_ts" },
        { columns: ["direccion", "respondido"], name: "ix_tg_mensajes_respuesta" },
        { columns: ["turno_id"], name: "ix_tg_mensajes_turno" },
        { columns: ["update_id"], name: "ix_tg_mensajes_update" },
        { columns: ["chat_id", "msg_id_telegram"], name: "ix_tg_mensajes_msgid" },
      ],
    });
    this.vieja = new ServerController(MensajeViejoEntity, { db: this.db, register: false });
    this.hilos = new ServerController(HiloEntity, {
      db: this.db,
      indexes: [{ columns: ["chat_id", "thread_id"], name: "ix_hilos_chat_thread" }],
    });
    this.turnos = new ServerController(TurnoEntity, {
      db: this.db,
      indexes: [{ columns: ["clave", "estado"], name: "ix_turnos_clave_estado" }],
    });
    this.eventos = new ServerController(EventoEntity, {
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
      const actual = await this.cursor();
      if (actual === null) await this.setCursor(Number(opts.cursorInicial));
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

  async #metaGet(ctx: Partial<ServerCtx>, clave: string) {
    const filas = await this.meta!.query({ where: { clave }, pageSize: 1 }, ctx);
    return filas[0] ?? null;
  }

  async #metaSet(ctx: Partial<ServerCtx>, clave: string, valor: unknown) {
    const fila = await this.#metaGet(ctx, clave);
    const datos = {
      clave,
      valor: typeof valor === "string" ? valor : JSON.stringify(valor ?? null),
      actualizado_ts: ahora(),
    };
    if (fila) return await this.meta!.put(datos, ctx);
    return await this.meta!.post(datos, ctx);
  }

  async #evento(ctx: Partial<ServerCtx>, tipo: string, detalle: string, meta: Record<string, unknown> | null = null) {
    return await this.eventos!.post(
      { ts: ahora(), tipo, detalle, meta_json: meta ?? {} },
      ctx,
    );
  }

  async #upsertHilo(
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
    const clave = String(d.clave);
    const chatId = String(d.chatId);
    const threadId = Number(d.threadId ?? 0);
    const ts = d.ts ?? ahora();
    const nombre = String(d.nombre ?? (threadId > 0 ? `tema ${threadId}` : "chat privado"));
    const estado = String(d.estado ?? "activo");
    const previo = await this.hilos!.get({ clave }, ctx);
    if (!previo) {
      return await this.hilos!.post({
        clave,
        chat_id: chatId,
        thread_id: threadId,
        nombre,
        creado_ts: ts,
        ultimo_ts: ts,
        ultimo_msg_id: d.msgId ?? null,
        estado,
      }, ctx);
    }
    return await this.hilos!.put({
      clave,
      chat_id: chatId,
      thread_id: threadId,
      nombre,
      ultimo_ts: ts,
      ultimo_msg_id: d.msgId ?? null,
      estado,
    }, ctx);
  }

  // ------------------------------------------------------------------ el plugin de mensajes (DER)

  /** `POST mensajes/publicar`: el plugin calcula el índice siguiente del hilo. */
  async #publicar(input: Record<string, unknown>, ctx: Partial<ServerCtx>): Promise<FilaHilo> {
    const handler = this.mensajes!.config.paths?.["publicar"]?.handler;
    if (!handler) throw new Error("el plugin de mensajes no expone la acción publicar");
    const llamar = async (cuerpo: Record<string, unknown>) =>
      await handler(
        {
          request: new Request("http://mensajes.local/"),
          params: {},
          query: new URLSearchParams(),
          body: cuerpo,
        },
        this.#ctx(ctx),
      ) as FilaHilo;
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
  async #editar(
    tdespacio: string,
    iref: string,
    imensaje: string,
    input: Record<string, unknown>,
    ctx: Partial<ServerCtx>,
  ): Promise<FilaHilo> {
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
    ) as FilaHilo;
  }

  /** `GET mensajes/hilo?tdespacio=&iref=`: el hilo en árbol. */
  async #hilo(tdespacio: string, iref: string, ctx: Partial<ServerCtx>): Promise<FilaHilo[]> {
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
    ) as FilaHilo[];
  }

  /** `POST adjuntos/registrar`: la ficha de un adjunto (los bytes los mueve el consumidor). */
  async #registrarAdjunto(adjunto: AdjuntoNuevo, ctx: Partial<ServerCtx>): Promise<{ iadjunto?: string }> {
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
  async #todas(ctrl: ServerController<any>, q: Consulta, ctx: Partial<ServerCtx>, maxPaginas = 50) {
    const out: unknown[] = [];
    for (let page = 1; page <= maxPaginas; page++) {
      const filas = await ctrl.query({ ...q, page, pageSize: 1000 }, ctx);
      out.push(...filas);
      if (filas.length < 1000) break;
    }
    return out;
  }

  /** Las filas de un hilo en el plugin, ordenadas por su índice. */
  async #filasHilo(clave: string, ctx?: Partial<ServerCtx>): Promise<FilaHilo[]> {
    const filas = await this.#todas(
      this.mensajes!,
      { where: { tdespacio: ESPACIO_TELEGRAM, iref: clave } },
      ctx ?? this.#ctx(),
    ) as unknown as FilaHilo[];
    return [...filas].sort((a, b) => compararIndices(String(a.imensaje), String(b.imensaje)));
  }

  /** La fila companion de un mensaje del hilo (por clave + índice). */
  async #filaPorMensaje(ctx: Partial<ServerCtx>, clave: string, imensaje: string) {
    const filas = await this.tg!.query({ where: { clave, imensaje: String(imensaje) }, pageSize: 1 }, ctx);
    return filas[0] ?? null;
  }

  /** La fila companion de una identidad (hash): para no duplicar. */
  async #filaPorHash(ctx: Partial<ServerCtx>, value: string) {
    const filas = await this.tg!.query({ where: { hash: value }, pageSize: 1 }, ctx);
    if (filas[0]) return filas[0];
    // La identidad puede ser la de una versión posterior (la traza que se editó).
    const otras = await this.tg!.query({ where: { hash_ultimo: value }, pageSize: 1 }, ctx);
    return otras[0] ?? null;
  }

  /** La fila companion de un msg_id de Telegram (el mapa msg_id → hilo). */
  async #filaPorMsgId(ctx: Partial<ServerCtx>, chatId: string | number, msgId: number | null) {
    if (msgId === null || msgId === undefined) return null;
    const filas = await this.tg!.query({
      where: { chat_id: String(chatId), msg_id_telegram: Number(msgId) },
      pageSize: 1,
    }, ctx);
    return filas[0] ?? null;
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
  async #trazaPendiente(ctx: Partial<ServerCtx>, clave: string) {
    const filas = await this.tg!.query({
      where: { clave, direccion: "out", tipo: "traza" },
      orderBy: [{ field: "ts", dir: "desc" }],
      pageSize: 1,
    }, ctx);
    return filas[0] ?? null;
  }

  /**
   * Escribe un mensaje: lo publica en el plugin (o lo edita, si es la respuesta que sustituye a la
   * traza) y guarda su fila companion. Devuelve la fila companion.
   */
  async #escribirMensaje(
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
      adjuntos?: AdjuntoNuevo[] | null;
    },
  ) {
    const previo = await this.#filaPorHash(ctx, d.identidad);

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
      const traza = await this.#trazaPendiente(ctx, d.clave);
      if (traza) editaI = String(traza.imensaje);
    }

    let imensaje = "";
    if (editaI) {
      await this.#editar(ESPACIO_TELEGRAM, d.clave, editaI, {
        contenido: d.texto,
        fhcre: d.ts.toISOString(),
        adjuntos: fichas,
      }, ctx);
      imensaje = editaI;
      const filaVieja = await this.#filaPorMensaje(ctx, d.clave, editaI);
      if (filaVieja) {
        // La fila conserva su identidad original (la de la traza) y apunta a la última versión.
        const actualizada = await this.tg!.put({
          id: Number(filaVieja.id),
          tipo: d.tipo,
          hash_ultimo: d.identidad,
          msg_id_telegram: d.msgId ?? filaVieja.msg_id_telegram ?? null,
          enviado: d.enviado ?? true,
          meta_json: d.meta ?? filaVieja.meta_json ?? {},
        }, ctx);
        return { fila: actualizada, insertado: true };
      }
    } else {
      const publicada = await this.#publicar({
        tdespacio: ESPACIO_TELEGRAM,
        iref: d.clave,
        contenido: d.texto,
        indexcita: d.indexcita ?? null,
        iusuario: d.usuarioId ?? null,
        fhcre: d.ts.toISOString(),
        adjuntos: fichas,
      }, ctx);
      imensaje = String(publicada.imensaje);
    }

    const fila = await this.tg!.post({
      tdespacio: ESPACIO_TELEGRAM,
      clave: d.clave,
      imensaje,
      ts: d.ts,
      direccion: d.direccion,
      chat_id: String(d.chatId),
      thread_id: Number(d.threadId ?? 0),
      tema: d.tema ?? null,
      usuario_id: d.usuarioId === null || d.usuarioId === undefined ? null : String(d.usuarioId),
      usuario_nombre: d.usuarioNombre ?? null,
      msg_id_telegram: entero(d.msgId),
      tipo: d.tipo,
      hash: d.identidad,
      hash_ultimo: d.identidad,
      update_id: entero(d.updateId),
      turno_id: entero(d.turnoId),
      respondido: d.respondido ?? false,
      enviado: d.enviado ?? true,
      reacciones: null,
      meta_json: d.meta ?? {},
    }, ctx);
    return { fila, insertado: true };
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
    const clave = String(base.clave ?? `${base.chatId}:${base.threadId ?? 0}`);
    if (dir === "in") {
      return await this.guardarEntradaConCursor({
        cursor: Number(base.cursor ?? 0),
        updateId: base.updateId ?? null,
        chatId: base.chatId,
        threadId: base.threadId ?? 0,
        clave,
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
      clave,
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
    const clave = String(base.clave ?? `${base.chatId}:${base.threadId ?? 0}`);
    const contenido = texto(base.texto);
    const ctx = this.#ctx();

    // 1. el mensaje por su msg_id de Telegram; 2. si no, la traza que espera su respuesta
    let fila = await this.#filaPorMsgId(ctx, base.chatId, entero(base.msgId));
    if (!fila) fila = await this.#trazaPendiente(ctx, clave);
    if (!fila) return null;

    if (base.traza === true || esTraza(contenido)) {
      // La traza en vivo: el razonamiento no se guarda (sólo el evento, sin contenido).
      await this.registrarEvento("traza", "edicion de la traza en vivo; el contenido no se guarda", {
        clave,
        imensaje: String(fila.imensaje),
      });
      return null;
    }

    const editada = await this.#editar(ESPACIO_TELEGRAM, clave, String(fila.imensaje), {
      contenido,
      fhcre: ahora().toISOString(),
      adjuntos: [],
    }, ctx);
    await this.tg!.put({
      id: Number(fila.id),
      tipo: "mensaje",
      msg_id_telegram: entero(base.msgId) ?? fila.msg_id_telegram ?? null,
    }, ctx);
    return editada;
  }

  // ------------------------------------------------------------------ cursor + entradas

  /** Cursor y mensaje de entrada en una sola transacción de DER. */
  async guardarEntradaConCursor(input: EntradaChat) {
    const tipo = String(input.tipo ?? "mensaje");
    const ts = input.ts ? new Date(iso(input.ts)) : ahora();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: entero(input.msgId),
      ts,
      direccion: "in",
      texto: texto(input.texto),
    });
    const pendiente = input.pendiente === true;

    return await this.db!.transaction(async (ctx) => {
      const previo = await this.#filaPorHash(ctx, identidad);
      if (previo) {
        // Ya se había guardado: sólo se confirma el cursor, sin duplicar.
        if (Number(input.cursor) > 0) await this.#metaSet(ctx, CURSOR_CLAVE, Number(input.cursor));
        return { fila: previo, insertado: false };
      }

      // Si responde a otro mensaje del mismo hilo, se cuelga de él (índice del plugin).
      let indexcita = input.indexcita ?? null;
      if (!indexcita && input.respondeA) {
        const padre = await this.#filaPorMsgId(ctx, input.chatId, Number(input.respondeA));
        if (padre && String(padre.clave) === String(input.clave)) indexcita = String(padre.imensaje);
      }

      const { fila } = await this.#escribirMensaje(ctx, {
        direccion: "in",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: texto(input.texto),
        tipo,
        tema: input.tema ?? null,
        usuarioId: input.usuarioId === null || input.usuarioId === undefined ? null : String(input.usuarioId),
        usuarioNombre: input.usuarioNombre ?? null,
        msgId: entero(input.msgId),
        updateId: entero(input.updateId),
        respondido: !pendiente,
        enviado: true,
        meta: input.meta ?? null,
        identidad,
        indexcita,
        adjuntos: input.adjuntos ?? null,
      });

      await this.#upsertHilo(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: fila.id,
        estado: pendiente ? "pendiente" : "activo",
      });
      if (Number(input.cursor) > 0) await this.#metaSet(ctx, CURSOR_CLAVE, Number(input.cursor));
      return { fila, insertado: true };
    });
  }

  /** Cursor sin mensaje (update de servicio, voto ajeno, etc.). */
  async setCursor(cursor: number, evento?: { tipo: string; detalle?: string; meta?: Record<string, unknown> }) {
    return await this.db!.transaction(async (ctx) => {
      await this.#metaSet(ctx, CURSOR_CLAVE, Number(cursor));
      if (evento) await this.#evento(ctx, evento.tipo, evento.detalle ?? "", evento.meta ?? null);
      return cursor;
    });
  }

  async cursor(): Promise<number | null> {
    const fila = await this.#metaGet(this.#ctx(), CURSOR_CLAVE);
    if (!fila) return null;
    const n = Number(fila.valor);
    return Number.isFinite(n) ? n : null;
  }

  // ------------------------------------------------------------------ salidas y turnos

  /** Mensaje suelto del bot (sistema, comando, aviso). La traza se publica: luego el bot la edita. */
  async guardarMensajeSuelto(input: SalidaChat) {
    const tipo = String(input.tipo ?? "mensaje");
    const ts = input.ts ? new Date(iso(input.ts)) : ahora();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: entero(input.msgId),
      ts,
      direccion: "out",
      texto: texto(input.texto),
    });

    return await this.db!.transaction(async (ctx) => {
      let editaI = input.editaI ?? null;
      if (!editaI && input.editaMsgId) {
        const destino = await this.#filaPorMsgId(ctx, input.chatId, Number(input.editaMsgId));
        if (destino && String(destino.clave) === String(input.clave)) editaI = String(destino.imensaje);
      }

      const { fila } = await this.#escribirMensaje(ctx, {
        direccion: "out",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: texto(input.texto),
        tipo,
        tema: input.tema ?? null,
        msgId: entero(input.msgId),
        turnoId: entero(input.turnoId),
        respondido: true,
        enviado: input.enviado !== false,
        meta: input.meta ?? null,
        identidad,
        editaI,
        adjuntos: input.adjuntos ?? null,
      });

      if (tipo === "traza") {
        // La traza no es conversación: queda el evento (sin contenido) para la trazabilidad.
        await this.#evento(ctx, "traza", "mensaje de traza recibido; el contenido no se guarda", {
          clave: String(input.clave),
          imensaje: String(fila.imensaje),
        });
      }

      await this.#upsertHilo(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: fila.id,
        estado: "activo",
      });
      return fila;
    });
  }

  /**
   * Guarda la respuesta final antes de enviarla a Telegram. Así una muerte justo después no pierde
   * la respuesta: queda enviada=false y se reenvía al arrancar.
   */
  async prepararSalida(
    input: SalidaChat & {
      marcarEntrada?: boolean;
      estadoTurno?: EstadoTurno;
      error?: string | null;
      charsRespuesta?: number | null;
    },
  ) {
    const tipo = String(input.tipo ?? "mensaje");
    if (tipo === "traza") throw new Error("Una traza no puede guardarse como respuesta");
    const ts = input.ts ? new Date(iso(input.ts)) : ahora();
    const identidad = input.hash ?? this.#identidad({
      clave: String(input.clave),
      chatId: input.chatId,
      msgId: entero(input.msgId),
      ts,
      direccion: "out",
      texto: texto(input.texto),
    });

    return await this.db!.transaction(async (ctx) => {
      const { fila, insertado } = await this.#escribirMensaje(ctx, {
        direccion: "out",
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        ts,
        texto: texto(input.texto),
        tipo,
        tema: input.tema ?? null,
        msgId: entero(input.msgId),
        turnoId: entero(input.turnoId),
        respondido: true,
        enviado: false,
        meta: input.meta ?? null,
        identidad,
        editaI: input.editaI ?? null,
        adjuntos: input.adjuntos ?? null,
      });
      if (!insertado) {
        // ya estaba (la traza que el bot edita): queda pendiente de entregar
        await this.#actualizarMensaje(ctx, Number(fila.id), { enviado: false });
      }

      if (input.marcarEntrada !== false) {
        for (const id of input.entradaIds ?? []) {
          await this.#actualizarMensaje(ctx, Number(id), {
            respondido: true,
            turno_id: entero(input.turnoId),
          });
        }
      }

      if (input.turnoId) {
        await this.#terminarTurnoTx(ctx, Number(input.turnoId), input.estadoTurno ?? "hecho", {
          error: input.error ?? null,
          charsRespuesta: input.charsRespuesta ?? texto(input.texto).length,
        });
      }
      await this.#upsertHilo(ctx, {
        clave: String(input.clave),
        chatId: input.chatId,
        threadId: Number(input.threadId ?? 0),
        nombre: input.tema ?? null,
        ts,
        msgId: fila.id,
        estado: (input.estadoTurno ?? "hecho") === "hecho" ? "activo" : "pendiente",
      });
      return fila;
    });
  }

  async #actualizarMensaje(ctx: Partial<ServerCtx>, id: number, cambios: Record<string, unknown>) {
    const previo = await this.tg!.get({ id }, ctx);
    if (!previo) return null;
    return await this.tg!.put({ id, ...cambios }, ctx);
  }

  async #terminarTurnoTx(
    ctx: Partial<ServerCtx>,
    id: number,
    estado: EstadoTurno,
    d: { error?: string | null; charsRespuesta?: number | null; ms?: number | null } = {},
  ) {
    const previo = await this.turnos!.get({ id }, ctx);
    if (!previo) return null;
    const fin = ahora();
    const inicio = previo.ts_inicio instanceof Date ? previo.ts_inicio : new Date(iso(previo.ts_inicio));
    const ms = d.ms ?? Math.max(0, fin.getTime() - inicio.getTime());
    return await this.turnos!.put({
      id,
      ts_fin: fin,
      estado,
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
      const fila = await this.turnos!.post({
        ts_inicio: ahora(),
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
      for (const id of ids) await this.#actualizarMensaje(ctx, id, { turno_id: fila.id });
      const hilo = await this.hilos!.get({ clave: String(d.clave) }, ctx);
      if (hilo) {
        await this.hilos!.put({ clave: String(d.clave), estado: "en_curso" }, ctx);
      }
      return { id: Number(fila.id), yaExistia: false };
    });
  }

  /** Cierra un turno del modelo. */
  async terminarTurno(
    id: number,
    estado: EstadoTurno,
    d: { error?: string | null; charsRespuesta?: number | null; ms?: number | null } = {},
  ) {
    return await this.db!.transaction(async (ctx) => {
      const fila = await this.#terminarTurnoTx(ctx, Number(id), estado, d);
      const previo = await this.turnos!.get({ id: Number(id) }, ctx);
      if (previo) {
        await this.#upsertHilo(ctx, {
          clave: String(previo.clave),
          chatId: hiloChatId(previo.clave),
          threadId: hiloThreadId(previo.clave),
          estado: estado === "hecho" ? "activo" : "pendiente",
        });
      }
      return fila;
    });
  }

  /** Marca como respondidos los mensajes de entrada que ya tienen respuesta. */
  async marcarRespondidos(ids: number[]) {
    if (!ids?.length) return;
    await this.db!.transaction(async (ctx) => {
      for (const id of ids) await this.#actualizarMensaje(ctx, Number(id), { respondido: true });
    });
  }

  /** Marca un mensaje como enviado (con su msg_id de Telegram, si ya se sabe). */
  async marcarEnviado(id: number, msgId?: number | null) {
    await this.db!.transaction(async (ctx) => {
      await this.#actualizarMensaje(ctx, Number(id), {
        enviado: true,
        ...(msgId ? { msg_id_telegram: Number(msgId) } : {}),
      });
    });
  }

  /** Anota un evento (la trazabilidad). */
  async registrarEvento(tipo: string, detalle: string, meta: Record<string, unknown> | null = null) {
    return await this.db!.transaction(async (ctx) => await this.#evento(ctx, tipo, detalle, meta));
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
        const fila = await this.#filaPorMsgId(ctx, d.chatId ?? "", Number(d.msgId));
        if (!fila) return;
        const previas = Array.isArray(fila.reacciones) ? fila.reacciones : [];
        await this.tg!.put({
          id: Number(fila.id),
          reacciones: [...previas, {
            usuario: d.usuarioId ?? null,
            emojis,
            ts: ahora().toISOString(),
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
  async perfilDeHilo(clave: string): Promise<string | null> {
    const fila = await this.hilos!.get({ clave: String(clave) });
    return fila?.perfil ? String(fila.perfil) : null;
  }

  /** Asigna un perfil a un hilo y deja trazabilidad de quién y cuándo. */
  async asignarPerfil(clave: string, perfil: string, autor: string | number | null = null) {
    const nombre = String(perfil ?? "").trim();
    if (!nombre) throw new Error("el perfil no puede estar vacío");
    const momento = ahora();
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(clave) }, ctx);
      const datos = {
        clave: String(clave),
        perfil: nombre,
        perfil_quien: autor === null || autor === undefined ? null : String(autor),
        perfil_ts: momento,
      };
      if (!previo) {
        const chat = hiloChatId(String(clave));
        const thread = hiloThreadId(String(clave));
        await this.hilos!.post({
          chat_id: chat,
          thread_id: thread,
          nombre: thread > 0 ? `tema ${thread}` : "chat privado",
          creado_ts: momento,
          ultimo_ts: momento,
          ultimo_msg_id: null,
          estado: "activo",
          reglas_json: null,
          ...datos,
        }, ctx);
      } else {
        await this.hilos!.put(datos, ctx);
      }
      await this.#evento(ctx, "perfil_asignado", `${clave} -> ${nombre}`, {
        clave: String(clave),
        perfil: nombre,
        quien: datos.perfil_quien,
        cuando: momento.toISOString(),
      });
      return {
        clave: String(clave),
        perfil: nombre,
        quien: datos.perfil_quien,
        cuando: momento.toISOString(),
      };
    });
  }

  /** Quita el perfil de un hilo. */
  async quitarPerfil(clave: string) {
    const momento = ahora();
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(clave) }, ctx);
      if (!previo) return null;
      const guardado = await this.hilos!.put({
        clave: String(clave),
        perfil: null,
        perfil_quien: null,
        perfil_ts: momento,
      }, ctx);
      await this.#evento(ctx, "perfil_quitado", String(clave), {
        clave: String(clave),
        cuando: momento.toISOString(),
      });
      return guardado;
    });
  }

  /** Declara los permisos de un perfil (por ejemplo: puede_escribir, puede_ejecutar). */
  async definirPermisosPerfil(nombre: string, permisos: unknown, autor: string | number | null = null) {
    const perfil = String(nombre ?? "").trim();
    if (!perfil) throw new Error("el perfil no puede estar vacío");
    const clave = `perfil_permisos:${perfil}`;
    const valor = {
      nombre: perfil,
      permisos: permisos && typeof permisos === "object" ? permisos : { valor: permisos ?? true },
      quien: autor === null || autor === undefined ? null : String(autor),
      cuando: ahora().toISOString(),
    };
    await this.db!.transaction(async (ctx) => {
      await this.#metaSet(ctx, clave, JSON.stringify(valor));
      await this.#evento(ctx, "permisos_perfil", `${perfil}: ${JSON.stringify(valor.permisos)}`, valor);
    });
    return valor;
  }

  /** Permisos declarados por un perfil; null si no declara ninguno. Una lectura de meta. */
  async permisosPerfil(nombre: string): Promise<Record<string, unknown> | null> {
    const fila = await this.#metaGet(this.#ctx(), `perfil_permisos:${String(nombre)}`);
    if (!fila) return null;
    try {
      const valor = JSON.parse(String(fila.valor));
      return valor?.permisos && typeof valor.permisos === "object" ? valor.permisos : valor;
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ reglas por hilo

  /** Reglas guardadas de un hilo; null si no tiene reglas. */
  async reglasHilo(clave: string): Promise<Record<string, unknown> | null> {
    const fila = await this.hilos!.get({ clave: String(clave) });
    const datos = plano(fila ?? {});
    const reglas = datos.reglas_json;
    return reglas && typeof reglas === "object" ? reglas : null;
  }

  /**
   * Fija las reglas de un hilo. Las reglas libres quedan como texto; para una comprobación
   * automática, el llamante puede incluir patrones/allowedTemas.
   */
  async fijarReglas(clave: string, reglas: unknown, autor: string | number | null = null) {
    const textoReglas = typeof reglas === "string"
      ? reglas
      : String((reglas as any)?.texto ?? (reglas as any)?.reglas ?? "");
    const original = reglas && typeof reglas === "object" ? reglas as Record<string, unknown> : {};
    const guardado = {
      ...original,
      quien: String(autor ?? "sistema"),
      cuando: ahora().toISOString(),
      texto: textoReglas,
    };
    await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(clave) }, ctx);
      if (!previo) {
        const chat = hiloChatId(String(clave));
        const thread = hiloThreadId(String(clave));
        await this.hilos!.post({
          clave: String(clave),
          chat_id: chat,
          thread_id: thread,
          nombre: thread > 0 ? `tema ${thread}` : "chat privado",
          creado_ts: ahora(),
          ultimo_ts: ahora(),
          ultimo_msg_id: null,
          estado: "activo",
          reglas_json: guardado,
        }, ctx);
      } else {
        await this.hilos!.put({ clave: String(clave), reglas_json: guardado }, ctx);
      }
    });
    return guardado;
  }

  /** Alias compatible con el módulo de reglas por tema. */
  async guardarReglasHilo(clave: string, reglas: unknown) {
    const autor = (reglas as any)?.autor ?? null;
    return await this.fijarReglas(clave, reglas, autor);
  }

  /** Todas las reglas guardadas, indexadas por clave de hilo. */
  async listarReglasHilos(): Promise<Record<string, unknown>> {
    const filas = await this.hilos!.query({ pageSize: 1000 });
    const out: Record<string, unknown> = {};
    for (const f of filas) {
      const datos = plano(f);
      if (datos.reglas_json) out[String(datos.clave)] = datos.reglas_json;
    }
    return out;
  }

  /** Borra las reglas de un hilo. */
  async borrarReglas(clave: string) {
    return await this.db!.transaction(async (ctx) => {
      const previo = await this.hilos!.get({ clave: String(clave) }, ctx);
      if (!previo) return null;
      return await this.hilos!.put({ clave: String(clave), reglas_json: null }, ctx);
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
    clave: string,
    peticion: string,
    contexto: { tema?: string | null; autor?: string | number | null } | null = null,
  ): Promise<{ permitido: boolean; regla?: string; motivo?: string }> {
    const reglas = await this.reglasHilo(clave);
    if (!reglas) return { permitido: true };
    const textoPeticion = String(peticion ?? "").toLocaleLowerCase("es");
    const original = (reglas.reglas && typeof reglas.reglas === "object")
      ? reglas.reglas as Record<string, any>
      : reglas as Record<string, any>;
    const prohibidos: string[] = [
      ...(Array.isArray(original.prohibido) ? original.prohibido : []),
      ...(Array.isArray(original.prohibidas) ? original.prohibidas : []),
      ...(Array.isArray(original.palabrasProhibidas) ? original.palabrasProhibidas : []),
    ].map(String);
    for (const frase of prohibidos) {
      if (frase && textoPeticion.includes(frase.toLocaleLowerCase("es"))) {
        return { permitido: false, regla: frase, motivo: `la petición contiene «${frase}»` };
      }
    }
    const patrones = Array.isArray(original.patrones) ? original.patrones : [];
    for (const p of patrones) {
      const textoPatron = typeof p === "string" ? p : String(p?.regex ?? p?.texto ?? "");
      if (!textoPatron) continue;
      try {
        if (new RegExp(textoPatron, "iu").test(String(peticion ?? ""))) {
          const regla = typeof p === "string" ? p : String(p?.motivo ?? p?.regla ?? textoPatron);
          return { permitido: false, regla, motivo: `coincide el patrón «${textoPatron}»` };
        }
      } catch {
        if (textoPeticion.includes(textoPatron.toLocaleLowerCase("es"))) {
          return { permitido: false, regla: textoPatron, motivo: `la petición contiene «${textoPatron}»` };
        }
      }
    }
    const permitidos = Array.isArray(original.allowedTemas) ? original.allowedTemas.map(String) : [];
    const tema = contexto?.tema ? String(contexto.tema) : null;
    if (permitidos.length && tema && !permitidos.includes(tema)) {
      return {
        permitido: false,
        regla: permitidos.join(", "),
        motivo: `«${tema}» no está entre los temas permitidos (${permitidos.join(", ")})`,
      };
    }
    return { permitido: true };
  }

  // ------------------------------------------------------------------ consultas

  /** Los últimos hilos que hablaron. */
  async ultimosPorHilo(n = 100) {
    const filas = await this.hilos!.query({
      orderBy: [{ field: "ultimo_ts", dir: "desc" }],
      pageSize: Math.max(1, Math.min(1000, Number(n))),
    });
    return filas.map((f: any) => ({ ...plano(f), ultimo_ts: iso(f.ultimo_ts) }));
  }

  /** Los turnos que siguen en curso. */
  async turnosEnCurso() {
    return await this.turnosPorEstado("en_curso");
  }

  /** Los turnos en un estado dado. */
  async turnosPorEstado(estado: EstadoTurno, limite = 1000) {
    const filas = await this.turnos!.query({
      where: { estado },
      orderBy: [{ field: "ts_inicio", dir: "asc" }],
      pageSize: Math.max(1, Math.min(1000, Number(limite))),
    });
    return filas.map((f: any) => ({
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
  async quienHablo(clave: string | null = null, limite = 1000) {
    const where: Record<string, unknown> = { direccion: "in" };
    if (clave) where.clave = String(clave);
    const filas = await this.tg!.query({
      where,
      orderBy: [{ field: "ts", dir: "asc" }],
      pageSize: Math.max(1, Math.min(1000, Number(limite))),
    });
    const cuenta = new Map<string, {
      usuario_id: string;
      usuario_nombre: string;
      mensajes: number;
      ultimo_ts: string;
    }>();
    for (const f of filas) {
      const id = String(f.usuario_id ?? "?");
      const actual = cuenta.get(id) ?? {
        usuario_id: id,
        usuario_nombre: String(f.usuario_nombre ?? ""),
        mensajes: 0,
        ultimo_ts: iso(f.ts),
      };
      actual.mensajes++;
      actual.ultimo_ts = iso(f.ts);
      if (!actual.usuario_nombre && f.usuario_nombre) actual.usuario_nombre = String(f.usuario_nombre);
      cuenta.set(id, actual);
    }
    return [...cuenta.values()].sort((a, b) => b.mensajes - a.mensajes);
  }

  /** El texto vigente de los mensajes que pide la tabla companion (lo vive el plugin). */
  async #textos(ctx: Partial<ServerCtx>, filas: unknown[]) {
    const claves = [...new Set(filas.map((f: any) => String(f.clave)))];
    const porClave = new Map<string, Map<string, { texto: string; versiones: number }>>();
    for (const clave of claves) {
      const delHilo = await this.#filasHilo(clave, ctx);
      const mapa = new Map<string, { texto: string; versiones: number }>();
      for (const f of delHilo) {
        const versiones = (f.jcontenido ?? []) as Version[];
        if (!versiones.length) continue;
        const vigente = versiones[versiones.length - 1];
        mapa.set(String(f.imensaje), {
          texto: String(vigente.contenido ?? ""),
          versiones: versiones.length,
        });
      }
      porClave.set(clave, mapa);
    }
    return (fila: any) => {
      const mapa = porClave.get(String(fila.clave));
      const v = mapa?.get(String(fila.imensaje));
      return { texto: v?.texto ?? "", versiones: v?.versiones ?? 0 };
    };
  }

  /** Las filas de la tabla companion con su texto (el del plugin). */
  async #historial(clave: string | null, soloDialogo: boolean): Promise<FilaNormalizada[]> {
    const ctx = this.#ctx();
    const where: Record<string, unknown> = {};
    if (clave) where.clave = String(clave);
    const comp = await this.#todas(this.tg!, {
      where,
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textoDe = await this.#textos(ctx, comp);
    const salida: FilaNormalizada[] = [];
    for (const f of comp) {
      const fila = f as any;
      const { texto: contenido, versiones } = textoDe(fila);
      if (
        soloDialogo &&
        !esDialogo({
          dir: String(fila.direccion),
          tipo: String(fila.tipo ?? ""),
          texto: contenido,
        })
      ) continue;
      salida.push(normaliza(fila, contenido, versiones));
    }
    return salida;
  }

  /** Los mensajes del autor que aún no tienen respuesta. */
  async sinRespuesta(limite = 1000) {
    const ctx = this.#ctx();
    const filas = await this.#todas(this.tg!, {
      where: { direccion: "in", respondido: false },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textoDe = await this.#textos(ctx, filas);
    return filas.slice(0, limite).map((f: any) => {
      const v = textoDe(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Los mensajes que son de Telegram y siguen sin respuesta (los que hay que atender). */
  async pendientesPorHilo(limite = 1000) {
    const ctx = this.#ctx();
    const filas = await this.#todas(this.tg!, {
      where: {
        direccion: "in",
        respondido: false,
        update_id: { isNull: false },
        tipo: { in: ["mensaje", "voto"] },
      },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textoDe = await this.#textos(ctx, filas);
    return filas.slice(0, limite).map((f: any) => {
      const v = textoDe(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Las respuestas del bot que aún no se han enviado a Telegram. */
  async salidasPendientes(limite = 1000) {
    const ctx = this.#ctx();
    const filas = await this.#todas(this.tg!, {
      where: { direccion: "out", enviado: false },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textoDe = await this.#textos(ctx, filas);
    return filas.slice(0, limite).map((f: any) => {
      const v = textoDe(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Historial de UN hilo. Si soloDialogo, fuera los rechazos y los avisos automáticos. */
  async historialHilo(n = 40, soloDialogo = false, clave: string | null = null): Promise<FilaNormalizada[]> {
    const limite = Math.max(1, Math.min(1000, Number(n)));
    const filas = await this.#historial(clave, soloDialogo);
    return filas.slice(-limite);
  }

  /**
   * El CONTEXTO de un hilo (lo que se le pasa al agente): las filas del plugin (por índice) con los
   * metadatos de la tabla companion. En orden cronológico.
   */
  async contextoHilo(clave: string | null, n = 80, soloDialogo = true) {
    if (!clave) return [];
    const limite = Math.max(1, Math.min(1000, Number(n)));
    const filas = await this.#historial(String(clave), soloDialogo);
    return filas.slice(-limite).map((f: any) => ({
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
  async mensajesDesde(desde: string | Date, limite = 1000) {
    const d = desde instanceof Date ? desde : new Date(desde);
    const ctx = this.#ctx();
    const filas = await this.#todas(this.tg!, {
      where: { ts: { gte: d } },
      orderBy: [{ field: "ts", dir: "asc" }],
    }, ctx);
    const textoDe = await this.#textos(ctx, filas);
    return filas.slice(0, limite).map((f: any) => {
      const v = textoDe(f);
      return normaliza(f, v.texto, v.versiones);
    });
  }

  /** Un resumen por hilo: cuántos mensajes, cuántas entradas y cuántas salidas. */
  async resumenPorHilo() {
    const hilos = await this.hilos!.query({
      orderBy: [{ field: "ultimo_ts", dir: "desc" }],
      pageSize: 1000,
    });
    const mensajes = await this.#todas(this.tg!, {}, this.#ctx());
    const porClave = new Map<string, any>();
    for (const h of hilos) {
      porClave.set(String(h.clave), {
        ...plano(h),
        mensajes: 0,
        entradas: 0,
        salidas: 0,
        ultimo_texto: null,
      });
    }
    for (const m of mensajes) {
      const h = porClave.get(String((m as any).clave));
      if (!h) continue;
      h.mensajes++;
      if ((m as any).direccion === "in") h.entradas++;
      else h.salidas++;
    }
    return [...porClave.values()];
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
    adjuntos?: AdjuntoNuevo[] | null;
  }) {
    const ctx = this.#ctx();
    const ts = d.fhcre ? new Date(iso(d.fhcre)) : ahora();
    const fichas: string[] = [];
    for (const a of d.adjuntos ?? []) {
      const ficha = await this.#registrarAdjunto(a, ctx);
      if (ficha?.iadjunto) fichas.push(String(ficha.iadjunto));
    }
    return await this.#editar(ESPACIO_TELEGRAM, String(d.clave), String(d.imensaje), {
      contenido: texto(d.texto),
      fhcre: ts.toISOString(),
      adjuntos: fichas,
    }, ctx);
  }

  /** Las filas del plugin de un hilo (con su historial de versiones). */
  async filasPlugin(clave: string) {
    return await this.#filasHilo(String(clave), this.#ctx());
  }

  /** El hilo del plugin en árbol (el índice del hilo y sus respuestas). */
  async hiloPlugin(clave: string) {
    return await this.#hilo(ESPACIO_TELEGRAM, String(clave), this.#ctx());
  }

  /** Las fichas de adjuntos del plugin (voz, imágenes). */
  async adjuntosPlugin() {
    return await this.adjuntos!.query({ pageSize: 1000 }, this.#ctx());
  }

  /** El mensaje del hilo con un msg_id de Telegram (el mapa msg_id → hilo). */
  async mensajePorMsgId(chatId: string | number, msgId: number) {
    const ctx = this.#ctx();
    const fila = await this.#filaPorMsgId(ctx, chatId, Number(msgId));
    if (!fila) return null;
    const delHilo = await this.#filasHilo(String(fila.clave), ctx);
    const su = delHilo.find((f) => String(f.imensaje) === String(fila.imensaje)) ?? null;
    return { ...plano(fila), hilo: su };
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
        await this.#terminarTurnoTx(ctx, Number(t.id), "interrumpido", { error: "proceso reiniciado" });
        await this.#evento(ctx, "recuperacion", `turno ${t.id} interrumpido tras reinicio`, {
          clave: t.clave,
          turno_id: t.id,
        });
      }
      const pendientes = await this.tg!.query({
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
        pendientes: pendientes.map((f: any) => normaliza(f, "")),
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
  async purgarRetencion(horas = 8): Promise<{
    mensajes: number;
    filas: number;
    turnos: number;
    telegram: { chat_id: string; message_id: number; direccion: string }[];
  }> {
    const momento = new Date();
    const ctx = this.#ctx();
    const mensajes = await this.#todas(
      this.mensajes!,
      { where: { tdespacio: ESPACIO_TELEGRAM } },
      ctx,
    ) as FilaRetencion[];
    const filas = await this.#todas(this.tg!, {}, ctx) as FilaRetencion[];
    const turnos = await this.#todas(this.turnos!, {}, ctx) as FilaRetencion[];
    const plan = planPurgaChat({ mensajes, companion: filas, turnos }, momento, horas);
    for (const m of plan.mensajes) {
      const iref = String((m as any).iref ?? "");
      const imensaje = String((m as any).imensaje ?? "");
      if (!iref || !imensaje) continue;
      try {
        // El texto no sobrevive a la ventana: se vacía el historial de versiones.
        await this.mensajes!.put({
          tdespacio: ESPACIO_TELEGRAM,
          iref,
          imensaje,
          jcontenido: [],
        }, ctx);
        // Y la fila se da de baja (la baja del plugin es lógica: marca `bactivo` false).
        await this.mensajes!.delete({ tdespacio: ESPACIO_TELEGRAM, iref, imensaje }, ctx);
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
    const yaMigrada = await this.#metaGet(this.#ctx(), MIGRACION_CLAVE);
    let marcaPrevia: any = null;
    let lineasHechas = 0;
    if (yaMigrada) {
      try {
        marcaPrevia = JSON.parse(String(yaMigrada.valor));
      } catch {
        marcaPrevia = null;
      }
      lineasHechas = Number(marcaPrevia?.lineas ?? 0);
    }

    let crudo = "";
    try {
      crudo = fs.readFileSync(fichero, "utf8");
    } catch {
      // sin fichero de historial: no hay nada que importar
    }
    const lineas = crudo.split(/\r?\n/).filter(Boolean);

    // Se preparan TODAS las líneas: el número de repeticiones es GLOBAL (el mismo texto con la
    // misma fecha es el mismo mensaje; el sufijo sólo se usa cuando se repite de verdad), y el índice
    // de cada línea es el que se guarda en la marca (así se sabe por dónde seguir).
    const repeticiones = new Map<string, number>();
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
    })[] = new Array(lineas.length);
    for (let i = 0; i < lineas.length; i++) {
      let x: any;
      try {
        x = JSON.parse(lineas[i]);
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
      const contenido = String(x.texto ?? "");
      const chat = String(x.chat ?? chatRespaldo ?? "desconocido");
      const hilo = Number(x.hilo ?? 0);
      const clave = String(x.clave ?? `${chat}:${hilo}`);
      const ts = x.ts ? new Date(iso(x.ts)) : ahora();
      const quien = {
        clave,
        chatId: chat,
        msgId: entero(x.msg_id),
        ts,
        direccion: dir,
        texto: contenido,
      };
      const base = this.#identidad(quien);
      const n = (repeticiones.get(base) ?? 0) + 1;
      repeticiones.set(base, n);
      preparadas[i] = {
        x,
        dir,
        tipo,
        contenido,
        chat,
        hilo,
        clave,
        ts,
        identidad: this.#identidad(quien, n),
      };
    }

    // Por dónde se sigue: si el JSONL se ha truncado o cambiado, se vuelve a empezar (la identidad
    // de cada mensaje evita duplicados).
    const desde = lineasHechas > 0 && lineasHechas <= lineas.length ? lineasHechas : 0;

    let insertados = 0;
    let repetidos = 0;
    // Lotes cortos: cada lote escribe (y bloquea la base un momento). Con 50, el bot puede escribir
    // entre lote y lote sin esperar a que se libere el candado.
    const LOTE = 50;
    for (let i = desde; i < lineas.length; i += LOTE) {
      const fin = Math.min(i + LOTE, lineas.length);
      await this.db!.transaction(async (ctx) => {
        for (let j = i; j < fin; j++) {
          const p = preparadas[j];
          if (!p) continue;
          const previo = await this.#filaPorHash(ctx, p.identidad);
          if (previo) {
            repetidos++;
            continue;
          }

          const x = p.x;
          const { fila } = await this.#escribirMensaje(ctx, {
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
            msgId: entero(x.msg_id),
            updateId: entero(x.update_id),
            respondido: p.dir === "out" ? true : false,
            enviado: true,
            meta: { origen: "migracion_jsonl", extra: extraMeta(x) },
            identidad: p.identidad,
            adjuntos: null,
          });
          insertados++;

          await this.#upsertHilo(ctx, {
            clave: p.clave,
            chatId: p.chat,
            threadId: p.hilo,
            nombre: x.tema ?? null,
            ts: p.ts,
            msgId: fila.id,
            estado: "activo",
          });
        }
        // La marca va con el lote: si el proceso se muere a mitad, no se repite lo hecho.
        const marca = {
          version: 3,
          destino: "plugin",
          lineas: fin,
          insertados,
          omitidos,
          repetidos,
          ts: ahora().toISOString(),
        };
        await this.#metaSet(ctx, MIGRACION_CLAVE, JSON.stringify(marca));
      });
    }

    // El resumen: lo que faltaba y lo que ya estaba (lo que se salta por identidad).
    const resumen = {
      yaMigrada: !!yaMigrada,
      lineas: lineas.length,
      desde,
      insertados,
      repetidos,
      omitidos,
      ts: ahora().toISOString(),
    };
    if (insertados > 0) {
      await this.registrarEvento(
        "migracion",
        `historial JSONL importado al plugin: ${insertados} mensajes nuevos`,
        resumen,
      );
    }
    return resumen;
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
    const yaMigrada = await this.#metaGet(this.#ctx(), MIGRACION_VIEJA_CLAVE);
    if (yaMigrada) {
      try {
        return { yaMigrada: true, ...JSON.parse(String(yaMigrada.valor)) };
      } catch {
        return { yaMigrada: true };
      }
    }

    let filas: any[] = [];
    try {
      filas = await this.vieja!.query({
        orderBy: [{ field: "ts", dir: "asc" }],
        pageSize: 1000,
      }, this.#ctx());
    } catch {
      await this.#metaSet(
        this.#ctx(),
        MIGRACION_VIEJA_CLAVE,
        JSON.stringify({ version: 1, sinTabla: true }),
      );
      return { sinTabla: true, insertados: 0, actualizados: 0 };
    }

    const repeticiones = new Map<string, number>();
    let insertados = 0;
    let actualizados = 0;

    const resumen = await this.db!.transaction(async (ctx) => {
      for (const f of filas) {
        const clave = String(f.clave);
        const contenido = String(f.texto ?? "");
        const ts = f.ts instanceof Date ? f.ts : new Date(iso(f.ts));
        const quien = {
          clave,
          chatId: String(f.chat_id),
          msgId: entero(f.msg_id_telegram),
          ts,
          direccion: String(f.direccion),
          texto: contenido,
        };
        const base = this.#identidad(quien);
        const n = (repeticiones.get(base) ?? 0) + 1;
        repeticiones.set(base, n);
        const identidad = this.#identidad(quien, n);

        const previo = await this.#filaPorHash(ctx, identidad);
        if (previo) {
          // Ya está en el plugin: se completan los metadatos que sólo la tabla legacy tenía.
          await this.tg!.put({
            id: Number(previo.id),
            tema: f.tema ?? previo.tema ?? null,
            usuario_id: f.usuario_id ?? previo.usuario_id ?? null,
            usuario_nombre: f.usuario_nombre ?? previo.usuario_nombre ?? null,
            msg_id_telegram: entero(f.msg_id_telegram) ?? previo.msg_id_telegram ?? null,
            update_id: entero(f.update_id) ?? previo.update_id ?? null,
            turno_id: entero(f.turno_id) ?? previo.turno_id ?? null,
            respondido: !!f.respondido,
            enviado: !!f.enviado,
          }, ctx);
          actualizados++;
          continue;
        }

        await this.#escribirMensaje(ctx, {
          direccion: f.direccion === "in" ? "in" : "out",
          clave,
          chatId: String(f.chat_id),
          threadId: Number(f.thread_id ?? 0),
          ts,
          texto: contenido,
          tipo: String(f.tipo ?? "mensaje"),
          tema: f.tema ?? null,
          usuarioId: f.usuario_id === null || f.usuario_id === undefined ? null : String(f.usuario_id),
          usuarioNombre: f.usuario_nombre ?? null,
          msgId: entero(f.msg_id_telegram),
          updateId: entero(f.update_id),
          turnoId: entero(f.turno_id),
          respondido: !!f.respondido,
          enviado: !!f.enviado,
          meta: { origen: "migracion_tabla_propia", extra: f.meta_json ?? {} },
          identidad,
          adjuntos: null,
        });
        insertados++;
      }
      const marca = {
        version: 1,
        destino: "plugin",
        filas: filas.length,
        insertados,
        actualizados,
        ts: ahora().toISOString(),
      };
      await this.#metaSet(ctx, MIGRACION_VIEJA_CLAVE, JSON.stringify(marca));
      await this.#evento(ctx, "migracion", `tabla propia pasada al plugin: ${insertados} mensajes`, marca);
      return marca;
    });
    return resumen;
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
  const fuera = new Set([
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
  return Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => !fuera.has(k)));
}

/** El chat de una clave de hilo (`chat_id:thread_id`). */
export function hiloChatId(clave: string): string {
  const s = String(clave);
  const i = s.lastIndexOf(":");
  return i >= 0 ? s.slice(0, i) : s;
}

/** El tema de una clave de hilo (`chat_id:thread_id`). En el chat privado es 0. */
export function hiloThreadId(clave: string): number {
  const s = String(clave);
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
export type FilaNormalizada = {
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
  [campo: string]: unknown;
};

/** Una fila de la tabla companion con su texto (el del plugin) y todo lo de Telegram. */
function normaliza(f: any, contenido: string, versiones = 0): FilaNormalizada {
  return {
    ...plano(f),
    ts: iso(f.ts),
    dir: String(f.direccion ?? "in"),
    direccion: String(f.direccion ?? "in"),
    clave: String(f.clave ?? ""),
    imensaje: String(f.imensaje ?? ""),
    texto: String(contenido ?? ""),
    usuario: f.usuario_nombre ?? null,
    usuario_nombre: f.usuario_nombre ?? null,
    usuario_id: f.usuario_id ?? null,
    tipo: String(f.tipo ?? ""),
    versiones: Number(versiones ?? 0),
    indexcita: f.indexcita ?? null,
    msg_id_telegram: f.msg_id_telegram ?? null,
    respondido: !!f.respondido,
    enviado: !!f.enviado,
  };
}
