/**
 * plugins.ts — EL INIT: arma TODOS los plugins.
 *
 * Aquí se inicializan los plugins de una app, sin excepción:
 *
 * 1. **Los genéricos de la base** (los de DER, iguales en todas las apps): identidad (login y sesiones), permisos
 *    (RBAC), tiquetes (el tablero y el tiquete de negocio), mensajes (hilos sobre cualquier entidad), archivos
 *    (subizadas y caducidad), notificaciones (la campana), URLs (enlaces cortos) y errores (la bandeja de lo que falló).
 * 2. **Los transversales** (los de `utils/`): se CONSUMEN, no se reimplementan. Hoy es el canal de
 *    WhatsApp; mañana, el que venga. La app los pide por su clave y el init los monta.
 * 3. **El de la propia app**: los plugins que la app registró en su extensión (`src/extension.ts`).
 *
 * Cada plugin se registra con su **definición** (sus tipos y su JSON de esquema) y con sus **controllers**: eso es
 * lo que el punto de acceso único expone (`src/index.ts`).
 *
 * Lo que NO está aquí y por qué: catálogos de productos, textos de marketing, precios, flujos de pedido,
 * cobros de una pasarela concreta, reglas de una industria. Eso es de cada app y va en SU extensión
 * (ver `src/extension.ts`). Si algo de eso aparece aquí, es lógica de negocio en la base: no va.
 */

