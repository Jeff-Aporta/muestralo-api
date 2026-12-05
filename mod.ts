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
 * Lo que importa el proceso (`main.ts`) está en `src/cargar.ts`.
 */

// El armado del API.
export { construirApi, VERSION_BASE } from "./src/api.ts";
export type { Api, OpcionesApi } from "./src/api.ts";

// El archivo de app.
export {
  cargarArchivoApp,
  ErrorConfigApp,
  NOMBRES_ARCHIVO_APP,
  PREFIJO_VALIDO,
  PUERTO_POR_DEFECTO,
  validarArchivoApp,
} from "./src/config.ts";
export type { ArchivoApp, ArchivoAppCrudo } from "./src/config.ts";

// El punto de extensión.
export { EXTENSION_VACIA, normalizarExtension } from "./src/extension.ts";
export type { ContextoApp, ContextoSeed, ExtensionApp, ReglaApp, RutaApp, TareaApp } from "./src/extension.ts";

// La convención root/.
export { prepararRoot, rutaSecretos, rutaSqlite, rutasRoot, SUBCARPETAS_ROOT } from "./src/root.ts";
export type { RutasRoot, SubcarpetaRoot } from "./src/root.ts";

// El entorno y los secretos.
export { buscarSecreto, entornoActual, leerSecretos, secretoEfimero } from "./src/entorno.ts";
export type { Entorno, Secretos } from "./src/entorno.ts";

// Los plugins genéricos.
export { armarPlugins, NOMBRES_PLUGINS_BASE } from "./src/plugins.ts";
export type { OpcionesPlugins, PluginsBase } from "./src/plugins.ts";

// La salud.
export { Monitor } from "./src/salud.ts";
export type { EstadoSalud, EstadoTarea } from "./src/salud.ts";

// El worker.
export { INTERVALO_SUPERVISOR_MS, Supervisor } from "./src/worker.ts";
export type { OpcionesSupervisor, Tarea } from "./src/worker.ts";

// La carga de la app (archivo + extensión).
export { cargarApp, cargarExtension, carpetaDeApp, configModoBase, hayArchivoDeApp } from "./src/cargar.ts";
export type { AppCargada } from "./src/cargar.ts";
