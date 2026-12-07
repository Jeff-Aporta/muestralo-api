/**
 * index.ts — EL PUNTO DE ACCESO ÚNICO.
 *
 * Todo lo que se hace con datos de una app pasa por aquí:
 *
 * 1. **El init** (`armarPlugins`): arma TODOS los plugins — los genéricos de la base, los transversales
 *    (`muestralo-api-utils`) y el de la propia app. Cada plugin queda con su definición (tipos + JSON) y sus
 *    controllers.
 * 2. **Los controllers del server**: `controllersDe` (los de las entidades de la app) y `definicionesDe` (los de
 *    todos los plugins montados, con su definición).
 * 3. **Las definiciones, de una vez**: `definicionesDe` devuelve los plugins, sus definiciones (tipos + JSON),
 *    sus controllers y el catálogo del sistema.
 *
 * Quién lo usa:
 *
 * - **La propia app**: llama a su init desde aquí (`armarPlugins`) y sigue con su API (`construirApi`).
 * - **OTRA app** que quiera interactuar: usa SOLO este index. Toma las definiciones, pide los controllers del
 *   server y hace sus acciones **por los controllers de DER**. Nunca por la base de datos: la base de datos no
 *   se expone (ni se abre) desde aquí.
 *
 * ```ts
 * // La otra app: sin tocar la base de datos, sin SQL.
 * import { definiciones } from "@jeff-aporta/muestralo-api";
 * const { controllers } = definiciones({ plugins });
 * const cosas = await controllers["app"]?.["cosas"]?.list({});
 * ```
 *
 * Lo que NO sale por aquí: la base de datos (`abrirBase` es interno), el SQL y los secretos.
 */

// ------------------------------------------------------------------------------------- el init (los plugins)

export { armarPlugins, NOMBRES_PLUGINS_BASE, NOMBRES_PLUGINS_TRANSVERSALES } from "./plugins.ts";
export type { OpcionesPlugins, PluginsBase, PluginsMontados } from "./schemas.ts";

// ------------------------------------------------------------------------------------- los controllers del server

export {
  catalogoDe,
  controllersDe,
  definicionesDe,
  definicionesDe as definiciones,
  sembrar,
  sistemaPlugin,
  validarCatalogo,
} from "./der.ts";
export type { Definiciones } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el API armado

export { construirApi, rutasGenericas, VERSION_BASE } from "./api.ts";
export type { Api, OpcionesApi, OpcionesRutas } from "./schemas.ts";

// ------------------------------------------------------------------------------------- la configuración de la app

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
} from "./config.ts";
export type {
  AppCargada,
  ArchivoApp,
  ArchivoAppCrudo,
  Entorno,
  RutasRoot,
  Secretos,
  SubcarpetaRoot,
} from "./schemas.ts";

// ------------------------------------------------------------------------------------- el punto de extensión

export { EXTENSION_VACIA, normalizarExtension } from "./extension.ts";
export type { ContextoApp, ContextoSeed, ExtensionApp, ReglaApp, RutaApp, TareaApp } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el servicio (salud, tareas, latido)

export { arrancarLatido, crearNotificador, INTERVALO_SUPERVISOR_MS, Monitor, Supervisor } from "./servicio.ts";
export type { AvisoSd, EstadoSalud, EstadoTarea, Notificador, OpcionesSupervisor, Tarea } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el catálogo del sistema

export { SISTEMAS_BASE, SUBCARPETAS_ROOT } from "./schemas.ts";
export type {
  AccionDer,
  CampoDer,
  CatalogoDer,
  RelacionDer,
  SistemaDeclarado,
  SistemaDer,
  TablaDer,
} from "./schemas.ts";

// ------------------------------------------------------------------------------------- el punto de acceso de los transversales

export { whatsappPlugin } from "@jeff-aporta/muestralo-api-utils/plugins/whatsapp/index.ts";
export { clientesPlugin } from "@jeff-aporta/muestralo-api-utils/plugins/clientes/index.ts";
export { clientesServer, crearClientes } from "@jeff-aporta/muestralo-api-utils/plugins/clientes/server.ts";
export type {
  Cliente,
  ClienteInput,
  ContactoCliente,
  ContextoCliente,
  FichaCliente,
} from "@jeff-aporta/muestralo-api-utils/plugins/clientes/schemas.ts";
export { crearWhatsapp, whatsappServer } from "@jeff-aporta/muestralo-api-utils/plugins/whatsapp/server.ts";
export type {
  WaApp,
  WaConversacion,
  WaEstado,
  WaMensaje,
  WaNumero,
  WaNumeroInput,
  WaTurno,
  WhatsappConfig,
} from "@jeff-aporta/muestralo-api-utils/plugins/whatsapp/schemas.ts";

// ------------------------------------------------------------------------------------- las herramientas de los agentes

export { herramientasDe, permitido, ZGet, ZInsert, ZUpdate } from "./herramientas.ts";
export { ZCanalHerramienta, ZPoliticaHerramientas, ZVerboHerramienta } from "./schemas.ts";
export type {
  CanalHerramienta,
  ControllersPorSistema,
  DefParaHerramientas,
  Herramientas,
  PedidoGet,
  PedidoInsert,
  PedidoUpdate,
  PoliticaHerramientas,
  Resultado,
  SesionHerramientas,
  VerboHerramienta,
} from "./schemas.ts";
