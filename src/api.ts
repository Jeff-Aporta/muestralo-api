/**
 * api.ts — EL ARMADO: la base + la extensión de la app = el API.
 *
 * Aquí se junta todo:
 *
 * 1. Se calculan las rutas de `root/` y se preparan (la base de datos de la app vive en `root/db/`).
 * 2. Se abre la base (`root/db/app.sqlite`; en las pruebas, una en memoria).
 * 3. Se arman TODOS los plugins (los genéricos de DER, los transversales de `utils/` y el de la propia
 *    app: ver `src/plugins.ts`) y se montan las entidades de la app (sus controllers: ver `src/der.ts`).
 * 4. Se arma el router con las rutas genéricas de la base (`info`, `salud`, `salud/listo`, `reglas`, `catalogo`).
 * 5. Se siembran las tablas y la semilla de la app (ver `src/der.ts`).
 *
 * Los errores del server se acumulan SOLOS en la tabla de errores de DER (`ops_errores`): el `onError` del router es
 * el del plugin de errores, y las tareas que fallan también dejan su fila (ver `src/errores.ts`).
 * La tabla es un buzón: no invoca a nadie.
 *
 * Lo que la app aporta es SOLO su extensión. Si no hay extensión, el API es la base pelada: sirve, responde
 * `salud` y no tiene nada de negocio. Eso es lo que se prueba en las pruebas de humo.
 *
 * Los TIPOS están en `src/schemas.ts`; aquí solo la lógica.
 */

import { contextoAdminAgentes } from "../utils/plugins/vista-admin-agentes/server.ts";
import { createRouter } from "@Jeff-Aporta/DER/src/02-controllers/server/router.ts";
import type { ExtraRoute } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { purgarDisco } from "@Jeff-Aporta/DER/src/03-plugins/common/almacen-disco.ts";
import { onErrorRegistrando as onErrorDelPlugin } from "@Jeff-Aporta/DER/src/03-plugins/05-operacion-y-pagos/ops-errores/server.ts";
import { entornoActual, leerSecretos, prepararRoot, rutaSecretos, rutaSqlite, rutasRoot } from "./config.ts";
import { abrirBase, catalogoDe, controllersDe, sembrar } from "./der.ts";
import { falloDeSistema, registrarFallo } from "./errores.ts";
import type { ContextoApp } from "./extension.ts";
import { normalizarExtension } from "./extension.ts";
import type { PluginsMontados } from "./plugins.ts";
import { armarPlugins, rutaAdminDe, sembrarRootInicial } from "./plugins.ts";
import { crearPluginPublicControllers } from "./public-controllers.ts";
import { Monitor, Supervisor } from "./servicio.ts";
import type { Api, CatalogoDer, OpcionesApi, OpcionesRutas, RutasRoot, Tarea } from "./schemas.ts";
import { ZPluginConTareas, ZPluginConVerify, ZTareas } from "./schemas.ts";

export type { Api, OpcionesApi, OpcionesRutas } from "./schemas.ts";

/** La versión de la base (la que se publica en `/api/info`). */
export const VERSION_BASE = "0.1.0";

/**
 * Arma el API de una app.
 *
 * No lanza por falta de secretos: arranca en modo degradado y lo dice (ver `src/config.ts`).
 */
