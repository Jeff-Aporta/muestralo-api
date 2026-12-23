/**
 * Vista admin-agentes (lado servidor): el componente que cualquier API sobre DER monta en UNA línea para servir el
 * panel del agente administrador de una app, protegido.
 *
 * QUÉ GARANTIZA (lo observable):
 * - `GET /views/admin-agentes?app=<app>`: sin sesión → 401 con la página de login (o 302 a `login`); con sesión, entra
 *   el que tenga un rol GLOBAL `root` o el rol `admn_main` EN ESA APP (403 si no). Renderiza la plantilla de
 *   iswc-ui-kit (fijada por SHA) con `app_nombre`, `app_id`, `api_base` y `titulo`.
 * - `GET <basePath>/admin.json?app=<app>`: la MISMA política (401/403); responde el JSON de ESA app validado con Zod
 *   (contrato de `iswc-ui-kit/views/schemas.ts`) y SIN la lista de los demás administradores (`apps` se descarta).
 *   Si la fuente no responde o devuelve otra forma: 502/503 con el motivo, nunca datos a medias ni de otra app.
 *
 * ```ts
 * const roles = createServer(rolesServer, { db, cfg: { politicas: politicasAdminAgentes() } });
 * const admin = montarAdminAgentes({ db, enriquecer: (s) => roles["conRoles"](s), fuente: fuenteHttp("http://127.0.0.1:4399") });
 * createRouter(ctrls, { basePath: "/api", plugins: [auth, roles, admin.vistas], routes: [admin.ruta], capacidades: { contexto: admin.contexto } });
 * ```
 */
import type { ProveedorContexto } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { contextoDesdePeticion } from "@Jeff-Aporta/DER/src/02-controllers/server/capacidades.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ExtraRoute, ExtraRouteInput, ServerCtx } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { politicaPorRoles } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/roles.ts";
import type { PoliticaRoles, RequisitoRoles } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/schemas.ts";
import { ZRolesUsuario } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/schemas.ts";
import { vistasServer } from "@Jeff-Aporta/DER/src/03-plugins/01-sistema/sis-vistas/server.ts";
import type {
  VarsTemplate,
  VistaCtx,
  VistaDef,
} from "@Jeff-Aporta/DER/src/03-plugins/01-sistema/sis-vistas/schemas.ts";
import {
  type AdminAgentsConfig,
  type AdminAgentsOptions,
  type AdminJson,
  type FetchFuente,
  type FuenteAdminAgents,
  type ReadingAdmin,
  type MontarAdminAgents,
  type MontarAdminAgentsOptions,
  type OptionsFuenteHttp,
  type TemplateAdminAgents,
  type VarsAdminAgents,
  ZAdminAgentsConfig,
  ZAdminJsonFuente,
  ZVarsAdminAgents,
} from "./schemas.ts";

export * from "./schemas.ts";

/** La plantilla de iswc-ui-kit fijada por SHA (la vista admin-agentes). */
export const TEMPLATE_ADMIN_AGENTS: TemplateAdminAgents = {
  url:
    "https://cdn.jsdelivr.net/gh/Jeff-Aporta/iswc-ui-kit@e6675216e95fb15659ff5ddabe00284bf4d56ecf/views/admin-agentes.template.html",
  sha: "e6675216e95fb15659ff5ddabe00284bf4d56ecf",
};

/** Nombre por defecto de la vista. */
export const VIEW_ADMIN_AGENTS = "admin-agentes";

/** La acción declarativa del EP de datos (la decide id-roles con `politicasAdminAgentes` en su `cfg.politicas`). */
export const ACTION_ADMIN_AGENTS = "admin-agentes.ver";

/** El requisito de roles: rol global (por defecto `root`) O rol en la app pedida (por defecto `admn_main`). */
export function adminAgentsRequirement(cfg: AdminAgentsConfig = {}): RequisitoRoles {
  return { globales: cfg.rolesGlobales ?? ["root"], app: cfg.rolesApp ?? ["admn_main"] };
}

/** Las políticas para `cfg.politicas` de id-roles: la acción del EP → su requisito de roles (seguridad declarativa). */
export function policiesAdminAgents(cfg: AdminAgentsConfig = {}): Record<string, RequisitoRoles> {
  return { [ACTION_ADMIN_AGENTS]: adminAgentsRequirement(cfg) };
}

/** La capacidad `contexto` del router: la app del ámbito sale de `?app=`. */
export function contextAdminAgents(): ProveedorContexto {
  return contextoDesdePeticion({ app: { query: "app" } });
}

/** La política: rol global (por defecto `root`) O rol en la app pedida (por defecto `admn_main`). */
export function policyAdminAgents(cfg: AdminAgentsConfig = {}): PoliticaRoles {
  return politicaPorRoles(adminAgentsRequirement(cfg));
}

/**
 * Fuente HTTP: `GET <base>/admin.json?app=<app>` (el monitor de la cola 4399 o cualquier servicio con el mismo
 * contrato). `token`, si se da, va como `Authorization: Bearer`.
 */
