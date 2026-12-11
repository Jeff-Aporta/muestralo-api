/**
 * EL ESQUEMA DE LA CONVERSACIÓN (la capa general de la base del chat).
 *
 * QUÉ ES: las tablas que guarda el bot de Telegram, definidas con DER (`defineSchema`/`defineEntity`).
 * El TEXTO de los mensajes NO está aquí: vive en el plugin de mensajes de DER (las tablas
 * `com_mensajes` y `com_adjuntos`), que las crea el propio plugin. Aquí sólo queda el enlace.
 *
 * QUÉ HAY AQUÍ:
 *  · `telegram_mensajes` (tabla companion): lo que sólo Telegram sabe de un mensaje (el msg_id, la
 *    dirección, el tipo, la fecha, las reacciones) y su enlace con el hilo del plugin (`clave` +
 *    `imensaje`).
 *  · `mensajes` (tabla legacy): la tabla que usaba la primera versión del bot, antes del plugin. Sólo
 *    se lee: se migra al plugin sin perder nada y no se escribe más.
 *  · `hilos`: los hilos del chat (un hilo = `chat_id` + `message_thread_id`), con su nombre, su
 *    estado, sus reglas y el perfil que contesta en ellos.
 *  · `turnos`: la trazabilidad de cada turno del modelo (quién, cuánto, qué modelo, si terminó bien).
 *  · `eventos`: la traza de lo que pasó (una reacción, una migración, una traza del bot).
 *  · `meta`: el estado pequeño del bot (el cursor de getUpdates, las marcas de las migraciones).
 *
 * POR QUÉ UNA TABLA COMPANION: el texto de un mensaje no se duplica. Se lee del plugin y aquí sólo
 * queda el puntero (la clave del hilo y el índice del mensaje dentro del hilo).
 */
