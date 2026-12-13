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
import { clientesServer } from "../utils/plugins/clientes/server.ts";
import { whatsappServer } from "../utils/plugins/whatsapp/server.ts";
import { fuenteHttp, montarAdminAgentes, politicasAdminAgentes } from "../utils/plugins/vista-admin-agentes/server.ts";
import { buscarSecreto, ErrorConfigApp, secretoEfimero } from "./config.ts";
import type { AdminAgentesMontado, OpcionesPlugins, PluginsMontados } from "./schemas.ts";
import { ZEnriquecedorSesion } from "./schemas.ts";

export type { OpcionesPlugins, PluginsBase, PluginsMontados } from "./schemas.ts";

/** Los plugins genéricos, con el nombre de cada uno (para el log y para `/api/info`). */
export const NOMBRES_PLUGINS_BASE = [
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
export const ROL_ADMIN = "admin";

/** La cookie HttpOnly de sesión (la deja el login; la leen las vistas del navegador sin `Authorization`). */
export const COOKIE_SESION = "der_sesion";

/**
 * Los plugins TRANSVERSALES: los de `utils/`.
 *
 * La base no los reimplementa: los consume (por CDN, con el pin quemado en `deno.json`). La app los pide por su
 * clave (`extension.transversales`) y el init los monta. Si la app no pide ninguno, no se monta ninguno: una app
 * que no habla con un canal no tiene las tablas de ese canal.
 */
export const NOMBRES_PLUGINS_TRANSVERSALES = ["whatsapp", "clientes"] as const;

/** Los transversales que la base sabe montar: su definición (la del transversal, no una copia). */
const TRANSVERSALES: Record<string, ServerPluginDef> = {
  whatsapp: whatsappServer,
  clientes: clientesServer,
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
function sinChoque(def: ServerPluginDef, sufijo: string): ServerPluginDef {
  const entidades = def.entities ?? {};
  const ajustadas: Record<string, (typeof entidades)[string]> = {};
  for (const [clave, entidad] of Object.entries(entidades)) {
    const pluralSuffix = entidad.pluralSuffix ?? (entidad.singular === entidad.plural ? "s" : undefined);
    const claveRegistro = [entidad.plural, pluralSuffix].filter(Boolean).join("/");
    const nombre = entidad.name ?? `${def.name}.${clave}`;
    if (!registry.has(claveRegistro) || registry.entity(claveRegistro).name === nombre) continue;
    ajustadas[clave] = { ...entidad, pluralSuffix: entidad.pluralSuffix ?? sufijo };
  }
  if (Object.keys(ajustadas).length === 0) return def;
  return { ...def, entities: { ...entidades, ...ajustadas } };
}

/**
 * Arma TODOS los plugins.
 *
 * Ninguno puede impedir el arranque: si falta un secreto se genera uno efímero y se avisa; si falta la
 * contraseña del administrador, el API arranca SIN administrador (la app lo crea cuando pueda); si la app pide un
 * transversal que la base no conoce, se avisa y se sigue.
 */
export function armarPlugins(o: OpcionesPlugins): PluginsMontados {
  const { config, env, secretos, rutas } = o;

  const secretoJwt = buscarSecreto("JWT_SECRET", env, secretos, "jwt_secret");
  const secreto = secretoJwt ?? secretoEfimero();
  if (!secretoJwt) {
    console.warn(
      "[muestralo-api] AVISO: sin JWT_SECRET (ni `jwt_secret` en root/secrets.json): se genera uno efímero. " +
        "Las sesiones NO sobreviven a un reinicio. Configúralo antes de producción.",
    );
  }

  const adminPassword = buscarSecreto("ADMIN_PASSWORD", env, secretos, "admin_password");
  const pepper = buscarSecreto("PEPPER", env, secretos, "pepper");
  exigirSecretoDeHash({
    secretoJwt,
    pepper,
    siembraUsuarios: !!adminPassword || !!buscarSecreto("ROOT_PASSWORD", env, secretos, "root_password"),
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
  const contextoPlugins = async (req: Request, sesion: SessionInfo | null | undefined) => {
    const c = await o.contexto(req, sesion);
    return { iusuario: c.iusuario, iempresa: c.iambito, rol: c.rol };
  };

  const auth = createServer(identityServer, {
    db: o.db,
    cfg: {
      secret: secreto,
      ...(pepper ? { pepper } : {}),
      issuer: `muestralo-${config.prefijo}`,
      // 48 h (la vigencia de DER): durante 48 h no se vuelve a pedir login; `POST usuario/renovar` la extiende.
      expiresIn: VIGENCIA_JWT_DEFECTO,
      renovable: true,
      cookie: COOKIE_SESION,
      ...(admin ? { admin } : {}),
      security: { maxAttempts: 5, windowSeconds: 900, lockSeconds: 600 },
    },
    env,
  });

  // el catalogo de acciones y los roles base los siembra la base (src/semilla.ts), no la libreria:
  // DER no quema ningun rol ni ninguna accion
  const permisos = createServer(permisosServer, {
    db: o.db,
    cfg: {},
    services: {
      contexto: async (req: Request, sesion: SessionInfo | null) => {
        const c = await o.contexto(req, sesion);
        return { iempresa: c.iambito };
      },
    },
    env,
  });

  const tiquetes = createServer(tksServer, {
    db: o.db,
    cfg: {},
    services: { contexto: contextoPlugins },
    env,
  });

  const mensajes = createServer(mensajesServer, {
    db: o.db,
    cfg: {},
    env,
  });

  const archivos = createServer(archivosServer, {
    db: o.db,
    cfg: { secret: secreto, maxMb: 30 },
    services: { almacen: discoAlmacen(`${rutas.db}/archivos`, { ttlSeg: 30 * 86400 }) },
    env,
  });

  const notificaciones = createServer(notificacionesServer, {
    db: o.db,
    cfg: {},
    env,
  });

  const urls = createServer(urlServer, {
    db: o.db,
    cfg: { basePublica: config.basePublica },
    env,
  });

  // LA BANDEJA (sin botón): el plugin de errores de DER trae un disparador que lanza el comando de agentes cuando
  // se acumulan N errores, pero SOLO corre si la app lo declara. Esta app NO lo declara: la tabla es un buzón, no un
  // botón. Nadie se despierta por un error (quien vigila la consulta).
  const errores = createServer(erroresServer, {
    db: o.db,
    cfg: { secret: secreto },
    env,
  });

  // ROLES: los GLOBALES (root) y los POR APP (admn_main, usr_cli…). El catálogo es el de la config de la app; el root
  // inicial sale de SU entorno / secretos (`ROOT_INICIAL` o `root_inicial`), nunca del código.
  const rootInicial = buscarSecreto("ROOT_INICIAL", env, secretos, "root_inicial");
  const roles = createServer(rolesServer, {
    db: o.db,
    cfg: {
      catalogo: { globales: config.roles.globales, app: config.roles.app },
      ...(rootInicial ? { semilla: { globales: [{ iusuario: rootInicial, rol: "root" }] } } : {}),
      // seguridad DECLARATIVA del EP admin.json: id-roles decide «root global O admn_main en la app de ?app=»
      politicas: politicasAdminAgentes({ rolesGlobales: ["root"], rolesApp: ["admn_main"] }),
    },
    env,
  });

  const adminAgentes = armarAdminAgentes(o, roles);
  rutasAdmin.set(adminAgentes.vistas, adminAgentes.ruta);

  const plugins: PluginsMontados = {
    auth,
    permisos,
    tiquetes,
    mensajes,
    archivos,
    notificaciones,
    urls,
    errores,
    roles,
    vistas: adminAgentes.vistas,
  };

  // Los TRANSVERSALES (los de `utils/`): se montan, no se reimplementan.
  for (const clave of o.transversales ?? []) {
    const def = TRANSVERSALES[clave];
    if (!def) {
      console.warn(`[muestralo-api] AVISO: el plugin transversal «${clave}» no lo conoce la base: se ignora.`);
      continue;
    }
    plugins[clave] = createServer(sinChoque(def, clave), { db: o.db, cfg: {}, env });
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
const rutasAdmin = new WeakMap<ServerPlugin, ExtraRoute>();

/** La ruta `GET admin.json` que acompaña al plugin de vistas montado (o ninguna). */
export function rutaAdminDe(vistas: ServerPlugin): ExtraRoute[] {
  const ruta = rutasAdmin.get(vistas);
  return ruta ? [ruta] : [];
}

export function armarAdminAgentes(o: OpcionesPlugins, roles: ServerPlugin): AdminAgentesMontado {
  const url = buscarSecreto("ADMIN_AGENTES_FUENTE", o.env, o.secretos, "admin_agentes_fuente");
  const token = buscarSecreto("ADMIN_AGENTES_TOKEN", o.env, o.secretos, "admin_agentes_token");
  const nombres = o.config.appsAdmin ?? {};
  // Frontera: `conRoles` es una función del plugin de roles (se valida con Zod, no con un `as`).
  const conRoles = ZEnriquecedorSesion.parse(roles["conRoles"]);
  return montarAdminAgentes({
    db: o.db,
    apiBase: "/api",
    rolesGlobales: ["root"],
    rolesApp: ["admn_main"],
    enriquecer: (s: SessionInfo): Promise<SessionInfo> => conRoles.call(roles, s),
    fuente: url ? fuenteHttp(url, { token }) : null,
    nombreDeApp: (app: string): string => nombres[app] ?? app,
  });
}

/**
 * EL USUARIO ROOT INICIAL: si la app trae `ROOT_INICIAL` y `ROOT_PASSWORD` (entorno o `root_inicial` / `root_password`
 * en secrets.json) y ese usuario no existe, se crea (la contraseña se guarda con hash; idempotente). El rol `root` se lo
 * da la semilla del plugin de roles. Ninguno de los dos valores vive en el código.
 */
export async function sembrarRootInicial(
  o: Pick<OpcionesPlugins, "env" | "secretos">,
  auth: ServerPlugin,
): Promise<boolean> {
  const usuario = buscarSecreto("ROOT_INICIAL", o.env, o.secretos, "root_inicial");
  const password = buscarSecreto("ROOT_PASSWORD", o.env, o.secretos, "root_password");
  const usuarios: ServerController<Pojo> | undefined = auth.controllers["usuarios"];
  if (!usuario || !password || !usuarios) return false;
  if (password.length < 8) {
    console.warn("[muestralo-api] AVISO: ROOT_PASSWORD tiene menos de 8 caracteres: no se crea el root inicial.");
    return false;
  }
  if (await usuarios.get({ iusuario: usuario })) return false;
  await usuarios.post({ iusuario: usuario, nombre: "Root", password });
  return true;
}

/**
 * LA TRAMPA DEL PEPPER: el hash de las contraseñas de identidad usa `pepper` y, si falta, el JWT secret. Con un secreto
 * EFÍMERO, un usuario sembrado (admin o root inicial) queda con un hash que deja de valer en el siguiente reinicio.
 * Por eso, si la app va a sembrar usuarios con contraseña, exige `JWT_SECRET` (o `PEPPER`, ≥ 32) y falla AL ARRANCAR
 * con un error claro, antes de sembrar nada.
 */
export function exigirSecretoDeHash(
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
