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
export const CLIENT_CHANNELS = ["wpp", "tg", "email", "tel", "web"] as const;
/** Un canal de contacto. */
export type ClientChannel = typeof CLIENT_CHANNELS[number];
/** Zod de un canal de contacto (lo que llega por la ruta `GET clientes/por-contacto` se valida con esto). */
export const ZClientChannel = z.enum(CLIENT_CHANNELS);

/** Los tipos de contexto que se guardan por cliente. */
export const CONTEXT_TYPES = ["resumen", "embedding", "mapa", "nota"] as const;
/** Un tipo de contexto. */
export type ContextType = typeof CONTEXT_TYPES[number];

// ===================================================================================== filas (lo que devuelve la base)

/** Zod de la fila de un cliente. */
export const ZClientRow = z.strictObject({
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
export type Client = z.infer<typeof ZClientRow>;

/** Zod de la fila de un contacto de cliente. */
export const ZClientContactRow = z.strictObject({
  icontacto: z.string(),
  icliente: z.string(),
  canal: ZClientChannel,
  valor: z.string(),
  bprincipal: z.boolean(),
  bverificado: z.boolean(),
  fhcre: z.string(),
});

/** Fila de un contacto de cliente. */
export type CustomerContact = z.infer<typeof ZClientContactRow>;

/** Zod de la fila de un contexto de cliente. */
export const ZClientContextRow = z.strictObject({
  icontexto: z.string(),
  icliente: z.string(),
  tipo: z.enum(CONTEXT_TYPES),
  texto: z.string().nullable(),
  jdatos: z.unknown(),
  modelo: z.string().nullable(),
  fhcre: z.string(),
});

/** Fila de un contexto de cliente (resumen, embedding, mapa o nota). */
export type CustomerContext = z.infer<typeof ZClientContextRow>;

/** Zod de la ficha completa de un cliente. */
export const ZClientRecord = z.strictObject({
  cliente: ZClientRow,
  contactos: z.array(ZClientContactRow),
  contextos: z.array(ZClientContextRow),
});

/** La ficha completa de un cliente. */
export type ClientRecord = z.infer<typeof ZClientRecord>;

// ===================================================================================== entradas (lo que se le pide)

/** Zod del alta (o actualización por contacto) de un cliente. */
export const ZClientInput = z.strictObject({
  iapp: z.string().trim().min(1).max(40),
  nombre: z.string().trim().min(1).max(160),
  tdocumento: z.string().trim().max(20).nullable().optional(),
  documento: z.string().trim().max(40).nullable().optional(),
  jperfil: z.unknown().optional(),
  jmapa: z.unknown().optional(),
  contacto: z.strictObject({
    canal: ZClientChannel,
    valor: z.string().trim().min(1).max(160),
  }).optional(),
});
/** Datos para registrar un cliente. */
export type ClientInput = z.infer<typeof ZClientInput>;

/** Zod de la anotación de un contexto por cliente. */
export const ZContextInput = z.strictObject({
  icliente: z.string().min(1).max(64),
  tipo: z.enum(CONTEXT_TYPES),
  texto: z.string().max(100000).nullable().optional(),
  jdatos: z.unknown().optional(),
  modelo: z.string().max(80).nullable().optional(),
});
/** Datos para anotar un contexto. */
export type ContextInput = z.infer<typeof ZContextInput>;

/** La consulta de `GET clientes/por-contacto` (¿quién es el que escribe desde este contacto?). */
export type ContactQuery = { iapp: string; canal: ClientChannel; valor: string };

/** La consulta de `GET clientes/ficha` (el cliente con sus contactos y sus contextos). */
export type RecordQuery = { icliente: string };

// ===================================================================================== el contrato del plugin

/** Verbos de servidor de clientes (sin HTTP). */
export type ClientVerbs = {
  registrar(input: ClientInput): Promise<Client>;
  porContacto(iapp: string, canal: ClientChannel, value: string): Promise<Client | null>;
  ficha(icliente: string): Promise<ClientRecord | null>;
  anotarContexto(input: ContextInput): Promise<CustomerContext>;
};

// ------------------------------------------------------------------------------------- los alias @deprecated (migración de idioma, 11-dic-2026)
//
// Los nombres en español que tenía la superficie pública siguen funcionando: el 11-dic-2026 los
// nombres pasaron a inglés y estos alias dejan el nombre viejo. Se retiran en la Ola 6 (limpieza de
// alias), con aviso al autor. En código nuevo, usa el nombre en inglés.

/** @deprecated Renombrado a `CLIENT_CHANNELS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { CLIENT_CHANNELS as CANALES_CLIENTE };
/** @deprecated Renombrado a `ClientChannel` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientChannel as CanalCliente };
/** @deprecated Renombrado a `ZClientChannel` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientChannel as ZCanalCliente };
/** @deprecated Renombrado a `CONTEXT_TYPES` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { CONTEXT_TYPES as TYPES_CONTEXT };
/** @deprecated Renombrado a `ContextType` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ContextType as TypeContext };
/** @deprecated Renombrado a `ZClientRow` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientRow as ZClienteRow };
/** @deprecated Renombrado a `Client` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Client as Cliente };
/** @deprecated Renombrado a `ZClientContactRow` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientContactRow as ZContactClienteRow };
/** @deprecated Renombrado a `ZClientContextRow` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientContextRow as ZContextClienteRow };
/** @deprecated Renombrado a `ZClientRecord` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientRecord as ZFichaCliente };
/** @deprecated Renombrado a `ClientRecord` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientRecord as FichaCliente };
/** @deprecated Renombrado a `ZClientInput` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZClientInput as ZClienteInput };
/** @deprecated Renombrado a `ClientInput` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientInput as ClienteInput };
/** @deprecated Renombrado a `ContactQuery` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ContactQuery as QueryPorContact };
/** @deprecated Renombrado a `RecordQuery` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RecordQuery as QueryFicha };
/** @deprecated Renombrado a `ClientVerbs` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientVerbs as VerbosClientes };