import { defineEntity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import { defineSchema } from "@Jeff-Aporta/DER/src/01-objects/meta.ts";

/**
 * Tabla companion: un mensaje del chat y los metadatos que sólo Telegram tiene.
 * El texto vive en el plugin (`com_mensajes`); aquí queda el enlace y lo de Telegram.
 */
export const MensajeTelegramSchema = defineSchema({
  columns: {
    id: { type: "int", pk: true, autoincrement: true },
    tdespacio: { type: "string", length: 60, nullable: false, default: "telegram" },
    clave: { type: "string", length: 200, nullable: false },
    imensaje: { type: "string", length: 300, nullable: false },
    ts: { type: "datetime", nullable: false },
    direccion: { type: "string", enum: ["in", "out"], nullable: false },
    chat_id: { type: "string", length: 80, nullable: false },
    thread_id: { type: "int", nullable: false },
    tema: { type: "string", length: 300 },
    usuario_id: { type: "string", length: 80 },
    usuario_nombre: { type: "string", length: 300 },
    msg_id_telegram: { type: "int" },
    tipo: { type: "string", length: 80, nullable: false },
    /** La identidad del mensaje (el msg_id de Telegram o su contenido con su fecha): evita duplicarlo. */
    hash: { type: "string", length: 120, nullable: false, unique: true },
    /** La identidad de la última versión (la traza que el bot edita deja de ser la vigente). */
    hash_ultimo: { type: "string", length: 120 },
    update_id: { type: "int" },
    turno_id: { type: "int" },
    respondido: { type: "bool", default: false },
    enviado: { type: "bool", default: true },
    reacciones: { type: "json" },
    meta_json: { type: "json" },
  },
});

export const MensajeTelegramEntity = defineEntity({
  schema: MensajeTelegramSchema,
  singular: "mensajeTelegram",
  plural: "mensajesTelegram",
  table: "telegram_mensajes",
  pageSize: 100,
  maxPageSize: 1000,
});

/** La tabla que usaba el bot antes del plugin (sólo lectura: se migra al plugin). */
export const MensajeViejoSchema = defineSchema({
  columns: {
    id: { type: "int", pk: true, autoincrement: true },
    ts: { type: "datetime", nullable: false },
    direccion: { type: "string", enum: ["in", "out"], nullable: false },
    chat_id: { type: "string", length: 80, nullable: false },
    thread_id: { type: "int", nullable: false },
    clave: { type: "string", length: 200, nullable: false },
    tema: { type: "string", length: 300 },
    usuario_id: { type: "string", length: 80 },
    usuario_nombre: { type: "string", length: 300 },
    msg_id_telegram: { type: "int" },
    tipo: { type: "string", length: 80, nullable: false },
    texto: { type: "text", nullable: false },
    meta_json: { type: "json" },
    hash: { type: "string", length: 80, nullable: false, unique: true },
    update_id: { type: "int" },
    turno_id: { type: "int" },
    respondido: { type: "bool", default: false },
    enviado: { type: "bool", default: true },
  },
});

export const MensajeViejoEntity = defineEntity({
  schema: MensajeViejoSchema,
  singular: "mensajeViejo",
  plural: "mensajesViejos",
  table: "mensajes",
  pageSize: 100,
  maxPageSize: 1000,
});

/** Un hilo del chat: su clave (`chat_id:thread_id`), su nombre, su estado, sus reglas y su perfil. */
export const HiloSchema = defineSchema({
  columns: {
    clave: { type: "string", length: 200, pk: true },
    chat_id: { type: "string", length: 80, nullable: false },
    thread_id: { type: "int", nullable: false },
    nombre: { type: "string", length: 300, nullable: false },
    creado_ts: { type: "datetime", nullable: false },
    ultimo_ts: { type: "datetime", nullable: false },
    ultimo_msg_id: { type: "int" },
    estado: { type: "string", length: 40, default: "activo" },
    reglas_json: { type: "json" },
    perfil: { type: "string", length: 160 },
    perfil_quien: { type: "string", length: 160 },
    perfil_ts: { type: "datetime" },
  },
});

export const HiloEntity = defineEntity({
  schema: HiloSchema,
  singular: "hilo",
  plural: "hilos",
  table: "hilos",
  pageSize: 100,
  maxPageSize: 1000,
});

/** Un turno del modelo: cuándo empezó y acabó, con quién, con qué modelo y si terminó bien. */
export const TurnoSchema = defineSchema({
  columns: {
    id: { type: "int", pk: true, autoincrement: true },
    ts_inicio: { type: "datetime", nullable: false },
    ts_fin: { type: "datetime" },
    clave: { type: "string", length: 200, nullable: false },
    usuario_id: { type: "string", length: 80 },
    estado: {
      type: "string",
      enum: ["en_curso", "hecho", "fallo", "interrumpido"],
      default: "en_curso",
    },
    ms: { type: "int", default: 0 },
    chars_prompt: { type: "int", default: 0 },
    chars_respuesta: { type: "int", default: 0 },
    modelo: { type: "string", length: 160 },
    error: { type: "text" },
    mensaje_id: { type: "int" },
  },
});

export const TurnoEntity = defineEntity({
  schema: TurnoSchema,
  singular: "turno",
  plural: "turnos",
  table: "turnos",
  pageSize: 100,
  maxPageSize: 1000,
});

/** Un evento: lo que pasó (una reacción, una migración, una traza del bot). */
export const EventoSchema = defineSchema({
  columns: {
    id: { type: "int", pk: true, autoincrement: true },
    ts: { type: "datetime", nullable: false },
    tipo: { type: "string", length: 100, nullable: false },
    detalle: { type: "text" },
    meta_json: { type: "json" },
  },
});

export const EventoEntity = defineEntity({
  schema: EventoSchema,
  singular: "evento",
  plural: "eventos",
  table: "eventos",
  pageSize: 100,
  maxPageSize: 1000,
});

/** El estado pequeño del bot: el cursor de getUpdates y las marcas de las migraciones. */
export const MetaSchema = defineSchema({
  columns: {
    clave: { type: "string", length: 200, pk: true },
    valor: { type: "text" },
    actualizado_ts: { type: "datetime" },
  },
});

export const MetaEntity = defineEntity({
  schema: MetaSchema,
  singular: "meta",
  plural: "metas",
  table: "meta",
  pageSize: 100,
  maxPageSize: 1000,
});
