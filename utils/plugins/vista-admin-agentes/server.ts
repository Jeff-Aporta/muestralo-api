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
import { politicaPorRoles } from "@Jeff-Aporta/DER/src/03-plugins/02-identity/id-roles/fns/index.ts";
import type { PoliticaRoles, RequisitoRoles } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/schemas.ts";
import { ZRolesUsuario } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/schemas.ts";
import { vistasServer } from "@Jeff-Aporta/DER/src/03-plugins/01-sistema/sis-vistas/server.ts";
import type {
  VarsTemplate,
  VistaCtx,
  VistaDef,
} from "@Jeff-Aporta/DER/src/03-plugins/01-sistema/sis-vistas/schemas.ts";
import {
  type AdminAgentesConfig,
  type AdminAgentesOpciones,
  type AdminJson,
  type FetchFuente,
  type FuenteAdminAgentes,
  type LecturaAdmin,
  type MontarAdminAgentes,
  type MontarAdminAgentesOpciones,
  type OpcionesFuenteHttp,
  type TemplateAdminAgentes,
  type VarsAdminAgentes,
  ZAdminAgentesConfig,
  ZAdminJsonFuente,
  ZVarsAdminAgentes,
} from "./schemas.ts";

export * from "./schemas.ts";

/** La plantilla de iswc-ui-kit fijada por SHA (la vista admin-agentes). */
export const PLANTILLA_ADMIN_AGENTES: TemplateAdminAgentes = {
  url:
    "https://cdn.jsdelivr.net/gh/Jeff-Aporta/iswc-ui-kit@2257d8787621ae52d32013181e65a3b1368a90a4/views/admin-agentes.template.html",
  sha: "639c61b246dce13bf2d6973ce2e7b9845da13ec0",
};

/** Nombre por defecto de la vista. */
export const VISTA_ADMIN_AGENTES = "admin-agentes";

/** La acción declarativa del EP de datos (la decide id-roles con `politicasAdminAgentes` en su `cfg.politicas`). */
export const ACCION_ADMIN_AGENTES = "admin-agentes.ver";

/** El requisito de roles: rol global (por defecto `root`) O rol en la app pedida (por defecto `admn_main`). */
export function requisitoAdminAgentes(cfg: AdminAgentesConfig = {}): RequisitoRoles {
  return { globales: cfg.rolesGlobales ?? ["root"], app: cfg.rolesApp ?? ["admn_main"] };
}

/** Las políticas para `cfg.politicas` de id-roles: la acción del EP → su requisito de roles (seguridad declarativa). */
export function politicasAdminAgentes(cfg: AdminAgentesConfig = {}): Record<string, RequisitoRoles> {
  return { [ACCION_ADMIN_AGENTES]: requisitoAdminAgentes(cfg) };
}

/** La capacidad `contexto` del router: la app del ámbito sale de `?app=`. */
export function contextoAdminAgentes(): ProveedorContexto {
  return contextoDesdePeticion({ app: { query: "app" } });
}

/** La política: rol global (por defecto `root`) O rol en la app pedida (por defecto `admn_main`). */
export function politicaAdminAgentes(cfg: AdminAgentesConfig = {}): PoliticaRoles {
  return politicaPorRoles(requisitoAdminAgentes(cfg));
}

/**
 * Fuente HTTP: `GET <base>/admin.json?app=<app>` (el monitor de la cola 4399 o cualquier servicio con el mismo
 * contrato). `token`, si se da, va como `Authorization: Bearer`.
 */
