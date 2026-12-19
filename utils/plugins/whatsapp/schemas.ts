/**
 * Tipos y Zod del plugin de WhatsApp (Cloud API de Meta) del bot.
 *
 * QUÉ ES (lo observable, no el cómo): el bot atiende VARIOS números de una sola app de Meta. Cada número
 * (`phone_number_id`) pertenece a una app (su contrato, su perfil de bot y si contesta solo); cada contacto
 * (`wa_id`) tiene una conversación por número con su ventana de servicio de 24 h; cada mensaje se guarda UNA
 * sola vez (por su `wamid`: Meta reintenta los webhooks) y su estado se guarda en español, sin retroceder
 * (un `delivered` tardío no pisa un `read`).
 *
 * Este plugin es de ESTA app (ya no vive en el core): el bot es su único dueño y su base es su propia.
 *
 * CÓMO SE TIPAN LAS COSAS AQUÍ: cada forma tiene su Zod y el tipo se DERIVA (`z.infer<typeof Z…>`): las filas que
 * devuelve la base (`…Fila`), lo que se le pide al plugin (`Wa…Input`) y lo que devuelve (`WaEntrante`, `WaTurno`,
 * `WaWebhook`). Lo que llega de fuera (el webhook de Meta) se valida con `ZMetaWebhook` antes de tocarlo.
 */
import { z } from "zod";

/** Estados de un mensaje (en español). `pendiente` = saliente en cola, aún sin respuesta de Meta. */
export const STATES_WA = ["recibido", "pendiente", "enviado", "entregado", "leido", "fallido"] as const;

/** Estado de un mensaje. */
export type WaState = typeof STATES_WA[number];

/** Dirección de un mensaje. */
export type WaAddress = "entrante" | "saliente";

/** Traducción de los estados de Meta (inglés) a los de la tabla (español). Lo desconocido es `fallido`. */
export const STATES_META: Record<string, WaState> = {
  sent: "enviado",
  delivered: "entregado",
  read: "leido",
  failed: "fallido",
};

/** Orden de avance de un estado: uno menor nunca pisa a uno mayor (los webhooks llegan desordenados). */
export const ORDER_STATES: Record<WaState, number> = {
  recibido: 0,
  pendiente: 1,
  enviado: 2,
  entregado: 3,
  leido: 4,
  fallido: 3,
};

/** Horas de la ventana de servicio de Meta (texto libre solo dentro de ella; fuera, plantillas). */
export const WINDOW_HOURS = 24;

// ===================================================================================== filas (lo que devuelve la base)

/** Zod de la fila de una app. */
export const ZWaAppRow = z.strictObject({
  slug: z.string(),
  nombre: z.string(),
  perfil: z.string().nullable(),
  contrato: z.string().nullable(),
  jconfig: z.record(z.string(), z.unknown()).nullable(),
  bautorespuesta: z.boolean(),
  bactivo: z.boolean(),
  fhcre: z.string(),
});

/** Una app que atiende números: contrato (system prompt), perfil del bot y si contesta sola. */
export type WaApp = z.infer<typeof ZWaAppRow>;

/** Zod de la fila de un número. */
export const ZWaNumberRow = z.strictObject({
  iphone: z.string(),
  app: z.string(),
  display: z.string().nullable(),
  nombre: z.string().nullable(),
  tipo: z.enum(["prueba", "produccion"]),
  bactivo: z.boolean(),
  fhcre: z.string(),
});

/**
 * Un número de WhatsApp (Phone Number ID de Meta) vinculado a una app.
 *
 * `app` es LA ASIGNACIÓN: la app (el «appid») que atiende ese número. Si es `""` (o null) el número **no tiene
 * app asignada** y lo atiende el asistente genérico. Es un dato CALIENTE: se cambia sin reiniciar nada.
 */
export type WaNumber = z.infer<typeof ZWaNumberRow>;

