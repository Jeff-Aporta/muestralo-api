/**
 * mod.ts — LA API PÚBLICA DE LA BASE.
 *
 * Lo que importa una API privada de app (`muestralo-<prefijo>-api`):
 *
 * ```ts
 * import { construirApi, type ExtensionApp } from "@jeff-aporta/muestralo-api";
 *
 * export const extension: ExtensionApp = {
 *   entidades: [MiEntidad],
 *   reglas: [{ nombre: "mi-regla", descripcion: "Qué hace" }],
 *   rutas: [{ method: "GET", path: "mi-cosa", handler: () => ({ ok: true }) }],
 * };
 * ```
 *
 * Lo que importa el proceso (`main.ts`) está en `src/config.ts`.
 *
 * La FORMA (los tipos y el JSON de esquema) está en `src/schemas.ts`; la LÓGICA de DER (los controllers del
 * servidor, la base de datos, las semillas y el catálogo) está en `src/der.ts`.
 */

// El armado del API.
export { construirApi, rutasGenericas, VERSION_BASE } from "./src/api.ts";
export type { Api, OpcionesApi, OpcionesRutas } from "./src/schemas.ts";

// La configuración: el archivo de app, el entorno, los secretos, `root/` y la carga de la app.
export {
  buscarSecreto,
  cargarApp,
  cargarArchivoApp,
  cargarExtension,
  carpetaDeApp,
  configModoBase,
  entornoActual,
  ErrorConfigApp,
  hayArchivoDeApp,
  NOMBRES_ARCHIVO_APP,
  PREFIJO_VALIDO,
  prepararRoot,
  PUERTO_POR_DEFECTO,
  rutaSecretos,
  rutaSqlite,
  rutasRoot,
  secretoEfimero,
  validarArchivoApp,
} from "./src/config.ts";
export type {
  AppCargada,
  ArchivoApp,
  ArchivoAppCrudo,
  Entorno,
  RutasRoot,
  Secretos,
  SubcarpetaRoot,
} from "./src/schemas.ts";

// El punto de extensión.
export { EXTENSION_VACIA, normalizarExtension } from "./src/extension.ts";
export type { ContextoApp, ContextoSeed, ExtensionApp, ReglaApp, RutaApp, TareaApp } from "./src/schemas.ts";

// Los plugins genéricos (el init de la base).
export { armarPlugins, NOMBRES_PLUGINS_BASE } from "./src/plugins.ts";
export type { OpcionesPlugins, PluginsBase } from "./src/schemas.ts";

// La lógica de DER: la base de datos, los controllers del servidor, las semillas y el catálogo.
export { abrirBase, catalogoDe, controllersDe, sembrar } from "./src/der.ts";

// El catálogo del sistema (sistemas, tablas, campos, relaciones y acciones).
export { SISTEMAS_BASE, SUBCARPETAS_ROOT } from "./src/schemas.ts";
export type {
  AccionDer,
  CampoDer,
  CatalogoDer,
  RelacionDer,
  SistemaDeclarado,
  SistemaDer,
  TablaDer,
} from "./src/schemas.ts";

// El servicio: la salud, las tareas y el latido.
export { arrancarLatido, crearNotificador, INTERVALO_SUPERVISOR_MS, Monitor, Supervisor } from "./src/servicio.ts";
export type { AvisoSd, EstadoSalud, EstadoTarea, Notificador, OpcionesSupervisor, Tarea } from "./src/schemas.ts";