export function fuenteHttp(
  base: string,
  o: OpcionesFuenteHttp = {},
): FuenteAdminAgentes {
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
export async function leerAdmin(fuente: FuenteAdminAgentes | null, app: string): Promise<LecturaAdmin> {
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
  const { apps: _descartada, ...datos } = v.data;
  const propios: AdminJson = { ...datos, items: datos.items.filter((x) => !x.app || x.app === datos.app) };
  if (propios.app !== app) {
    return { ok: false, status: 502, error: `La fuente devolvió datos de otra app (${propios.app})` };
  }
  return { ok: true, datos: propios };
}

/** Respuesta JSON sin caché. */
function json(status: number, cuerpo: unknown): Response {
  return new Response(JSON.stringify(cuerpo), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/** ¿La decisión de permisos la tomó id-roles? (su valor trae los roles; la puerta por defecto no trae nada). */
function decidioIdRoles(permiso: unknown): boolean {
  if (typeof permiso !== "object" || permiso === null || !("roles" in permiso)) return false;
  return ZRolesUsuario.safeParse(permiso.roles).success;
}

/**
 * La ruta `GET admin.json?app=<app>`: seguridad DECLARATIVA (`security: { action: ACCION_ADMIN_AGENTES }`). Decide
 * id-roles con `politicasAdminAgentes` en su `cfg.politicas` y la app del ámbito de `contextoAdminAgentes()`. Si la
 * decisión no la tomó id-roles (falta la política), responde 500: cerrado por defecto, nunca abierto.
 */
export function rutaAdminJson(o: AdminAgentesOpciones): ExtraRoute {
  return {
    method: "GET",
    path: "admin.json",
    security: { action: ACCION_ADMIN_AGENTES },
    async handler(input: ExtraRouteInput, ctx: ServerCtx): Promise<Response> {
      if (!decidioIdRoles(ctx.state?.["permiso"])) {
        return json(500, { error: `Falta la política ${ACCION_ADMIN_AGENTES} en cfg.politicas de id-roles` });
      }
      const app = input.query.get("app") ?? "";
      if (!app) return json(400, { error: "Falta ?app=" });
      const r = await leerAdmin(o.fuente, app);
      if (!r.ok) return json(r.status, { error: r.error });
      return json(200, r.datos);
    },
  };
}

/** Las variables de la plantilla para una app (validadas con Zod: una vacía es un fallo de la app). */
export function varsAdminAgentes(o: AdminAgentesOpciones, app: string): VarsAdminAgentes {
  const nombre = o.nombreDeApp ? o.nombreDeApp(app) : app;
  return ZVarsAdminAgentes.parse({
    app_nombre: nombre,
    app_id: app,
    api_base: o.apiBase ?? "/api",
    titulo: `Administrador de ${nombre}`,
  });
}

/** La definición de la vista protegida (para registrarla en un `sis-vistas` que ya tenga la app). */
export function vistaAdminAgentes(o: AdminAgentesOpciones): VistaDef {
  const cfg = ZAdminAgentesConfig.parse(pick(o));
  return {
    nombre: cfg.nombre ?? VISTA_ADMIN_AGENTES,
    template: cfg.template ?? PLANTILLA_ADMIN_AGENTES,
    acceso: "protegido",
    politica: politicaAdminAgentes(cfg),
    vars: (ctx: VistaCtx): VarsTemplate => varsAdminAgentes(o, ctx.app ?? ""),
  };
}

/**
 * EN UNA LÍNEA: el plugin `sis-vistas` con la vista registrada + la ruta del EP de datos. La app añade
 * `admin.vistas` a sus plugins y `admin.ruta` a sus rutas.
 */
export function montarAdminAgentes(
  o: MontarAdminAgentesOpciones,
): MontarAdminAgentes {
  const cfg = ZAdminAgentesConfig.parse(pick(o));
  const vistas = createServer(vistasServer, {
    db: o.db,
    cfg: {
      ...(cfg.login ? { login: cfg.login } : {}),
      loginEndpoint: cfg.loginEndpoint ?? `${o.apiBase ?? "/api"}/usuarios/login`,
    },
    services: {
      enriquecer: o.enriquecer,
      vistas: [vistaAdminAgentes(o)],
      ...(o.fetchTemplate ? { fetch: o.fetchTemplate } : {}),
    },
  });
  return { vistas, ruta: rutaAdminJson(o), politicas: politicasAdminAgentes(cfg), contexto: contextoAdminAgentes() };
}

/** Lo JSON de las opciones (sin las funciones), para validarlo con Zod. */
function pick(o: AdminAgentesOpciones): AdminAgentesConfig {
  const salida: AdminAgentesConfig = {};
  if (o.template) salida.template = o.template;
  if (o.apiBase) salida.apiBase = o.apiBase;
  if (o.nombre) salida.nombre = o.nombre;
  if (o.rolesGlobales) salida.rolesGlobales = o.rolesGlobales;
  if (o.rolesApp) salida.rolesApp = o.rolesApp;
  if (o.login) salida.login = o.login;
  if (o.loginEndpoint) salida.loginEndpoint = o.loginEndpoint;
  return salida;
}