export function fuenteHttp(
  base: string,
  o: OptionsFuenteHttp = {},
): FuenteAdminAgents {
  const pedir: FetchFuente = o.fetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
  const raiz = base.replace(/\/+$/, "");
  return async (app: string): Promise<unknown> => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (o.token) headers["authorization"] = `Bearer ${o.token}`;
    const r = await pedir(`${raiz}/admin.json?app=${encodeURIComponent(app)}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`la fuente respondió ${r.status}`);
    const crudo: unknown = await r.json();
    return crudo;
  };
}

/** Lee y valida los datos de UNA app; descarta `apps` y rechaza los de otra app. */
export async function readAdmin(fuente: FuenteAdminAgents | null, app: string): Promise<ReadingAdmin> {
  if (!fuente) return { ok: false, status: 503, error: "La fuente de datos del administrador no está configurada" };
  let crudo: unknown;
  try {
    crudo = await fuente(app); // el await va dentro del try: un rechazo de la fuente es un 502, no un 500
  } catch (e) {
    return { ok: false, status: 502, error: `La fuente no respondió: ${e instanceof Error ? e.message : String(e)}` };
  }
  const v = ZAdminJsonFuente.safeParse(crudo);
  if (!v.success) {
    return { ok: false, status: 502, error: "La fuente devolvió una forma distinta del contrato admin.json" };
  }
  const { apps: _descartada, ...data } = v.data;
  const propios: AdminJson = { ...data, items: data.items.filter((x) => !x.app || x.app === data.app) };
  if (propios.app !== app) {
    return { ok: false, status: 502, error: `La fuente devolvió datos de otra app (${propios.app})` };
  }
  return { ok: true, datos: propios };
}

/** Respuesta JSON sin caché. */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** ¿La decisión de permisos la tomó id-roles? (su valor trae los roles; la puerta por defecto no trae nada). */
function decidioIdRoles(permission: unknown): boolean {
  if (typeof permission !== "object" || permission === null || !("roles" in permission)) return false;
  return ZRolesUsuario.safeParse(permission.roles).success;
}

/**
 * La ruta `GET admin.json?app=<app>`: seguridad DECLARATIVA (`security: { action: ACCION_ADMIN_AGENTES }`). Decide
 * id-roles con `politicasAdminAgentes` en su `cfg.politicas` y la app del ámbito de `contextoAdminAgentes()`. Si la
 * decisión no la tomó id-roles (falta la política), responde 500: cerrado por defecto, nunca abierto.
 */
export function routeAdminJson(o: AdminAgentsOptions): ExtraRoute {
  return {
    method: "GET",
    path: "admin.json",
    security: { action: ACTION_ADMIN_AGENTS },
    async handler(input: ExtraRouteInput, ctx: ServerCtx): Promise<Response> {
      if (!decidioIdRoles(ctx.state?.["permiso"])) {
        return json(500, { error: `Falta la política ${ACTION_ADMIN_AGENTS} en cfg.politicas de id-roles` });
      }
      const app = input.query.get("app") ?? "";
      if (!app) return json(400, { error: "Falta ?app=" });
      const r = await readAdmin(o.fuente, app);
      if (!r.ok) return json(r.status, { error: r.error });
      return json(200, r.datos);
    },
  };
}

/** Las variables de la plantilla para una app (validadas con Zod: una vacía es un fallo de la app). */
export function varsAdminAgents(o: AdminAgentsOptions, app: string): VarsAdminAgents {
  const name = o.nombreDeApp ? o.nombreDeApp(app) : app;
  return ZVarsAdminAgents.parse({
    app_nombre: name,
    app_id: app,
    api_base: o.apiBase ?? "/api",
    titulo: `Administrador de ${name}`,
  });
}

/** La definición de la vista protegida (para registrarla en un `sis-vistas` que ya tenga la app). */
export function viewAdminAgents(o: AdminAgentsOptions): VistaDef {
  const cfg = ZAdminAgentsConfig.parse(pick(o));
  return {
    nombre: cfg.nombre ?? VIEW_ADMIN_AGENTS,
    template: cfg.template ?? TEMPLATE_ADMIN_AGENTS,
    acceso: "protegido",
    politica: policyAdminAgents(cfg),
    vars: (ctx: VistaCtx): VarsTemplate => varsAdminAgents(o, ctx.app ?? ""),
  };
}

/**
 * EN UNA LÍNEA: el plugin `sis-vistas` con la vista registrada + la ruta del EP de datos. La app añade
 * `admin.vistas` a sus plugins y `admin.ruta` a sus rutas.
 */
export function mountAdminAgents(
  o: MontarAdminAgentsOptions,
): MontarAdminAgents {
  const cfg = ZAdminAgentsConfig.parse(pick(o));
  const views = createServer(vistasServer, {
    db: o.db,
    cfg: {
      ...(cfg.login ? { login: cfg.login } : {}),
      loginEndpoint: cfg.loginEndpoint ?? `${o.apiBase ?? "/api"}/usuarios/login`,
    },
    services: {
      enriquecer: o.enriquecer,
      vistas: [viewAdminAgents(o)],
      ...(o.fetchTemplate ? { fetch: o.fetchTemplate } : {}),
    },
  });
  return { vistas: views, ruta: routeAdminJson(o), politicas: policiesAdminAgents(cfg), contexto: contextAdminAgents() };
}

/** Lo JSON de las opciones (sin las funciones), para validarlo con Zod. */
function pick(o: AdminAgentsOptions): AdminAgentsConfig {
  const output: AdminAgentsConfig = {};
  if (o.template) output.template = o.template;
  if (o.apiBase) output.apiBase = o.apiBase;
  if (o.nombre) output.nombre = o.nombre;
  if (o.rolesGlobales) output.rolesGlobales = o.rolesGlobales;
  if (o.rolesApp) output.rolesApp = o.rolesApp;
  if (o.login) output.login = o.login;
  if (o.loginEndpoint) output.loginEndpoint = o.loginEndpoint;
  return output;
}