import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import type { Pojo } from "@Jeff-Aporta/DER/src/01-objects/pojo.ts";
import type { SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { ExtraRoute, ServerPlugin, ServerPluginDef } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import {
  archivosServer,
  erroresServer,
  identityServer,
  mensajesServer,
  notificacionesServer,
  permisosServer,
  rolesServer,
  tksServer,
  urlServer,
  VIGENCIA_JWT_DEFECTO,
} from "@Jeff-Aporta/DER/src/03-plugins/index.ts";
import { discoAlmacen } from "@Jeff-Aporta/DER/src/03-plugins/common/almacen-disco.ts";
import { registry } from "@Jeff-Aporta/DER/src/01-objects/registry.ts";
import { clientsServer } from "../utils/plugins/clients/server.ts";
import { whatsappServer } from "../utils/plugins/whatsapp/server.ts";
import { fuenteHttp, mountAdminAgents, policiesAdminAgents } from "../utils/plugins/admin-agents-view/server.ts";
import { searchSecret, ErrorConfigApp, ephemeralSecret } from "./config.ts";
import type { AdminAgentsMounted, OptionsPlugins, PluginsMontados } from "./schemas.ts";
import { ZSessionEnricher } from "./schemas.ts";

export type { OptionsPlugins, PluginsBase, PluginsMontados } from "./schemas.ts";

/** Los plugins genéricos, con el nombre de cada uno (para el log y para `/api/info`). */
export const BASE_PLUGIN_NAMES = [
  "auth",
  "permisos",
  "tiquetes",
  "mensajes",
  "archivos",
  "notificaciones",
  "urls",
  "errores",
  "roles",
  "vistas",
] as const;

/** El rol que lleva el usuario administrador de la base (lo siembra `src/semilla.ts` si no existe). */
export const ADMIN_ROLE = "admin";

/** La cookie HttpOnly de sesión (la deja el login; la leen las vistas del navegador sin `Authorization`). */
export const COOKIE_SESSION = "der_sesion";

/**
 * Los plugins TRANSVERSALES: los de `utils/`.
 *
 * La base no los reimplementa: los consume (por CDN, con el pin quemado en `deno.json`). La app los pide por su
 * clave (`extension.transversales`) y el init los monta. Si la app no pide ninguno, no se monta ninguno: una app
 * que no habla con un canal no tiene las tablas de ese canal.
 */
export const TRANSVERSAL_PLUGIN_NAMES = ["whatsapp", "clientes"] as const;

/** Los transversales que la base sabe montar: su definición (la del transversal, no una copia). */
const TRANSVERSALES: Record<string, ServerPluginDef> = {
  whatsapp: whatsappServer,
  clientes: clientsServer,
};

/**
 * Le da un nombre propio a la entidad de un transversal cuando su plural choca con el de otro plugin montado.
 *
 * DER tiene un registro GLOBAL por plural: dos entidades con el mismo plural no pueden vivir en el mismo proceso
 * (el plugin de WhatsApp declara «mensajes», como el de mensajes de la base). Aquí se le añade el sufijo del
 * transversal SOLO a la entidad que chocaba: el transversal no se reimplementa (usa su definición tal cual), pero
 * su entidad interna no pisa la de otro plugin. Como las entidades de los transversales son privadas (el plugin
 * las sirve por sus rutas, no por el CRUD), esto no cambia su contrato.
 */
function withoutCollision(def: ServerPluginDef, sufijo: string): ServerPluginDef {
  const entities = def.entities ?? {};
  const ajustadas: Record<string, (typeof entities)[string]> = {};
  for (const [key, entity] of Object.entries(entities)) {
    const pluralSuffix = entity.pluralSuffix ?? (entity.singular === entity.plural ? "s" : undefined);
    const registryKey = [entity.plural, pluralSuffix].filter(Boolean).join("/");
    const name = entity.name ?? `${def.name}.${key}`;
    if (!registry.has(registryKey) || registry.entity(registryKey).name === name) continue;
    ajustadas[key] = { ...entity, pluralSuffix: entity.pluralSuffix ?? sufijo };
  }
  if (Object.keys(ajustadas).length === 0) return def;
  return { ...def, entities: { ...entities, ...ajustadas } };
}

/**
 * Arma TODOS los plugins.
 *
 * Ninguno puede impedir el arranque: si falta un secreto se genera uno efímero y se avisa; si falta la
 * contraseña del administrador, el API arranca SIN administrador (la app lo crea cuando pueda); si la app pide un
 * transversal que la base no conoce, se avisa y se sigue.
 */
export function assemblePlugins(o: OptionsPlugins): PluginsMontados {
  const { config, env, secretos: secrets, rutas: routes } = o;

  const secretJwt = searchSecret("JWT_SECRET", env, secrets, "jwt_secret");
  const secret = secretJwt ?? ephemeralSecret();
  if (!secretJwt) {
    console.warn(
      "[muestralo-api] AVISO: sin JWT_SECRET (ni `jwt_secret` en root/secrets.json): se genera uno efímero. " +
        "Las sesiones NO sobreviven a un reinicio. Configúralo antes de producción.",
    );
  }

  const adminPassword = searchSecret("ADMIN_PASSWORD", env, secrets, "admin_password");
  const pepper = searchSecret("PEPPER", env, secrets, "pepper");
  exigirSecretOfHash({
    secretoJwt: secretJwt,
    pepper,
    siembraUsuarios: !!adminPassword || !!searchSecret("ROOT_PASSWORD", env, secrets, "root_password"),
  });
  const admin = adminPassword !== undefined && adminPassword.length >= 8
    ? { usuario: config.adminUsuario, password: adminPassword, nombre: "Administrador" }
    : undefined;
  if (adminPassword && !admin) {
    console.warn("[muestralo-api] AVISO: la contraseña del administrador tiene menos de 8 caracteres: se ignora.");
  }
  if (!admin) {
    console.warn(
      "[muestralo-api] AVISO: sin ADMIN_PASSWORD (ni `admin_password` en root/secrets.json): el API arranca sin " +
        "usuario administrador. La app puede crearlo por su cuenta.",
    );
  }

  /** El contexto que exigen los plugins de DER: el ámbito de la app hace de «empresa». */
  const contextPlugins = async (req: Request, session: SessionInfo | null | undefined) => {
    const c = await o.contexto(req, session);
    return { iusuario: c.iusuario, iempresa: c.iambito, rol: c.rol };
  };

  const auth = createServer(identityServer, {
    db: o.db,
    cfg: {
      secret: secret,
      ...(pepper ? { pepper } : {}),
      issuer: `muestralo-${config.prefijo}`,
      // 48 h (la vigencia de DER): durante 48 h no se vuelve a pedir login; `POST usuario/renovar` la extiende.
      expiresIn: VIGENCIA_JWT_DEFECTO,
      renovable: true,
      cookie: COOKIE_SESSION,
      ...(admin ? { admin } : {}),
      security: { maxAttempts: 5, windowSeconds: 900, lockSeconds: 600 },
    },
    env,
  });

  // el catalogo de acciones y los roles base los siembra la base (src/semilla.ts), no la libreria:
  // DER no quema ningun rol ni ninguna accion
  const permissions = createServer(permisosServer, {
    db: o.db,
    cfg: {},
    services: {
      contexto: async (req: Request, session: SessionInfo | null) => {
        const c = await o.contexto(req, session);
        return { iempresa: c.iambito };
      },
    },
    env,
  });

  const tickets = createServer(tksServer, {
    db: o.db,
    cfg: {},
    services: { contexto: contextPlugins },
    env,
  });

  const messages = createServer(mensajesServer, {
    db: o.db,
    cfg: {},
    env,
  });

  const files = createServer(archivosServer, {
    db: o.db,
    cfg: { secret: secret, maxMb: 30 },
    services: { almacen: discoAlmacen(`${routes.db}/archivos`, { ttlSeg: 30 * 86400 }) },
    env,
  });

  const notifications = createServer(notificacionesServer, {
    db: o.db,
    cfg: {},
    env,
  });

  const urls = createServer(urlServer, {
    db: o.db,
    cfg: { basePublica: config.basePublica },
    env,
  });

  // LA BANDEJA (sin botón): el plugin de errores de DER NO agrupa ni programa (la atención de los reportes la llevan
  // los disparadores genéricos de DER, que esta app no declara). La tabla es un buzón, no un botón: nadie se despierta
  // por un error (quien vigila la consulta).
  const errors = createServer(erroresServer, {
    db: o.db,
    cfg: { secret: secret },
    env,
  });

  // ROLES: los GLOBALES (root) y los POR APP (admn_main, usr_cli…). El catálogo es el de la config de la app; el root
  // inicial sale de SU entorno / secretos (`ROOT_INICIAL` o `root_inicial`), nunca del código.
  const rootInicial = searchSecret("ROOT_INICIAL", env, secrets, "root_inicial");
  const roles = createServer(rolesServer, {
    db: o.db,
    cfg: {
      catalogo: { globales: config.roles.globales, app: config.roles.app },
      ...(rootInicial ? { semilla: { globales: [{ iusuario: rootInicial, rol: "root" }] } } : {}),
      // seguridad DECLARATIVA del EP admin.json: id-roles decide «root global O admn_main en la app de ?app=»
      politicas: policiesAdminAgents({ rolesGlobales: ["root"], rolesApp: ["admn_main"] }),
    },
    env,
  });

  const adminAgents = assembleAdminAgents(o, roles);
  routesAdmin.set(adminAgents.vistas, adminAgents.ruta);

  const plugins: PluginsMontados = {
    auth,
    permisos: permissions,
    tiquetes: tickets,
    mensajes: messages,
    archivos: files,
    notificaciones: notifications,
    urls,
    errores: errors,
    roles,
    vistas: adminAgents.vistas,
  };

  // Los TRANSVERSALES (los de `utils/`): se montan, no se reimplementan.
  for (const key of o.transversales ?? []) {
    const def = TRANSVERSALES[key];
    if (!def) {
      console.warn(`[muestralo-api] AVISO: el plugin transversal «${key}» no lo conoce la base: se ignora.`);
      continue;
    }
    plugins[key] = createServer(withoutCollision(def, key), { db: o.db, cfg: {}, env });
  }

  // El de la PROPIA APP: los plugins que registró en su extensión.
  for (const plugin of o.pluginsApp ?? []) {
    plugins[plugin.name] = plugin;
  }

  return plugins;
}

/**
 * LA VISTA DEL AGENTE ADMINISTRADOR (componente de `utils/`): `GET /views/admin-agentes?app=<app>` y su EP
 * `GET /api/admin.json?app=<app>`, los dos con la política «root global O admn_main en esa app».
 *
 * La FUENTE de los datos es el monitor de la cola (`dsh-agentes/herramientas/monitor.mjs`, `/admin.json`), por HTTP:
 * `ADMIN_AGENTES_FUENTE` (o `admin_agentes_fuente` en secrets.json), con token opcional `ADMIN_AGENTES_TOKEN`. Se lee
 * por HTTP y no del estado en disco porque el estado vive en el nodo de la cola (y la API corre con `ProtectHome`).
 * Sin fuente configurada, el EP responde 503 (la vista carga y lo dice): nunca datos inventados.
 */
/** La ruta del EP de datos de cada plugin de vistas armado (la lee el armado del router: `rutaAdminDe`). */
const routesAdmin = new WeakMap<ServerPlugin, ExtraRoute>();

/** La ruta `GET admin.json` que acompaña al plugin de vistas montado (o ninguna). */
export function routeAdminOf(views: ServerPlugin): ExtraRoute[] {
  const route = routesAdmin.get(views);
  return route ? [route] : [];
}

export function assembleAdminAgents(o: OptionsPlugins, roles: ServerPlugin): AdminAgentsMounted {
  const url = searchSecret("ADMIN_AGENTES_FUENTE", o.env, o.secretos, "admin_agentes_fuente");
  const token = searchSecret("ADMIN_AGENTES_TOKEN", o.env, o.secretos, "admin_agentes_token");
  const names = o.config.appsAdmin ?? {};
  // Frontera: `conRoles` es una función del plugin de roles (se valida con Zod, no con un `as`).
  const withRoles = ZSessionEnricher.parse(roles["conRoles"]);
  return mountAdminAgents({
    db: o.db,
    apiBase: "/api",
    rolesGlobales: ["root"],
    rolesApp: ["admn_main"],
    enriquecer: (s: SessionInfo): Promise<SessionInfo> => withRoles.call(roles, s),
    fuente: url ? fuenteHttp(url, { token }) : null,
    nombreDeApp: (app: string): string => names[app] ?? app,
  });
}

/**
 * EL USUARIO ROOT INICIAL: si la app trae `ROOT_INICIAL` y `ROOT_PASSWORD` (entorno o `root_inicial` / `root_password`
 * en secrets.json) y ese usuario no existe, se crea (la contraseña se guarda con hash; idempotente). El rol `root` se lo
 * da la semilla del plugin de roles. Ninguno de los dos valores vive en el código.
 */
export async function seedInitialRoot(
  o: Pick<OptionsPlugins, "env" | "secretos">,
  auth: ServerPlugin,
): Promise<boolean> {
  const user = searchSecret("ROOT_INICIAL", o.env, o.secretos, "root_inicial");
  const password = searchSecret("ROOT_PASSWORD", o.env, o.secretos, "root_password");
  const users: ServerController<Pojo> | undefined = auth.controllers["usuarios"];
  if (!user || !password || !users) return false;
  if (password.length < 8) {
    console.warn("[muestralo-api] AVISO: ROOT_PASSWORD tiene menos de 8 caracteres: no se crea el root inicial.");
    return false;
  }
  if (await users.get({ iusuario: user })) return false;
  await users.post({ iusuario: user, nombre: "Root", password });
  return true;
}

/**
 * LA TRAMPA DEL PEPPER: el hash de las contraseñas de identidad usa `pepper` y, si falta, el JWT secret. Con un secreto
 * EFÍMERO, un usuario sembrado (admin o root inicial) queda con un hash que deja de valer en el siguiente reinicio.
 * Por eso, si la app va a sembrar usuarios con contraseña, exige `JWT_SECRET` (o `PEPPER`, ≥ 32) y falla AL ARRANCAR
 * con un error claro, antes de sembrar nada.
 */
export function exigirSecretOfHash(
  o: { secretoJwt: string | undefined; pepper: string | undefined; siembraUsuarios: boolean },
): void {
  if (o.pepper && o.pepper.length < 32) {
    throw new ErrorConfigApp("PEPPER (o `pepper` en root/secrets.json) debe tener al menos 32 caracteres.");
  }
  if (!o.siembraUsuarios || o.secretoJwt || o.pepper) return;
  throw new ErrorConfigApp(
    "Falta JWT_SECRET (o `jwt_secret` / `pepper` en root/secrets.json) y la app siembra usuarios con contraseña " +
      "(ADMIN_PASSWORD o ROOT_PASSWORD): con un secreto efímero sus contraseñas dejarían de valer al reiniciar. " +
      "Configura el secreto ANTES del primer arranque.",
  );
}