export async function construirApi(o: OpcionesApi): Promise<Api> {
  const env = o.env ?? entornoActual();
  const extension = normalizarExtension(o.extension);
  const monitor = o.monitor ?? new Monitor();

  const rutas: RutasRoot = rutasRoot(o.config.root, o.base);
  prepararRoot(rutas);
  const secretos = await leerSecretos(rutaSecretos(rutas));

  const db = o.db ?? abrirBase(rutaSqlite(rutas, "app"));

  /** Quién es la sesión, según el token. */
  const usuarioDe = async (req: Request): Promise<string> => {
    const cabecera = req.headers.get("authorization") ?? "";
    if (!cabecera.toLowerCase().startsWith("bearer ")) return "";
    try {
      // El verificador es del plugin de identidad: se valida en la frontera (es una función o no hay verificador).
      const leido = ZPluginConVerify.safeParse(plugins.auth);
      if (!leido.success) return "";
      const info = await leido.data.verify.call(plugins.auth, cabecera.slice(7).trim());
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
    if (extension.contexto) return extension.contexto(req, sesion);
    const iusuario = sesion?.id ? String(sesion.id) : await usuarioDe(req);
    return { iusuario, iambito: o.config.prefijo, rol: "" };
  };

  // El init: TODOS los plugins (los genéricos, los transversales y el de la propia app).
  const plugins: PluginsMontados = armarPlugins({
    db,
    env,
    secretos,
    config: o.config,
    rutas,
    contexto,
    transversales: extension.transversales,
    pluginsApp: extension.plugins ?? [],
  });

  /** Los plugins del plugin de errores traen sus propias tareas (la purga de lo atendido). */
  const tareasErrores = ((): Tarea[] => {
    // Frontera: lo que el plugin expone se valida con Zod (la función y las tareas que devuelve).
    const leido = ZPluginConTareas.safeParse(plugins.errores);
    if (!leido.success) return [];
    try {
      const tareas = ZTareas.safeParse(leido.data.tareas.call(plugins.errores));
      return tareas.success ? tareas.data : [];
    } catch {
      return [];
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

  const supervisor = new Supervisor({
    tareas: [...tareasBase, ...tareasApp],
    /**
     * Una tarea que falla NO tumba el API (eso lo aísla el supervisor), pero el fallo tampoco se pierde en silencio:
     * queda en la tabla de errores (la bandeja). Y la bandeja no invoca a nadie.
     */
    alTerminar(tarea, ok, error) {
      if (ok || !error) return;
      void registrarFallo(plugins, falloDeSistema("tarea", error, o.config.prefijo, { ruta: tarea.nombre }));
    },
    /**
     * El RELOJ del supervisor falló (no es una tarea: es que las tareas ya no corren). También queda en la tabla.
     */
    alFallar(error) {
      const mensaje = error instanceof Error ? error.message : String(error);
      void registrarFallo(
        plugins,
        falloDeSistema("supervisor", mensaje, o.config.prefijo, { ruta: "supervisor:revisar" }),
      );
    },
  });

  // Los controllers del servidor de las entidades de la app (listar, consultar, crear, modificar, relacionar).
  const controllers = controllersDe(extension.entidades ?? [], db);

  /** El catálogo del sistema: qué sistemas hay, qué tablas traen, cómo se relacionan y qué acciones exponen. */
  const catalogo = (): CatalogoDer =>
    catalogoDe({
      plugins,
      entidades: extension.entidades ?? [],
      pluginsApp: (extension.plugins ?? []).map((p) => p.name),
    });

  /**
   * LA BANDEJA: el `onError` del router es el del plugin de errores de DER.
   *
   * Cada fallo ≥ 500 deja su fila en la tabla `ops_errores` (con `tipo: "sistema"`, su `huella` y su contador de
   * `repeticiones`). La tabla se llena SOLA y NO invoca a nadie: la consulta quien vigila.
   */
  const registrarError = onErrorDelPlugin(plugins.errores, o.config.prefijo);

  // EL ENDPOINT ÚNICO DE LOS CONTROLLERS DE CLIENTE (`GET /api/public-controllers`): lo monta la base siempre, para
  // que un front pueda consumir los controllers de DER desde el API (sin traerse su copia). Ver `src/public-controllers.ts`.
  const publico = crearPluginPublicControllers(db);

  const router = createRouter(controllers, {
    basePath: "/api",
    cors: { origin: "*", headers: "content-type, authorization, accept" },
    exposeErrors: false,
    plugins: [...Object.values(plugins), publico],
    routes: [
      ...rutasGenericas({
        config: o.config,
        monitor,
        supervisor,
        version: VERSION_BASE,
        plugins: Object.keys(plugins),
        reglas: extension.reglas ?? [],
        catalogo,
      }),
      // El EP de datos de la vista admin-agentes (`GET /api/admin.json?app=`), con la misma política que la vista.
      ...rutaAdminDe(plugins.vistas),
      ...(extension.rutas ?? []),
    ],
    docView: { title: `${o.config.nombre} · API`, theme: "light" },
    // capacidad `contexto`: la app del ámbito sale de `?app=` (la usa la política declarativa de admin-agentes)
    capacidades: { contexto: contextoAdminAgentes() },
    async context(req: Request) {
      return { state: { iusuario: await usuarioDe(req) } };
    },
    /**
     * EL `onError` DEL PLUGIN: cada fallo ≥ 500 deja su fila en la tabla de errores (la `ops_errores` de DER), con su
     * `huella` y su contador de `repeticiones`.
     *
     * El log se queda (el log ayuda a quien mira el servicio); la tabla, además, ACUMULA: lo que se repite se cuenta.
     * Los 4xx no se registran (son del que llama, no del servidor) y la tabla NO invoca a nadie: es un buzón.
     */
    onError(error, req, info, ctx) {
      console.error(JSON.stringify({
        evento: "error_peticion",
        app: o.config.prefijo,
        mensaje: error instanceof Error ? error.message : String(error),
      }));
      registrarError(error, req, info, ctx);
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
      await sembrar({
        router,
        db,
        plugins,
        extension,
        app: { nombre: o.config.nombre, prefijo: o.config.prefijo, adminUsuario: o.config.adminUsuario },
      });
      await sembrarRootInicial({ env, secretos }, plugins.auth);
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
    catalogo,
  };

  return api;
}

/**
 * LAS RUTAS GENÉRICAS DE LA BASE.
 *
 * Son las mismas en todas las apps (por eso son de la base y no de la app):
 *
 * | Ruta                      | Qué dice                                                        | Puerta   |
 * |---------------------------|-----------------------------------------------------------------|----------|
 * | `GET info`                | Qué app es, qué versión y qué plugins trae mounted.             | pública  |
 * | `GET salud`               | Que el proceso está vivo.                                       | pública  |
 * | `GET salud/listo`         | Que el servicio ya puede recibir trabajo (503 si todavía no).   | pública  |
 * | `GET reglas`              | Las reglas de negocio que registró la app (con nombre).         | sesión   |
 * | `GET catalogo`            | El catálogo del sistema (sistemas, tablas, relaciones, acciones).| sesión  |
 * | `GET catalogo/sistemas`   | Los sistemas montados.                                          | sesión   |
 * | `GET catalogo/tablas`     | Las tablas con sus campos y sus relaciones.                     | sesión   |
 * | `GET catalogo/relaciones` | Las relaciones entre las tablas.                                | sesión   |
 * | `GET catalogo/acciones`   | Las acciones que el sistema expone.                             | sesión   |
 *
 * Las rutas de negocio de la app las registra la app (ver `src/extension.ts`).
 */
export function rutasGenericas(o: OpcionesRutas): ExtraRoute[] {
  const salud = () =>
    o.monitor.estado({
      app: { nombre: o.config.nombre, prefijo: o.config.prefijo },
      version: o.version,
      tareas: o.supervisor.estado(),
    });

  return [
    {
      method: "GET",
      path: "info",
      security: "public",
      handler: () => ({
        app: { nombre: o.config.nombre, prefijo: o.config.prefijo },
        version: o.version,
        basePath: "/api",
        plugins: o.plugins,
        reglas: o.reglas.map((r) => r.nombre),
      }),
    },
    {
      method: "GET",
      path: "salud",
      security: "public",
      handler: () => salud(),
    },
    {
      method: "GET",
      path: "salud/listo",
      security: "public",
      handler: () => {
        const estado = salud();
        return estado.listo ? estado : new Response(JSON.stringify(estado), {
          status: 503,
          headers: { "content-type": "application/json; charset=utf-8" },
        });
      },
    },
    {
      method: "GET",
      path: "reglas",
      security: "protected",
      handler: () => ({ reglas: o.reglas }),
    },
    {
      method: "GET",
      path: "catalogo",
      security: "protected",
      handler: () => o.catalogo(),
    },
    {
      method: "GET",
      path: "catalogo/sistemas",
      security: "protected",
      handler: () => ({ sistemas: o.catalogo().sistemas }),
    },
    {
      method: "GET",
      path: "catalogo/tablas",
      security: "protected",
      handler: () => ({ tablas: o.catalogo().tablas }),
    },
    {
      method: "GET",
      path: "catalogo/relaciones",
      security: "protected",
      handler: () => ({ relaciones: o.catalogo().relaciones }),
    },
    {
      method: "GET",
      path: "catalogo/acciones",
      security: "protected",
      handler: () => ({ acciones: o.catalogo().acciones }),
    },
  ];
}
