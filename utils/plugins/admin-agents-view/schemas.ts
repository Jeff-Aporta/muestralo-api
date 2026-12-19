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
export const ZVigilanteLine = z.object({ t: z.number(), nodo: z.string(), texto: z.string(), ok: z.boolean() });
export type VigilanteLine = z.infer<typeof ZVigilanteLine>;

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
  lineas: z.array(ZVigilanteLine),
  origen: z.enum(["vigilante-aux", "registro", "ninguno"]),
  despertares: z.number(),
  aviso: z.string().nullable(),
});
export type Vigilante = z.infer<typeof ZVigilante>;

/** El estado del administrador (reposo o despierto). */
export const ZAdminState = z.object({ ultimo: z.number(), enReposo: z.boolean(), minutos: z.number().nullable() });
export type AdminState = z.infer<typeof ZAdminState>;

/** Un error sin atender de la app. */
export const ZErrorWithoutServe = z.object({
  id: z.union([z.string(), z.number()]).nullable(),
  app: z.string(),
  tipo: z.string(),
  problema: z.string(),
  desde: z.number(),
  estado: z.string(),
});
export type ServeFailure = z.infer<typeof ZErrorWithoutServe>;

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
  admin: ZAdminState,
  errores: z.array(ZErrorWithoutServe),
  nota: z.string().nullable(),
  apps: z.array(z.unknown()).optional(),
});
export type AdminJsonFuente = z.infer<typeof ZAdminJsonFuente>;

/** Lo que responde el EP protegido: el de UNA app, sin la lista de los demás administradores. */
export const ZAdminJson = ZAdminJsonFuente.omit({ apps: true });
export type AdminJson = z.infer<typeof ZAdminJson>;

/** Variables de la plantilla `admin-agentes` (todas obligatorias). */
export const ZVarsAdminAgents = z.object({
  app_nombre: z.string().min(1),
  app_id: z.string().min(1),
  api_base: z.string().min(1),
  titulo: z.string().min(1),
});
export type VarsAdminAgents = z.infer<typeof ZVarsAdminAgents>;

/** De dónde salen los datos de UNA app (devuelve el JSON crudo: el componente lo valida). */
export type FuenteAdminAgents = (app: string) => Promise<unknown>;
/** El `fetch` inyectable de la fuente HTTP. */
export type FetchFuente = (url: string, init?: RequestInit) => Promise<Response>;
/** El `fetch` inyectable con el que se descarga la plantilla. */
export type FetchTemplate = (url: string) => Promise<Response>;
/** Enriquece la sesión con sus roles (el `conRoles` del plugin `id-roles`). */
export type EnriquecerSessionAdmin = (session: SessionInfo) => SessionInfo | Promise<SessionInfo>;
/** El nombre visible de una app a partir de su id. */
export type NameOfApp = (app: string) => string;
/** Las opciones de la fuente HTTP: su `token` (si lo pide) y su `fetch` (inyectable). */
export type OptionsFuenteHttp = { token?: string | undefined; fetch?: FetchFuente | undefined };

/** La plantilla fijada por SHA (CDN). */
export const ZTemplateAdminAgents = z.strictObject({
  url: z.string().regex(/^https?:\/\//),
  sha: z.string().regex(/^[0-9a-f]{7,40}$/i).optional(),
});
export type TemplateAdminAgents = z.infer<typeof ZTemplateAdminAgents>;

/** Lo JSON de la configuración del componente. */
export const ZAdminAgentsConfig = z.strictObject({
  /** La plantilla (por defecto, la de iswc-ui-kit fijada por SHA). */
  template: ZTemplateAdminAgents.optional(),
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
export type AdminAgentsConfig = z.infer<typeof ZAdminAgentsConfig>;

/** Las opciones completas: la config JSON + lo que no es JSON (fuente, enriquecedor, nombres). */
export type AdminAgentsOptions = AdminAgentsConfig & {
  /** La fuente de datos; `null` = no configurada (el EP responde 503). */
  fuente: FuenteAdminAgents | null;
  enriquecer: EnriquecerSessionAdmin;
  nombreDeApp?: NameOfApp | undefined;
  fetchTemplate?: FetchTemplate | undefined;
};

/** Lo que se le pasa a `montarAdminAgentes`: las opciones y la base donde vive la sesión. */
export type MontarAdminAgentsOptions = AdminAgentsOptions & { db: Database };

/** Lo que devuelve `montarAdminAgentes`: el plugin de vistas (con la vista registrada) y la ruta del EP de datos. */
export type MontarAdminAgents = { vistas: ServerPlugin; ruta: ExtraRoute; politicas: Record<string, RequisitoRoles>; contexto: ProveedorContexto };

/** Resultado de leer la fuente: o los datos de la app, o el motivo (status HTTP) por el que no hay. */
export type ReadingAdmin = { ok: true; datos: AdminJson } | { ok: false; status: 502 | 503; error: string };

// ------------------------------------------------------------------------------------- los alias @deprecated (migración de idioma, 18-dic-2026)
//
// Los nombres en español que tenía la superficie pública siguen funcionando: el 18-dic-2026 los nombres
// pasaron a inglés y estos alias dejan los nombres viejos. Se retiran en la Ola 6 (limpieza de alias), con
// aviso al autor. En código nuevo, usa los nombres en inglés.

/** @deprecated Renombrado a `ZErrorWithoutServe` (migración de idioma, 18-dic-2026). Se retira en la Ola 6. */
export { ZErrorWithoutServe as ZErrorSinServe };
/** @deprecated Renombrado a `ServeFailure` (migración de idioma, 18-dic-2026). Se retira en la Ola 6. */
export type { ServeFailure as ErrorSinServe };
