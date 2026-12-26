/**
 * EL CONTRATO DEL MENSAJE (el de DER, sin copiarlo): `ZContenido`, `ZMensajeNuevo`, `ZMensaje`, `ZEventoMensaje`,
 * `ZCapacidades`, `CAPACIDADES`, `ajustarA`, `contenidoDe` y `estadoDeEntregas`.
 *
 * Se consume por CDN desde `dist/contrato/` de DER con el SHA del alias `@Jeff-Aporta/contrato-mensaje/` (declarado en
 * el `deno.json` del bot y en `agents/scripts/messaging/PINES.json`). El módulo publicado lleva su propio Zod: no se
 * mezcla con el que usa el resto del bot. Aquí NO se define ningún tipo de mensaje: se re-exporta el de DER.
 */
// @ts-types="@Jeff-Aporta/contrato-mensaje/mensaje.d.ts"
export {
  ajustarA,
  CAPACIDADES,
  contenidoDe,
  entregasVigentes,
  estadoDeEntregas,
  tieneContenido,
  tipoDe,
  VERSION_MENSAJE,
  ZCapacidades,
  ZContenido,
  ZEntrega,
  ZEventoMensaje,
  ZMensaje,
  ZMensajeNuevo,
  ZPropuesta,
} from "@Jeff-Aporta/contrato-mensaje/mensaje.js";
export type {
  Capacidades,
  CanalAtencion,
  Contenido,
  Entrega,
  EventoMensaje,
  FaltaContenido,
  MensajeAtencion,
  MensajeNuevo,
  Propuesta,
} from "@Jeff-Aporta/contrato-mensaje/mensaje.d.ts";