/** Zod de la fila de un contacto. */
export const ZWaContactRow = z.strictObject({
  id: z.string(),
  waid: z.string(),
  nombre: z.string().nullable(),
  fhcre: z.string(),
  fhult: z.string().nullable(),
});

/** Un contacto (el `wa_id` del usuario de WhatsApp, E.164 sin `+`). */
export type WaContact = z.infer<typeof ZWaContactRow>;

/** Zod de la fila de una conversación. */
export const ZWaConversationRow = z.strictObject({
  id: z.string(),
  icontacto: z.string(),
  iphone: z.string(),
  app: z.string().nullable(),
  estado: z.enum(["abierta", "cerrada"]),
  fhventana: z.string().nullable(),
  fhabierta: z.string(),
  fhult: z.string().nullable(),
});

/** Una conversación de un contacto con UN número; `fhventana` = fin de la ventana de servicio de 24 h. */
export type WaConversation = z.infer<typeof ZWaConversationRow>;

/** Zod de la fila de un mensaje. */
export const ZWaMessageRow = z.strictObject({
  id: z.string(),
  wamid: z.string().nullable(),
  iconversacion: z.string(),
  direccion: z.enum(["entrante", "saliente"]),
  tipo: z.string(),
  texto: z.string().nullable(),
  estado: z.enum(STATES_WA),
  error: z.string().nullable(),
  jpayload: z.unknown(),
  fhcre: z.string(),
  fhestado: z.string().nullable(),
});

/** Un mensaje entrante o saliente; `wamid` es el id de Meta (único: base de la idempotencia). */
export type WaMessage = z.infer<typeof ZWaMessageRow>;

/** Zod de la fila de un evento. */
export const ZWaEventRow = z.strictObject({
  id: z.string(),
  iphone: z.string().nullable(),
  campo: z.string(),
  jpayload: z.unknown(),
  fhcre: z.string(),
});

/** Un evento crudo del webhook (auditoría: se guarda todo lo que llega). */
export type WaEvent = z.infer<typeof ZWaEventRow>;

// ===================================================================================== entradas (lo que se le pide)

/** Zod de una app. */
export const ZWaApp = z.strictObject({
  slug: z.string().min(1).max(60).regex(/^[a-z0-9][a-z0-9-]*$/),
  nombre: z.string().min(1).max(120).optional(),
  perfil: z.string().max(120).nullish(),
  contrato: z.string().max(60000).nullish(),
  jconfig: z.record(z.string(), z.unknown()).nullish(),
  bautorespuesta: z.boolean().optional(),
  bactivo: z.boolean().optional(),
});

/** Alta o cambio de una app. */
export type WaAppInput = z.infer<typeof ZWaApp>;

/** Zod de un número. */
export const ZWaNumber = z.strictObject({
  iphone: z.string().min(1).max(40).regex(/^[0-9]+$/),
  app: z.string().min(1).max(60),
  display: z.string().max(40).nullish(),
  nombre: z.string().max(120).nullish(),
  tipo: z.enum(["prueba", "produccion"]).optional(),
  bactivo: z.boolean().optional(),
});

/** Alta o cambio de un número (vincularlo a una app). */
export type WaNumberInput = z.infer<typeof ZWaNumber>;

/** Zod de un cambio de asignación (la app de un número; siempre una app de verdad). */
export const ZWaAssignment = z.strictObject({
  iphone: z.string().min(1).max(40).regex(/^[0-9]+$/),
  app: z.string().min(1).max(60),
  display: z.string().max(40).nullish(),
  nombre: z.string().max(120).nullish(),
  tipo: z.enum(["prueba", "produccion"]).optional(),
  activa: z.boolean().optional(),
});

/**
 * EL CAMBIO DE ASIGNACIÓN (en caliente): qué app atiende un número.
 *
 * La app es siempre una app de verdad (el bot pone la genérica cuando el número se deja sin app asignada): lo
 * demás (el teléfono visible, el nombre, el tipo) solo se toca si viene en el cambio.
 */
