/**
 * plugins.ts — LOS PLUGINS GENÉRICOS (la parte transversal que la base monta siempre).
 *
 * Estos son los plugins de DER que serves a CUALQUIER app y que son IGUALES en todas: identidad (login y
 * sesiones), permisos (RBAC), tiquetes (el tablero y el tiquete de negocio), mensajes (hilos sobre cualquier
 * entidad), archivos (subidas y caducidad), notificaciones (la campana), URLs (enlaces cortos) y errores (la
 * bandeja de lo que falló).
 *
 * Lo que NO está aquí y por qué: catálogos de productos, textos de marketing, precios, flujos de pedido,
 * cobros de una pasarela concreta, reglas de una industria. Eso es de cada app y va en SU extensión
 * (ver `src/extension.ts`). Si algo de eso aparece aquí, es lógica de negocio en la base: no va.
 */

import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import {
  archivosServer,
  erroresServer,
  identityServer,
  mensajesServer,
  notificacionesServer,
  permisosServer,
  tksServer,
  urlServer,
} from "@Jeff-Aporta/DER/src/03-plugins/index.ts";
import { discoAlmacen } from "@Jeff-Aporta/DER/src/03-plugins/common/almacen-disco.ts";
import { buscarSecreto, secretoEfimero } from "./config.ts";
import type { OpcionesPlugins, PluginsBase } from "./schemas.ts";

export type { OpcionesPlugins, PluginsBase } from "./schemas.ts";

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
] as const;

/**
 * Arma los plugins genéricos.
 *
 * Ninguno puede impedir el arranque: si falta un secreto se genera uno efímero y se avisa; si falta la
 * contraseña del administrador, el API arranca SIN administrador (la app lo crea cuando pueda).
 */
export function armarPlugins(o: OpcionesPlugins): PluginsBase {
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
  const adminValido = !!adminPassword && adminPassword.length >= 8;
  if (adminPassword && !adminValido) {
    console.warn("[muestralo-api] AVISO: la contraseña del administrador tiene menos de 8 caracteres: se ignora.");
  }
  const admin = adminValido
    ? { usuario: config.adminUsuario, password: adminPassword as string, nombre: "Administrador" }
    : undefined;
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
      issuer: `muestralo-${config.prefijo}`,
      expiresIn: 12 * 3600,
      ...(admin ? { admin } : {}),
      security: { maxAttempts: 5, windowSeconds: 900, lockSeconds: 600 },
    },
    env,
  } as never);

  const permisos = createServer(permisosServer, {
    db: o.db,
    cfg: { ...(admin ? { admins: [config.adminUsuario] } : {}) },
    services: {
      contexto: async (req: Request, sesion: SessionInfo | null) => {
        const c = await o.contexto(req, sesion);
        return { iempresa: c.iambito };
      },
    },
    env,
  } as never);

  const tiquetes = createServer(tksServer, {
    db: o.db,
    cfg: {},
    services: { contexto: contextoPlugins },
    env,
  } as never);

  const mensajes = createServer(mensajesServer, {
    db: o.db,
    cfg: {},
    env,
  } as never);

  const archivos = createServer(archivosServer, {
    db: o.db,
    cfg: { secret: secreto, maxMb: 30 },
    services: { almacen: discoAlmacen(`${rutas.db}/archivos`, { ttlSeg: 30 * 86400 }) },
    env,
  } as never);

  const notificaciones = createServer(notificacionesServer, {
    db: o.db,
    cfg: {},
    env,
  } as never);

  const urls = createServer(urlServer, {
    db: o.db,
    cfg: { basePublica: config.basePublica },
    env,
  } as never);

  const errores = createServer(erroresServer, {
    db: o.db,
    cfg: { secret: secreto },
    env,
  } as never);

  return { auth, permisos, tiquetes, mensajes, archivos, notificaciones, urls, errores };
}
