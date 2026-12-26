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
 */
import { z } from "zod";
import type { MensajeAtencion } from "../../src/gateway/contrato.ts";

/** Estados de un mensaje (en español). `pendiente` = saliente en cola, aún sin respuesta de Meta. */
export const STATES_WA = ["recibido", "pendiente", "enviado", "entregado", "leido", "fallido"] as const;

/** Orden de avance de un estado: uno menor nunca pisa a uno mayor (los webhooks llegan desordenados). */
export const ORDER_STATES: Record<WaState, number> = { recibido: 0, pendiente: 1, enviado: 2, entregado: 3, leido: 4, fallido: 3 };

/** Horas de la ventana de servicio de Meta (texto libre solo dentro de ella; fuera, plantillas). */
export const WINDOW_HOURS = 24;

/** Estado de un mensaje. */
export type WaState = typeof STATES_WA[number];

/** Dirección de un mensaje. */
export type WaAddress = "entrante" | "saliente";

/** Una app que atiende números: contrato (system prompt), perfil del bot y si contesta sola. */
export type WaApp = { slug: string; nombre: string; perfil: string | null; contrato: string | null; jconfig: Record<string, unknown> | null; bautorespuesta: boolean; bactivo: boolean; fhcre: string };

/**
 * Un número de WhatsApp (Phone Number ID de Meta) vinculado a una app.
 *
 * `app` es LA ASIGNACIÓN: la app (el «appid») que atiende ese número. Si es `""` (o null) el número **no tiene
 * app asignada** y lo atiende el asistente genérico. Es un dato CALIENTE: se cambia sin reiniciar nada.
 */
export type WaNumber = { iphone: string; app: string; display: string | null; nombre: string | null; tipo: "prueba" | "produccion"; bactivo: boolean; fhcre: string };

/** Un contacto (el `wa_id` del usuario de WhatsApp, E.164 sin `+`). */
export type WaContact = { id: string; waid: string; nombre: string | null; fhcre: string; fhult: string | null };

/** Una conversación de un contacto con UN número; `fhventana` = fin de la ventana de servicio de 24 h. */
export type WaConversation = { id: string; icontacto: string; iphone: string; app: string | null; estado: "abierta" | "cerrada"; fhventana: string | null; fhabierta: string; fhult: string | null };

/** Un mensaje entrante o saliente; `wamid` es el id de Meta (único: base de la idempotencia). */
export type WaMessage = { id: string; wamid: string | null; iconversacion: string; direccion: WaAddress; tipo: string; texto: string | null; estado: WaState; error: string | null; jpayload: unknown; fhcre: string; fhestado: string | null };

/** Un evento crudo del webhook (auditoría: se guarda todo lo que llega). */
export type WaEvent = { id: string; iphone: string | null; campo: string; jpayload: unknown; fhcre: string };

/**
 * UN AVISO DE ESTADO DE META (lo que dice del mensaje que mandamos: enviado, entregado, visto, fallido).
 *
 * Se guarda UNO POR AVISO (no uno por mensaje): asi cada paso tiene su hora (la de Meta) y un aviso repetido no
 * pisa al anterior. `entregado` dice si el CRM ya lo recibio.
 */
export type WaNotice = {
  id: string;
  wamid: string;
  estado: "enviado" | "entregado" | "leido" | "fallido";
  error: string | null;
  /** La hora del aviso segun Meta (no la de llegada). */
  fh: string;
  fhcre: string;
  iphone: string | null;
  /** Cuantas veces se ha intentado entregarlo al CRM. */
  intentos: number;
  /** Cuando se vuelve a intentar (la espera entre intentos). */
  espera: string;
  /** Si el CRM ya lo tiene. */
  entregado: boolean;
  /** La hora del ultimo intento. */
  fhultimo: string | null;
};

/** Un aviso de estado de Meta, tal cual llega (el estado ya traducido al espanol del CRM). */
export type WaNoticeInput = { wamid: string; estado: "enviado" | "entregado" | "leido" | "fallido"; error?: string | null | undefined; fh?: string | undefined; iphone?: string | null | undefined };

/** Alta o cambio de una app. */
export type WaAppInput = { slug: string; nombre?: string | undefined; perfil?: string | null | undefined; contrato?: string | null | undefined; jconfig?: Record<string, unknown> | null | undefined; bautorespuesta?: boolean | undefined; bactivo?: boolean | undefined };

/** Alta o cambio de un número (vincularlo a una app). */
export type WaNumberInput = { iphone: string; app: string; display?: string | null | undefined; nombre?: string | null | undefined; tipo?: "prueba" | "produccion" | undefined; bactivo?: boolean | undefined };

/**
 * EL CAMBIO DE ASIGNACIÓN (en caliente): qué app atiende un número.
 *
 * La app es siempre una app de verdad (el bot pone la genérica cuando el número se deja sin app asignada): lo
 * demás (el teléfono visible, el nombre, el tipo) solo se toca si viene en el cambio.
 */
export type WaAssignmentInput = { iphone: string; app: string; display?: string | null | undefined; nombre?: string | null | undefined; tipo?: "prueba" | "produccion" | undefined; activa?: boolean | undefined };