export type WaAssignmentInput = z.infer<typeof ZWaAssignment>;

/** Zod de un entrante. */
export const ZWaIncoming = z.strictObject({
  iphone: z.string().min(1).max(40),
  waid: z.string().min(1).max(32),
  wamid: z.string().min(1).max(160),
  nombre: z.string().max(160).nullish(),
  tipo: z.string().min(1).max(40).optional(),
  texto: z.string().max(8000).nullish(),
  payload: z.unknown().optional(),
  fh: z.string().optional(),
  /** El teléfono VISIBLE del número (lo dice el webhook: `metadata.display_phone_number`). */
  display: z.string().max(40).nullish(),
});

/** Un mensaje entrante ya extraído del webhook. `fh` = cuándo (ISO; por defecto ahora). */
export type WaIncomingInput = z.infer<typeof ZWaIncoming>;

/** Zod de un saliente. */
export const ZWaOutgoing = z.strictObject({
  iconversacion: z.string().min(1).max(40),
  texto: z.string().max(8000).nullish(),
  tipo: z.string().min(1).max(40).optional(),
  wamid: z.string().max(160).nullish(),
  estado: z.enum(STATES_WA).optional(),
  error: z.string().max(4000).nullish(),
  payload: z.unknown().optional(),
});

/** Un saliente: en cola (`pendiente`), aceptado por Meta (`enviado` + `wamid`) o `fallido` con su `error`. */
export type WaOutgoingInput = z.infer<typeof ZWaOutgoing>;

/** Zod de un estado de Meta. */
export const ZWaState = z.strictObject({
  wamid: z.string().min(1).max(160),
  status: z.string().min(1).max(40),
  error: z.string().max(4000).nullish(),
  fh: z.string().optional(),
});

/** Un estado de Meta para un `wamid` (en inglés, como llega). */
export type WaStateInput = z.infer<typeof ZWaState>;

/** Zod de la configuración. */
export const ZWhatsappConfig = z.strictObject({
  ventanaHoras: z.number().positive().max(168).optional(),
  historial: z.number().int().min(1).max(200).optional(),
  appGenerica: z.string().max(60).optional(),
  apps: z.array(ZWaApp).optional(),
  numeros: z.array(ZWaNumber).optional(),
});

/**
 * Configuración del plugin: ventana, tamaño del historial y las apps/números que el seed deja creados.
 *
 * `appGenerica` es la app que atiende a un número SIN app asignada (la del asistente genérico). La necesita el
 * plugin para poder registrar un número nuevo (que nace sin app: lo que lo atiende es el genérico).
 */
export type WhatsappConfig = z.infer<typeof ZWhatsappConfig>;

// ===================================================================================== salidas (lo que devuelve)

/** Zod del resultado de registrar un entrante. */
export const ZWaIncomingResult = z.strictObject({
  nuevo: z.boolean(),
  mensaje: ZWaMessageRow,
  conversacion: ZWaConversationRow,
  contacto: ZWaContactRow,
  app: ZWaAppRow.nullable(),
});

/** Resultado de registrar un entrante: `nuevo` false = repetido por un reintento de Meta (no se responde otra vez). */
export type WaIncoming = z.infer<typeof ZWaIncomingResult>;

/** Zod de un turno del historial. */
export const ZWaTurn = z.strictObject({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
  fh: z.string().optional(),
});

/** Un turno para el modelo (historial en orden cronológico). */
export type WaTurn = z.infer<typeof ZWaTurn>;

/** Zod de lo que dejó un webhook. */
export const ZWaWebhook = z.strictObject({
  nuevos: z.array(ZWaIncomingResult),
  entrantes: z.number(),
  estados: z.number(),
  eventos: z.number(),
});

/** Lo que dejó un webhook: los entrantes nuevos (para responder), cuántos entrantes, estados y eventos hubo. */
export type WaWebhook = z.infer<typeof ZWaWebhook>;

