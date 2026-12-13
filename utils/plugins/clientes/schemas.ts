/**
 * Tipos y Zod del plugin de CLIENTES: el DER de las personas que le compran a una app.
 *
 * Es TRANSVERSAL: toda app necesita saber quién es su cliente para atenderlo bien. Aquí vive la forma; el modelo (JSON de
 * DER) está en `index.ts` y los verbos de servidor en `server.ts`.
 *
 * Un CLIENTE (`icliente`) pertenece a una app (`iapp`) y puede tener varios CONTACTOS (un número de WhatsApp, un usuario
 * de Telegram, un correo…): el contacto es lo que permite reconocerlo cuando escribe. Cada cliente lleva su MAPA
 * (`jmapa`: sus relaciones y preferencias) y sus CONTEXTOS (resúmenes y embeddings por cliente, para el contexto global
 * del asistente). Las llaves son abiertas: no hay FK, el sistema mantiene la coherencia.
 *
 * CÓMO SE TIPAN LAS COSAS AQUÍ: cada forma tiene su Zod y el tipo se DERIVA (`z.infer<typeof Z…>`): las filas que
 * devuelve la base (`…Fila`), lo que se le pide al plugin (`ClienteInput`, `ContextoInput`) y lo que devuelve
 * (`FichaCliente`).
 */
import { z } from "zod";

/** Los canales por los que se reconoce a un cliente. */
export const CANALES_CLIENTE = ["wpp", "tg", "email", "tel", "web"] as const;
/** Un canal de contacto. */
export type CanalCliente = typeof CANALES_CLIENTE[number];
/** Zod de un canal de contacto (lo que llega por la ruta `GET clientes/por-contacto` se valida con esto). */
export const ZCanalCliente = z.enum(CANALES_CLIENTE);

/** Los tipos de contexto que se guardan por cliente. */
export const TIPOS_CONTEXTO = ["resumen", "embedding", "mapa", "nota"] as const;
/** Un tipo de contexto. */
export type TipoContexto = typeof TIPOS_CONTEXTO[number];

// ===================================================================================== filas (lo que devuelve la base)

/** Zod de la fila de un cliente. */
export const ZClienteFila = z.strictObject({
  icliente: z.string(),
  iapp: z.string(),
  nombre: z.string(),
  tdocumento: z.string().nullable(),
  documento: z.string().nullable(),
  jperfil: z.unknown(),
  jmapa: z.unknown(),
  bactivo: z.boolean(),
  fhcre: z.string(),
  fhult: z.string().nullable(),
});

/** Fila de un cliente. */
export type Cliente = z.infer<typeof ZClienteFila>;

/** Zod de la fila de un contacto de cliente. */
export const ZContactoClienteFila = z.strictObject({
  icontacto: z.string(),
  icliente: z.string(),
  canal: ZCanalCliente,
  valor: z.string(),
  bprincipal: z.boolean(),
  bverificado: z.boolean(),
  fhcre: z.string(),
});

/** Fila de un contacto de cliente. */
export type ContactoCliente = z.infer<typeof ZContactoClienteFila>;

/** Zod de la fila de un contexto de cliente. */
export const ZContextoClienteFila = z.strictObject({
  icontexto: z.string(),
  icliente: z.string(),
  tipo: z.enum(TIPOS_CONTEXTO),
  texto: z.string().nullable(),
  jdatos: z.unknown(),
  modelo: z.string().nullable(),
  fhcre: z.string(),
});

/** Fila de un contexto de cliente (resumen, embedding, mapa o nota). */
export type ContextoCliente = z.infer<typeof ZContextoClienteFila>;

/** Zod de la ficha completa de un cliente. */
export const ZFichaCliente = z.strictObject({
  cliente: ZClienteFila,
  contactos: z.array(ZContactoClienteFila),
  contextos: z.array(ZContextoClienteFila),
});

/** La ficha completa de un cliente. */
export type FichaCliente = z.infer<typeof ZFichaCliente>;

// ===================================================================================== entradas (lo que se le pide)

/** Zod del alta (o actualización por contacto) de un cliente. */
export const ZClienteInput = z.strictObject({
  iapp: z.string().trim().min(1).max(40),
  nombre: z.string().trim().min(1).max(160),
  tdocumento: z.string().trim().max(20).nullable().optional(),
  documento: z.string().trim().max(40).nullable().optional(),
  jperfil: z.unknown().optional(),
  jmapa: z.unknown().optional(),
  contacto: z.strictObject({
    canal: ZCanalCliente,
    valor: z.string().trim().min(1).max(160),
  }).optional(),
});
/** Datos para registrar un cliente. */
export type ClienteInput = z.infer<typeof ZClienteInput>;

/** Zod de la anotación de un contexto por cliente. */
export const ZContextoInput = z.strictObject({
  icliente: z.string().min(1).max(64),
  tipo: z.enum(TIPOS_CONTEXTO),
  texto: z.string().max(100000).nullable().optional(),
  jdatos: z.unknown().optional(),
  modelo: z.string().max(80).nullable().optional(),
});
/** Datos para anotar un contexto. */
export type ContextoInput = z.infer<typeof ZContextoInput>;

/** La consulta de `GET clientes/por-contacto` (¿quién es el que escribe desde este contacto?). */
export type QueryPorContacto = { iapp: string; canal: CanalCliente; valor: string };

/** La consulta de `GET clientes/ficha` (el cliente con sus contactos y sus contextos). */
export type QueryFicha = { icliente: string };

// ===================================================================================== el contrato del plugin

/** Verbos de servidor de clientes (sin HTTP). */
export type VerbosClientes = {
  registrar(input: ClienteInput): Promise<Cliente>;
  porContacto(iapp: string, canal: CanalCliente, valor: string): Promise<Cliente | null>;
  ficha(icliente: string): Promise<FichaCliente | null>;
  anotarContexto(input: ContextoInput): Promise<ContextoCliente>;
};