/** Un mensaje entrante ya extraído del webhook. `fh` = cuándo (ISO; por defecto ahora). */
export type WaIncomingInput = { iphone: string; waid: string; wamid: string; nombre?: string | null | undefined; tipo?: string | undefined; texto?: string | null | undefined; payload?: unknown; fh?: string | undefined; /** El teléfono VISIBLE del número (lo dice el webhook): se guarda si el número no lo tenía. */
  display?: string | null | undefined };

/** Resultado de registrar un entrante: `nuevo` false = repetido por un reintento de Meta (no se responde otra vez). */
export type WaIncoming = {
  nuevo: boolean;
  mensaje: WaMessage;
  conversacion: WaConversation;
  contacto: WaContact;
  app: WaApp | null;
  /** El mismo mensaje en el contrato de DER (solo en los nuevos que vienen de un webhook); `null` si no valida. */
  der?: MensajeAtencion | null;
  /** Por qué no validó (`ruta: motivo`), si `der` es `null`. */
  derError?: string | null;
};

/** Un saliente: en cola (`pendiente`), aceptado por Meta (`enviado` + `wamid`) o `fallido` con su `error`. */
export type WaOutgoingInput = { iconversacion: string; texto?: string | null | undefined; tipo?: string | undefined; wamid?: string | null | undefined; estado?: WaState | undefined; error?: string | null | undefined; payload?: unknown };

/** Un estado de Meta para un `wamid` (en inglés, como llega). */
export type WaStateInput = { wamid: string; status: string; error?: string | null | undefined; fh?: string | undefined };

/** Un turno para el modelo (historial en orden cronológico). */
export type WaTurn = { role: "user" | "assistant"; content: string; fh?: string; wamid?: string | null };

/** Lo que dejó un webhook: los entrantes nuevos (para responder), cuántos entrantes, estados y eventos hubo. */
export type WaWebhook = { nuevos: WaIncoming[]; entrantes: number; estados: number; eventos: number };

/**
 * Configuración del plugin: ventana, tamaño del historial y las apps/números que el seed deja creados.
 *
 * `appGenerica` es la app que atiende a un número SIN app asignada (la del asistente genérico). La necesita el
 * plugin para poder registrar un número nuevo (que nace sin app: lo que lo atiende es el genérico).
 */
export type WhatsappConfig = { ventanaHoras?: number | undefined; historial?: number | undefined; appGenerica?: string | undefined; apps?: WaAppInput[] | undefined; numeros?: WaNumberInput[] | undefined };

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
  /** Guarda un aviso de estado de Meta (uno por aviso: cada paso tiene su hora). */
  registerNotice(input: WaNoticeInput): Promise<WaNotice>;
  /** Los avisos de estado que el CRM todavia no tiene (los que hay que reenviarle). */
  pendingNotices(limite?: number): Promise<WaNotice[]>;
  /** Cambia el estado de un aviso de estado (entregado al CRM, intentos y espera del siguiente reintento). */
  markNotice(id: string, entregado: boolean, intentos: number, espera: string): Promise<WaNotice | null>;
  procesarWebhook(payload: unknown): Promise<WaWebhook>;
  conversaciones(iphone?: string, limite?: number): Promise<WaConversation[]>;
};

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

/** Zod de un número. */
export const ZWaNumber = z.strictObject({
  iphone: z.string().min(1).max(40).regex(/^[0-9]+$/),
  app: z.string().min(1).max(60),
  display: z.string().max(40).nullish(),
  nombre: z.string().max(120).nullish(),
  tipo: z.enum(["prueba", "produccion"]).optional(),
  bactivo: z.boolean().optional(),
});

/** Zod de un cambio de asignación (la app de un número; siempre una app de verdad). */
export const ZWaAssignment = z.strictObject({
  iphone: z.string().min(1).max(40).regex(/^[0-9]+$/),
  app: z.string().min(1).max(60),
  display: z.string().max(40).nullish(),
  nombre: z.string().max(120).nullish(),
  tipo: z.enum(["prueba", "produccion"]).optional(),
  activa: z.boolean().optional(),
});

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

/** Zod de un estado de Meta. */
export const ZWaState = z.strictObject({ wamid: z.string().min(1).max(160), status: z.string().min(1).max(40), error: z.string().max(4000).nullish(), fh: z.string().optional() });

/** Zod de un aviso de estado de Meta ya traducido (el estado en espanol del CRM). */
export const ZWaNotice = z.strictObject({
  wamid: z.string().min(1).max(160),
  estado: z.enum(["enviado", "entregado", "leido", "fallido"]),
  error: z.string().max(4000).nullish(),
  fh: z.string().optional(),
  iphone: z.string().max(40).nullish(),
});

/** Zod de la configuración. */
export const ZWhatsappConfig = z.strictObject({
  ventanaHoras: z.number().positive().max(168).optional(),
  historial: z.number().int().min(1).max(200).optional(),
  appGenerica: z.string().max(60).optional(),
  apps: z.array(ZWaApp).optional(),
  numeros: z.array(ZWaNumber).optional(),
});
