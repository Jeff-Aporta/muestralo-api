/**
 * schemas.ts (vista admin-agentes) — los TIPOS y los contratos Zod del componente que monta la vista protegida del
 * agente administrador (`GET /views/admin-agentes`) y su EP de datos (`GET <basePath>/admin.json?app=<app>`).
 *
 * El contrato del JSON es el MISMO que el de `iswc-ui-kit/views/schemas.ts` (`AdminJsonSchema`), que a su vez es la
 * forma que devuelve `adminJson()` del monitor de la cola (`dsh-agentes/herramientas/admin-panel.mjs`). Aquí se copia
 * (las vistas ISWC no son un paquete Deno) y una prueba lo compara con la plantilla.
 */
import { z } from "zod";
import type { ProveedorContexto, SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { RequisitoRoles } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/schemas.ts";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import type { ExtraRoute, ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";

/** Un elemento del chat del administrador (48 h). */
export const ZAdminItem = z.object({
  t: z.number(),
  k: z.enum(["dice", "accion", "evidencia"]),
  x: z.string(),
  app: z.string(),
});
export type AdminItem = z.infer<typeof ZAdminItem>;

/** Una pasada del vigilante. */
export const ZVigilanteLinea = z.object({ t: z.number(), nodo: z.string(), texto: z.string(), ok: z.boolean() });
export type VigilanteLinea = z.infer<typeof ZVigilanteLinea>;

/** El estado del vigilante de la app. */
export const ZVigilante = z.object({
  app: z.string(),
  ultimo: z.number(),
  ventanaMs: z.number(),
  ventanaMin: z.number(),
  hallazgos: z.number(),
  escalon: z.number(),
  proxima: z.number(),
  retrasada: z.boolean(),
  faltanMs: z.number(),
  faltanMin: z.number().nullable(),
  progreso: z.number(),
  ventanaProximaMs: z.number(),
  ventanaProximaMin: z.number(),
  ventanaSube: z.boolean(),
  pendiente: z.boolean(),
  lineas: z.array(ZVigilanteLinea),
  origen: z.enum(["vigilante-aux", "registro", "ninguno"]),
  despertares: z.number(),
  aviso: z.string().nullable(),
});
export type Vigilante = z.infer<typeof ZVigilante>;

/** El estado del administrador (reposo o despierto). */
export const ZAdminEstado = z.object({ ultimo: z.number(), enReposo: z.boolean(), minutos: z.number().nullable() });
export type AdminEstado = z.infer<typeof ZAdminEstado>;

/** Un error sin atender de la app. */
export const ZErrorSinAtender = z.object({
  id: z.union([z.string(), z.number()]).nullable(),
  app: z.string(),
  tipo: z.string(),
  problema: z.string(),
  desde: z.number(),
  estado: z.string(),
});
export type ErrorSinAtender = z.infer<typeof ZErrorSinAtender>;

/** Lo que llega de la fuente (el monitor): acepta `apps` (la lista de TODOS los admins) para descartarla. */
export const ZAdminJsonFuente = z.object({
  app: z.string(),
  etiqueta: z.string(),
  nodo: z.string(),
  encargo: z.string(),
  activo: z.boolean(),
  existe: z.boolean(),
  aviso: z.string().nullable(),
  items: z.array(ZAdminItem),
  vigilante: ZVigilante,
  admin: ZAdminEstado,
  errores: z.array(ZErrorSinAtender),
  nota: z.string().nullable(),
  apps: z.array(z.unknown()).optional(),
});
export type AdminJsonFuente = z.infer<typeof ZAdminJsonFuente>;

/** Lo que responde el EP protegido: el de UNA app, sin la lista de los demás administradores. */
export const ZAdminJson = ZAdminJsonFuente.omit({ apps: true });
export type AdminJson = z.infer<typeof ZAdminJson>;

/** Variables de la plantilla `admin-agentes` (todas obligatorias). */
export const ZVarsAdminAgentes = z.object({
  app_nombre: z.string().min(1),
  app_id: z.string().min(1),
  api_base: z.string().min(1),
  titulo: z.string().min(1),
});
export type VarsAdminAgentes = z.infer<typeof ZVarsAdminAgentes>;

/** De dónde salen los datos de UNA app (devuelve el JSON crudo: el componente lo valida). */
export type FuenteAdminAgentes = (app: string) => Promise<unknown>;
/** El `fetch` inyectable de la fuente HTTP. */
export type FetchFuente = (url: string, init?: RequestInit) => Promise<Response>;
/** El `fetch` inyectable con el que se descarga la plantilla. */
export type FetchPlantilla = (url: string) => Promise<Response>;
/** Enriquece la sesión con sus roles (el `conRoles` del plugin `id-roles`). */
export type EnriquecerSesionAdmin = (sesion: SessionInfo) => SessionInfo | Promise<SessionInfo>;
/** El nombre visible de una app a partir de su id. */
export type NombreDeApp = (app: string) => string;
/** Las opciones de la fuente HTTP: su `token` (si lo pide) y su `fetch` (inyectable). */
export type OpcionesFuenteHttp = { token?: string | undefined; fetch?: FetchFuente | undefined };

/** La plantilla fijada por SHA (CDN). */
export const ZTemplateAdminAgentes = z.strictObject({
  url: z.string().regex(/^https?:\/\//),
  sha: z.string().regex(/^[0-9a-f]{7,40}$/i).optional(),
});
export type TemplateAdminAgentes = z.infer<typeof ZTemplateAdminAgentes>;

/** Lo JSON de la configuración del componente. */
export const ZAdminAgentesConfig = z.strictObject({
  /** La plantilla (por defecto, la de iswc-ui-kit fijada por SHA). */
  template: ZTemplateAdminAgentes.optional(),
  /** La base de la API vista desde el navegador (por defecto `/api`). */
  apiBase: z.string().min(1).optional(),
  /** Nombre de la vista (por defecto `admin-agentes`). */
  nombre: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,79}$/).optional(),
  /** Roles que entran: globales (por defecto `root`) y por app (por defecto `admn_main`). */
  rolesGlobales: z.array(z.string().min(1)).optional(),
  rolesApp: z.array(z.string().min(1)).optional(),
  /** URL a la que redirige la vista sin sesión (si falta, página de login genérica 401). */
  login: z.string().min(1).optional(),
  /** El POST de la página de login genérica. */
  loginEndpoint: z.string().min(1).optional(),
});
export type AdminAgentesConfig = z.infer<typeof ZAdminAgentesConfig>;

/** Las opciones completas: la config JSON + lo que no es JSON (fuente, enriquecedor, nombres). */
export type AdminAgentesOpciones = AdminAgentesConfig & {
  /** La fuente de datos; `null` = no configurada (el EP responde 503). */
  fuente: FuenteAdminAgentes | null;
  enriquecer: EnriquecerSesionAdmin;
  nombreDeApp?: NombreDeApp | undefined;
  fetchTemplate?: FetchPlantilla | undefined;
};

/** Lo que se le pasa a `montarAdminAgentes`: las opciones y la base donde vive la sesión. */
export type MontarAdminAgentesOpciones = AdminAgentesOpciones & { db: Database };

/** Lo que devuelve `montarAdminAgentes`: el plugin de vistas (con la vista registrada) y la ruta del EP de datos. */
export type MontarAdminAgentes = { vistas: ServerPlugin; ruta: ExtraRoute; politicas: Record<string, RequisitoRoles>; contexto: ProveedorContexto };

/** Resultado de leer la fuente: o los datos de la app, o el motivo (status HTTP) por el que no hay. */
export type LecturaAdmin = { ok: true; datos: AdminJson } | { ok: false; status: 502 | 503; error: string };
