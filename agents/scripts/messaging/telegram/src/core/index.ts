/**
 * LA SUPERFICIE PÚBLICA DEL BOT DE TELEGRAM (lo general).
 *
 * Este repo es el bot de Telegram COMPARTIDO: recibe, decide, guarda y responde. Lo que aquí se
 * exporta es lo que cualquier despliegue (cada app) necesita; la lógica de cada app no vive aquí.
 */
export { loadConfig, listNumbers, nodoCurrent, summaryConfig } from "./config.ts";
export type { Config, Mode, Nodo } from "./config.ts";
export { createRegistry, resolveApp } from "../moderation/registry.ts";
export type { AppRegistro, ServiceRegistro, VinculoRegistro } from "../moderation/registry.ts";
export { interpret } from "../chat/interpretation.ts";
export type { Decision, MessageInterpretable, RulesThread } from "../chat/interpretation.ts";
export {
  confirmarDescarte,
  fingerprintOfFolder,
  messagesQueAnuncian,
  normaliza,
  wordsKey,
  questionOfConfirmacion,
  prepareDescarte,
  puntuar,
  resolveDescarte,
  sha256Of,
  size,
} from "../moderation/discards.ts";
export type { ElementDescarte, Huella, ReasonDescarte, PlanDescarte, ResolutionDescarte } from "../moderation/discards.ts";
export { anotarEnLedger, keyDestino, readLedger, mandarA, slug, yaSentEn } from "../channel/send-to-thread.ts";
export type { InputLedger, Dispatch, DispatchResult } from "../channel/send-to-thread.ts";
export { createClient, TelegramFailure, redactarUrl } from "../channel/telegram-api.ts";
export type { ClienteTelegram, Destino, Fichero } from "../channel/telegram-api.ts";
export { createLog, log, logFailure } from "./log.ts";
// El motor (recepción → interpretación → respuesta).
export { createMotor } from "../agent/bot.ts";
export type { Motor, OptionsMotor, HandledResult } from "../agent/bot.ts";
// La llamada al modelo (el perfil de DSH que contesta).
export { askDsh } from "../agent/model.ts";
export type { OptionsModelo, ModelResult } from "../agent/model.ts";
// La BD del chat (DER) y su conector.
export { ChatDatabase } from "../chat/chat-db.ts";
export type { InputChat, RowNormalizada, OutputChat } from "../chat/chat-db.ts";
export { startBackup, conectarBdChat, resolveBdChat, routesBdChat } from "./db-connect.ts";
export type { RoutesBdChat } from "./db-connect.ts";
// La retención de 8 h (qué se purga y qué no).
export { BRAND_CONSERVAR, planPurgeChat, WINDOW_HOURS } from "../moderation/retention.ts";
export type { DataPurge, PlanPurge } from "../moderation/retention.ts";
// El camino rápido y su tabla (src/shortcuts.ts + datos/shortcuts.json).
export { shortcut, roleName, withoutWho, tableShortcuts } from "../chat/shortcuts.ts";
export type { ShortcutResolved, PatronShortcut } from "../chat/shortcuts.ts";
// Los hilos y los temas (la clave chat:tema, los autorizados, el modo cliente).
export { autorizado, keyThread, isClient, groupActive, threadOf, nameTopic, registrarTopic } from "../chat/threads.ts";
export type { Thread, Topic } from "../chat/threads.ts";
// Las citas (el autor responde a un mensaje anterior).
export { bloqueOfCitation, extraerCitation } from "../moderation/citations.ts";
export type { Citation } from "../moderation/citations.ts";
// La recepción (normalizar un update de Telegram).
export { huellaMessage, normalizeUpdate, FingerprintRegistry } from "../channel/reception.ts";
export type { MessageReceived, Recepcion, TopicNew } from "../channel/reception.ts";