/** La consulta de `GET whatsapp/conversaciones` (de un número o de todos). */
export type ConversationsQuery = { iphone?: string | undefined; limite?: number | undefined };

/** La consulta de `GET whatsapp/historial` (los turnos de una conversación). */
export type QueryHistory = { iconversacion: string; max?: number | undefined };

// ===================================================================================== el webhook de Meta (frontera)

/** Un objeto de Meta con `body` (el texto de un mensaje). Lo que no se reconoce se conserva. */
export const ZMetaBody = z.looseObject({ body: z.string().nullish() });

/** Un objeto de Meta con `text` (el texto de un botón). */
export const ZMetaButton = z.looseObject({ text: z.string().nullish() });

/** La respuesta a un mensaje interactivo (botón o lista). */
export const ZMetaInteractivo = z.looseObject({
  button_reply: z.looseObject({ title: z.string().nullish() }).nullish(),
  list_reply: z.looseObject({ title: z.string().nullish() }).nullish(),
});

/** Un medio con pie de foto (imagen, vídeo o documento). */
export const ZMetaMedio = z.looseObject({ caption: z.string().nullish() });

/** Una reacción (su emoji). */
export const ZMetaReaccion = z.looseObject({ emoji: z.string().nullish() });

/** Una ubicación (su nombre, si la tiene). */
export const ZMetaUbicacion = z.looseObject({ name: z.string().nullish() });

/** Un mensaje del webhook de Meta: lo que el plugin necesita leer; el resto se conserva tal cual. */
export const ZMetaMessage = z.looseObject({
  from: z.string().nullish(),
  id: z.string().nullish(),
  type: z.string().nullish(),
  timestamp: z.union([z.string(), z.number()]).nullish(),
  text: ZMetaBody.nullish(),
  button: ZMetaButton.nullish(),
  interactive: ZMetaInteractivo.nullish(),
  image: ZMetaMedio.nullish(),
  video: ZMetaMedio.nullish(),
  document: ZMetaMedio.nullish(),
  reaction: ZMetaReaccion.nullish(),
  location: ZMetaUbicacion.nullish(),
});

/** Un mensaje del webhook de Meta, ya validado. */
export type MetaMessage = z.infer<typeof ZMetaMessage>;

/** Un contacto del webhook de Meta (`wa_id` y el nombre de su perfil). */
export const ZMetaContact = z.looseObject({
  wa_id: z.string().nullish(),
  profile: z.looseObject({ name: z.string().nullish() }).nullish(),
});

/** Un error que Meta adjunta a un estado (código, título y mensaje). */
export const ZMetaFailure = z.looseObject({
  code: z.union([z.string(), z.number()]).nullish(),
  title: z.string().nullish(),
  message: z.string().nullish(),
});

/** Un estado de Meta (`sent`, `delivered`, `read`, `failed`) para un `wamid`. */
export const ZMetaStatus = z.looseObject({
  id: z.string().nullish(),
  status: z.string().nullish(),
  timestamp: z.union([z.string(), z.number()]).nullish(),
  errors: z.array(ZMetaFailure).nullish(),
});

/** Los datos del número por el que llegó el webhook. */
export const ZMetaMetadata = z.looseObject({
  phone_number_id: z.union([z.string(), z.number()]).nullish(),
  display_phone_number: z.string().nullish(),
});

/** El `value` de un cambio del webhook: metadatos del número, contactos, mensajes y estados. */
export const ZMetaValue = z.looseObject({
  metadata: ZMetaMetadata.nullish(),
  contacts: z.array(ZMetaContact).nullish(),
  messages: z.array(ZMetaMessage).nullish(),
  statuses: z.array(ZMetaStatus).nullish(),
});

/** El `value` de un cambio del webhook, ya validado. */
export type MetaValue = z.infer<typeof ZMetaValue>;

