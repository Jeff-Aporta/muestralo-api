/**
 * api.ts — EL ARMADO: la base + la extensión de la app = el API.
 *
 * Aquí se junta todo:
 *
 * 1. Se calculan las rutas de `root/` y se preparan (la base de datos de la app vive en `root/db/`).
 * 2. Se abre la base (`root/db/app.sqlite`; en las pruebas, una en memoria).
 * 3. Se arman los plugins GENÉRICOS de DER (identidad, permisos, tiquetes, mensajes, archivos, notificaciones,
 *    URLs y errores).
 * 4. Se montan las entidades de la app (sus controllers) y sus rutas de negocio.
 * 5. Se arma el router con las rutas genéricas de la base (`info`, `salud`, `salud/listo`, `reglas`).
 * 6. Se siembran las tablas y la semilla de la app.
 *
 * Lo que la app aporta es SOLO su extensión. Si no hay extensión, el API es la base pelada: sirve, responde
 * `salud` y no tiene nada de negocio. Eso es lo que se prueba en las pruebas de humo.
 */

import { createRouter } from "@Jeff-Aporta/DER/src/02-controllers/server/router.ts";
import type { Router } from "@Jeff-Aporta/DER/src/02-controllers/server/router.ts";
import { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import type { SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { purgarDisco } from "@Jeff-Aporta/DER/src/03-plugins/common/almacen-disco.ts";
import type { ArchivoApp } from "./config.ts";
import type { Entorno } from "./entorno.ts";
import { entornoActual, leerSecretos } from "./entorno.ts";
import type { ContextoApp, ExtensionApp } from "./extension.ts";
import { normalizarExtension } from "./extension.ts";
import type { PluginsBase } from "./plugins.ts";
import { armarPlugins, NOMBRES_PLUGINS_BASE } from "./plugins.ts";
import type { RutasRoot } from "./root.ts";
import { prepararRoot, rutaSecretos, rutaSqlite, rutasRoot } from "./root.ts";
import { rutasGenericas } from "./rutas.ts";
import { Monitor } from "./salud.ts";
import type { EstadoSalud } from "./salud.ts";
import type { Tarea } from "./worker.ts";
import { Supervisor } from "./worker.ts";

/** La versión de la base (la que se publica en `/api/info`). */
export const VERSION_BASE = "0.1.0";

/** Las opciones para armar el API. */
export type OpcionesApi = {
  /** La configuración de la app (el archivo de app). */
  config: ArchivoApp;
  /** El punto de extensión de la app (opcional). */
  extension?: ExtensionApp;
  /** La base de datos (si no se pasa, se abre `root/db/app.sqlite`). */
  db?: Database;
  /** El entorno del proceso (si no se pasa, se lee del proceso). */
  env?: Entorno;
  /** La carpeta desde la que se resuelve un `root/` relativo (la raíz del repo de la API de la app). */
  base?: string;
  /** El monitor de salud (si no se pasa, se crea uno). */
  monitor?: Monitor;
};

/** El API armado: lo que el proceso sirve y lo que el worker corre. */
export type Api = {
  /** La configuración de la app. */
  config: ArchivoApp;
  /** Las rutas de `root/`. */
  rutas: RutasRoot;
  /** La base de datos de la app. */
  db: Database;
  /** El router (el que se sirve). */
  router: Router;
  /** Los plugins genéricos. */
  plugins: PluginsBase;
  /** La extensión de la app (la que registró). */
  extension: ExtensionApp;
  /** El monitor de salud. */
  monitor: Monitor;
  /** El supervisor de tareas. */
  supervisor: Supervisor;
  /** Siembra las tablas y la semilla de la app. */
  seed(): Promise<void>;
  /** Las tareas que el worker corre (las de la base y las de la app). */
  tareas(): Tarea[];
  /** El estado de salud. */
  salud(): EstadoSalud;
};

/**
 * Arma el API de una app.
 *
 * No lanza por falta de secretos: arranca en modo degradado y lo dice (ver `src/entorno.ts`).
 */
export async function construirApi(o: OpcionesApi): Promise<Api> {
  const env = o.env ?? entornoActual();
  const extension = normalizarExtension(o.extension);
  const monitor = o.monitor ?? new Monitor();

  const rutas = rutasRoot(o.config.root, o.base);
  prepararRoot(rutas);
  const secretos = await leerSecretos(rutaSecretos(rutas));

  const db = o.db ?? sqliteDatabase(rutaSqlite(rutas, "app"));

  /** Quién es la sesión, según el token. */
  const usuarioDe = async (req: Request): Promise<string> => {
    const cabecera = req.headers.get("authorization") ?? "";
    if (!cabecera.toLowerCase().startsWith("bearer ")) return "";
    try {
      const verificar = (plugins.auth as unknown as { verify(t: string): Promise<{ id?: string } | null> }).verify;
      const info = await verificar(cabecera.slice(7).trim());
      return info?.id ? String(info.id) : "";
    } catch {
      return "";
    }
  };

  /**
   * El contexto de la app: quién es la sesión y en qué ámbito actúa. Sin extensión, un solo ámbito (el de la
   * app) y el usuario de la sesión.
   */
  const contexto = async (req: Request, sesion: SessionInfo | null | undefined): Promise<ContextoApp> => {
    if (extension.contexto) return await extension.contexto(req, sesion);
    const iusuario = sesion?.id ? String(sesion.id) : await usuarioDe(req);
    return { iusuario, iambito: o.config.prefijo, rol: "" };
  };

  const plugins = armarPlugins({ db, env, secretos, config: o.config, rutas, contexto });

  /** Los plugins del plugin de errores traen sus propias tareas (la purga de lo atendido). */
  const tareasErrores = (() => {
    const fn = (plugins.errores as unknown as { tareas?: () => Tarea[] }).tareas;
    if (typeof fn !== "function") return [] as Tarea[];
    try {
      return fn.call(plugins.errores) as Tarea[];
    } catch {
      return [] as Tarea[];
    }
  })();

  const tareasBase: Tarea[] = [
    {
      nombre: "salud:latido",
      cron: "*/1 * * * *",
      handler: () => undefined,
    },
    {
      nombre: "archivos:purgar-vencidos",
      cron: "17 4 * * *",
      handler: async () => await purgarDisco(`${rutas.db}/archivos`, { ttlSeg: 30 * 86400 }),
    },
    ...tareasErrores,
  ];

  const tareasApp: Tarea[] = (extension.tareas ?? []).map((t) => ({
    nombre: t.nombre,
    cron: t.cron,
    handler: async () => await t.handler(),
  }));

  const supervisor = new Supervisor({ tareas: [...tareasBase, ...tareasApp] });

  const controllers = (extension.entidades ?? []).map((entidad) =>
    new ServerController(entidad, { db }) as ServerController<any>
  );

  const router = createRouter(controllers, {
    basePath: "/api",
    cors: { origin: "*", headers: "content-type, authorization, accept" },
    exposeErrors: false,
    plugins: [...Object.values(plugins), ...(extension.plugins ?? [])],
    routes: [
      ...rutasGenericas({
        config: o.config,
        monitor,
        supervisor,
        version: VERSION_BASE,
        plugins: [...NOMBRES_PLUGINS_BASE, ...(extension.plugins ?? []).map((p) => p.name)],
        reglas: extension.reglas ?? [],
      }),
      ...(extension.rutas ?? []),
    ],
    docView: { title: `${o.config.nombre} · API`, theme: "light" },
    async context(req: Request) {
      return { state: { iusuario: await usuarioDe(req) } };
    },
    onError(error: unknown) {
      console.error(JSON.stringify({
        evento: "error_peticion",
        app: o.config.prefijo,
        mensaje: error instanceof Error ? error.message : String(error),
      }));
    },
  });

  const api: Api = {
    config: o.config,
    rutas,
    db,
    router,
    plugins,
    extension,
    monitor,
    supervisor,
    async seed() {
      await router.seed();
      await extension.seed?.({ db, plugins, app: { nombre: o.config.nombre, prefijo: o.config.prefijo } });
      monitor.marcarListo();
    },
    tareas() {
      return [...tareasBase, ...tareasApp];
    },
    salud() {
      return monitor.estado({
        app: { nombre: o.config.nombre, prefijo: o.config.prefijo },
        version: VERSION_BASE,
        tareas: supervisor.estado(),
      });
    },
  };

  return api;
}
