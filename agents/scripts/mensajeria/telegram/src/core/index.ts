/**
 * LA SUPERFICIE PÚBLICA DEL BOT DE TELEGRAM (lo general).
 *
 * Este repo es el bot de Telegram COMPARTIDO: recibe, decide, guarda y responde. Lo que aquí se
 * exporta es lo que cualquier despliegue (cada app) necesita; la lógica de cada app no vive aquí.
 */
export { cargarConfig, listaNumeros, nodoActual, resumenConfig } from "./config.ts";
export type { Config, Modo, Nodo } from "./config.ts";
export { crearRegistro, resolverApp } from "../moderation/registry.ts";
export type { AppRegistro, ServicioRegistro, VinculoRegistro } from "../moderation/registry.ts";
export { interpretar } from "../chat/interpretation.ts";
export type { Decision, MensajeInterpretable, ReglasHilo } from "../chat/interpretation.ts";
export {
  confirmarDescarte,
  huellaDeCarpeta,
  mensajesQueAnuncian,
  normaliza,
  palabrasClave,
  preguntaDeConfirmacion,
  prepararDescarte,
  puntuar,
  resolverDescarte,
  sha256De,
  tamano,
} from "../moderation/discards.ts";
export type { ElementoDescarte, Huella, MotivoDescarte, PlanDescarte, ResolucionDescarte } from "../moderation/discards.ts";
export { anotarEnLedger, claveDestino, leerLedger, mandarA, slug, yaEnviadoEn } from "../channel/send-to-thread.ts";
export type { EntradaLedger, Envio, ResultadoEnvio } from "../channel/send-to-thread.ts";
export { crearCliente, ErrorTelegram, redactarUrl } from "../channel/telegram-api.ts";
export type { ClienteTelegram, Destino, Fichero } from "../channel/telegram-api.ts";
export { crearLog, log, logError } from "./log.ts";
// El motor (recepción → interpretación → respuesta).
export { crearMotor } from "../agent/bot.ts";
export type { Motor, OpcionesMotor, ResultadoAtendido } from "../agent/bot.ts";
// La llamada al modelo (el perfil de DSH que contesta).
export { preguntarDsh } from "../agent/model.ts";
export type { OpcionesModelo, ResultadoModelo } from "../agent/model.ts";
// La BD del chat (DER) y su conector.
export { ChatDatabase } from "../chat/chat-db.ts";
export type { EntradaChat, FilaNormalizada, SalidaChat } from "../chat/chat-db.ts";
export { arrancarRespaldo, conectarBdChat, resolverBdChat, rutasBdChat } from "./db-connect.ts";
export type { RutasBdChat } from "./db-connect.ts";
// La retención de 8 h (qué se purga y qué no).
export { MARCA_CONSERVAR, planPurgaChat, VENTANA_HORAS } from "../moderation/retention.ts";
export type { DatosPurga, PlanPurga } from "../moderation/retention.ts";
// El camino rápido y su tabla (src/atajos.ts + datos/atajos.json).
export { atajo, nombreRol, sinQuien, tablaAtajos } from "../chat/shortcuts.ts";
export type { AtajoResuelto, PatronAtajo } from "../chat/shortcuts.ts";
// Los hilos y los temas (la clave chat:tema, los autorizados, el modo cliente).
export { autorizado, claveHilo, esCliente, grupoActivo, hiloDe, nombreTema, registrarTema } from "../chat/threads.ts";
export type { Hilo, Tema } from "../chat/threads.ts";
// Las citas (el autor responde a un mensaje anterior).
export { bloqueDeCita, extraerCita } from "../moderation/citations.ts";
export type { Cita } from "../moderation/citations.ts";
// La recepción (normalizar un update de Telegram).
export { huellaMensaje, normalizarUpdate, RegistroHuellas } from "../channel/reception.ts";
export type { MensajeRecibido, Recepcion, TemaNuevo } from "../channel/reception.ts";
