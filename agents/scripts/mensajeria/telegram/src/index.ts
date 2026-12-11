/**
 * LA SUPERFICIE PÚBLICA DEL BOT DE TELEGRAM (lo general).
 *
 * Este repo es el bot de Telegram COMPARTIDO: recibe, decide, guarda y responde. Lo que aquí se
 * exporta es lo que cualquier despliegue (cada app) necesita; la lógica de cada app no vive aquí.
 */
export { cargarConfig, listaNumeros, nodoActual, resumenConfig } from "./config.ts";
export type { Config, Modo, Nodo } from "./config.ts";
export { crearRegistro, resolverApp } from "./registro.ts";
export type { AppRegistro, ServicioRegistro, VinculoRegistro } from "./registro.ts";
export { interpretar } from "./interpretacion.ts";
export type { Decision, MensajeInterpretable, ReglasHilo } from "./interpretacion.ts";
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
} from "./descartes.ts";
export type { ElementoDescarte, Huella, MotivoDescarte, PlanDescarte, ResolucionDescarte } from "./descartes.ts";
export { anotarEnLedger, claveDestino, leerLedger, mandarA, slug, yaEnviadoEn } from "./mandar-a-tema.ts";
export type { EntradaLedger, Envio, ResultadoEnvio } from "./mandar-a-tema.ts";
export { crearCliente, ErrorTelegram, redactarUrl } from "./api-telegram.ts";
export type { ClienteTelegram, Destino, Fichero } from "./api-telegram.ts";
export { crearLog, log, logError } from "./log.ts";
// El motor (recepción → interpretación → respuesta).
export { crearMotor } from "./bot.ts";
export type { Motor, OpcionesMotor, ResultadoAtendido } from "./bot.ts";
// La llamada al modelo (el perfil de DSH que contesta).
export { preguntarDsh } from "./modelo.ts";
export type { OpcionesModelo, ResultadoModelo } from "./modelo.ts";
// La BD del chat (DER) y su conector.
export { ChatDatabase } from "./chat-db.ts";
export type { EntradaChat, FilaNormalizada, SalidaChat } from "./chat-db.ts";
export { arrancarRespaldo, conectarBdChat, resolverBdChat, rutasBdChat } from "./bd-conectar.ts";
export type { RutasBdChat } from "./bd-conectar.ts";
// La retención de 8 h (qué se purga y qué no).
export { MARCA_CONSERVAR, planPurgaChat, VENTANA_HORAS } from "./retencion.ts";
export type { DatosPurga, PlanPurga } from "./retencion.ts";
// El camino rápido y su tabla (src/atajos.ts + datos/atajos.json).
export { atajo, nombreRol, sinQuien, tablaAtajos } from "./atajos.ts";
export type { AtajoResuelto, PatronAtajo } from "./atajos.ts";
// Los hilos y los temas (la clave chat:tema, los autorizados, el modo cliente).
export { autorizado, claveHilo, esCliente, grupoActivo, hiloDe, nombreTema, registrarTema } from "./hilos.ts";
export type { Hilo, Tema } from "./hilos.ts";
// Las citas (el autor responde a un mensaje anterior).
export { bloqueDeCita, extraerCita } from "./citas.ts";
export type { Cita } from "./citas.ts";
// La recepción (normalizar un update de Telegram).
export { huellaMensaje, normalizarUpdate, RegistroHuellas } from "./recepcion.ts";
export type { MensajeRecibido, Recepcion, TemaNuevo } from "./recepcion.ts";