/**
 * El webhook de Meta, tal como llega: `entry[].changes[].value`.
 *
 * TOLERANTE con lo que no se usa (lo conserva) y ESTRICTO con lo que se lee: si `entry`/`changes`/`value` no son
 * lo que Meta dice que son, `procesarWebhook` lo rechaza con un 400 en vez de guardar datos a medias.
 */
export const ZMetaWebhook = z.looseObject({
  entry: z.array(z.looseObject({
    changes: z.array(z.looseObject({
      field: z.string().nullish(),
      value: ZMetaValue.nullish(),
    })).nullish(),
  })).nullish(),
});

// ===================================================================================== el contrato del plugin

/**
 * Verbos de servidor del plugin armado (sin HTTP).
 *
 * Son el CONTRATO del plugin: lo que el bot (y sus pruebas) pueden pedirle. Lo que se puede pedir:
 * vincular una app o un número, listar los números, saber qué app atiende a un número, registrar un entrante
 * (una sola vez), abrir o reusar una conversación, guardar un saliente, actualizar el estado de un mensaje,
 * leer el historial en turnos, saber si la ventana de 24 h sigue abierta, guardar un evento crudo, procesar
 * un webhook entero y listar las últimas conversaciones.
 */
export type WhatsappVerbs = {
  vincularApp(input: WaAppInput): Promise<WaApp>;
  vincularNumero(input: WaNumberInput): Promise<WaNumber>;
  numeros(): Promise<WaNumber[]>;
  /** TODOS los números (también los desactivados): la tabla de asignación completa. */
  numerosTodos(): Promise<WaNumber[]>;
  /** La fila de un número (la asignación), esté activa o no. */
  numero(iphone: string): Promise<WaNumber | null>;
  /** La app con ese slug (la fila, esté activa o no; `null` si no existe). */
  app(slug: string): Promise<WaApp | null>;
  /** Asigna (o quita) la app de un número EN CALIENTE: no toca el resto de sus datos. */
  asignarNumero(input: WaAssignmentInput): Promise<WaNumber>;
  appDeNumero(iphone: string): Promise<WaApp | null>;
  registrarEntrante(input: WaIncomingInput): Promise<WaIncoming>;
  abrirConversacion(icontacto: string, iphone: string, incoming?: boolean, fh?: string): Promise<WaConversation>;
  guardarSaliente(input: WaOutgoingInput): Promise<WaMessage>;
  /**
   * LA TRANSCRIPCIÓN DE UNA NOTA DE VOZ: se guarda como el TEXTO del mensaje (lo que se oyó).
   *
   * POR QUÉ: el historial que ve el modelo solo lee los mensajes con texto. Sin la transcripción guardada, la
   * nota de voz no cuenta: el bot contestaría al mensaje anterior.
   */
  anotarTranscripcion(id: string, text: string): Promise<WaMessage | null>;
  actualizarEstado(input: WaStateInput): Promise<WaMessage | null>;
  historial(iconversacion: string, max?: number): Promise<WaTurn[]>;
  ventanaAbierta(iconversacion: string, fh?: string): Promise<boolean>;
  registrarEvento(field: string, payload: unknown, iphone?: string | null): Promise<WaEvent>;
  procesarWebhook(payload: unknown): Promise<WaWebhook>;
  conversaciones(iphone?: string, limite?: number): Promise<WaConversation[]>;
};

// ------------------------------------------------------------------------------------- los alias @deprecated (migración de idioma, 18-dic-2026)
//
// Los nombres en español que tenía la superficie pública siguen funcionando: el 18-dic-2026 el nombre
// pasó a inglés y este alias deja el nombre viejo. Se retira en la Ola 6 (limpieza de alias), con aviso al
// autor. En código nuevo, usa el nombre en inglés.

/** @deprecated Renombrado a `ZMetaFailure` (migración de idioma, 18-dic-2026). Se retira en la Ola 6. */
export { ZMetaFailure as ZMetaError };
