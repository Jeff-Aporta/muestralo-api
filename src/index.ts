/**
 * index.ts — EL PUNTO DE ACCESO ÚNICO.
 *
 * Todo lo que se hace con datos de una app pasa por aquí:
 *
 * 1. **El init** (`armarPlugins`): arma TODOS los plugins — los genéricos de la base, los transversales
 *    (los de `utils/`) y el de la propia app. Cada plugin queda con su definición (tipos + JSON) y sus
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

export { assemblePlugins, BASE_PLUGIN_NAMES, TRANSVERSAL_PLUGIN_NAMES } from "./plugins.ts";
export type { OptionsPlugins, PluginsBase, PluginsMontados } from "./schemas.ts";

// ------------------------------------------------------------------------------------- los controllers del server

export {
  catalogOf,
  controllersOf,
  definitionsOf,
  definitionsOf as definitions,
  seed,
  systemPlugin,
  validateCatalog,
} from "./der.ts";
export type { Definitions } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el API armado

export { buildApi, genericRoutes, VERSION_BASE } from "./api.ts";
export type { Api, OptionsApi, RouteOptions } from "./schemas.ts";

// ------------------------------------------------------------------------------------- la configuración de la app

export {
  searchSecret,
  loadApp,
  loadAppFile,
  loadExtension,
  appFolder,
  baseModeConfig,
  currentEnvironment,
  ErrorConfigApp,
  hasAppFile,
  APP_FILE_NAMES,
  VALID_PREFIX,
  prepareRoot,
  PUERTO_POR_DEFECTO,
  secretsPath,
  sqlitePath,
  rootPaths,
  ephemeralSecret,
  validateAppFile,
} from "./config.ts";
export type {
  AppLoaded,
  AppFile,
  RawAppFile,
  Environment,
  RootPaths,
  Secrets,
  RootSubfolder,
} from "./schemas.ts";

// ------------------------------------------------------------------------------------- el punto de extensión

export { EXTENSION_EMPTY, normalizeExtension } from "./extension.ts";
export type { ContextApp, ContextSeed, ExtensionApp, RuleApp, AppRoot, TaskApp } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el servicio (salud, tareas, latido)

export { startHeartbeat, createNotifier, INTERVAL_SUPERVISOR_MS, Monitor, Supervisor } from "./service.ts";
export type { SdNotice, StateHealth, StateTask, Notifier, OptionsSupervisor, Task } from "./schemas.ts";

// ------------------------------------------------------------------------------------- el catálogo del sistema

export { SYSTEMS_BASE, ROOT_SUBFOLDERS } from "./schemas.ts";
export type {
  ActionDer,
  FieldDer,
  CatalogDer,
  RelationDer,
  SystemDeclared,
  SystemDer,
  TableDer,
} from "./schemas.ts";

// ------------------------------------------------------------------------------------- el punto de acceso de los transversales

export { whatsappPlugin } from "../utils/plugins/whatsapp/index.ts";
export { clientsPlugin } from "../utils/plugins/clients/index.ts";
export { clientsServer, createClients } from "../utils/plugins/clients/server.ts";
export type {
  Client,
  ClientInput,
  CustomerContact,
  CustomerContext,
  ClientRecord,
} from "../utils/plugins/clients/schemas.ts";
export { createWhatsapp, whatsappServer } from "../utils/plugins/whatsapp/server.ts";
export type {
  WaApp,
  WaConversation,
  WaState,
  WaMessage,
  WaNumber,
  WaNumberInput,
  WaTurn,
  WhatsappConfig,
} from "../utils/plugins/whatsapp/schemas.ts";

// ------------------------------------------------------------------------------------- las herramientas de los agentes

export { toolsOf, allowed, ZGet, ZInsert, ZUpdate } from "./tools.ts";
export { ZToolChannel, ZToolsPolicy, ZToolVerb } from "./schemas.ts";
export type {
  ToolChannel,
  ControllersBySystem,
  DefForTools,
  Tools,
  OrderGet,
  OrderInsert,
  OrderUpdate,
  ToolsPolicy,
  Result,
  ToolsSession,
  ToolVerb,
} from "./schemas.ts";

// ------------------------------------------------------------------------------------- los alias @deprecated (migración de idioma, 11-dic-2026)
//
// Los nombres en español que tenía la superficie pública siguen funcionando: el 11-dic-2026 los
// nombres pasaron a inglés y estos alias dejan el nombre viejo. Se retiran en la Ola 6 (limpieza de
// alias), con aviso al autor. En código nuevo, usa el nombre en inglés.

/** @deprecated Renombrado a `BASE_PLUGIN_NAMES` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { BASE_PLUGIN_NAMES as NOMBRES_PLUGINS_BASE } from "./plugins.ts";
/** @deprecated Renombrado a `TRANSVERSAL_PLUGIN_NAMES` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { TRANSVERSAL_PLUGIN_NAMES as NOMBRES_PLUGINS_TRANSVERSALES } from "./plugins.ts";
/** @deprecated Renombrado a `OptionsPlugins` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OptionsPlugins as OpcionesPlugins } from "./schemas.ts";
/** @deprecated Renombrado a `catalogOf` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { catalogOf as catalogoDe } from "./der.ts";
/** @deprecated Renombrado a `controllersOf` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { controllersOf as controllersDe } from "./der.ts";
/** @deprecated Renombrado a `definitionsOf` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { definitionsOf as definicionesDe } from "./der.ts";
/** @deprecated Renombrado a `definitions` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { definitionsOf as definiciones } from "./der.ts";
/** @deprecated Renombrado a `systemPlugin` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { systemPlugin as sistemaPlugin } from "./der.ts";
/** @deprecated Renombrado a `Definitions` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Definitions as Definiciones } from "./schemas.ts";
/** @deprecated Renombrado a `buildApi` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { buildApi as construirApi } from "./api.ts";
/** @deprecated Renombrado a `genericRoutes` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { genericRoutes as rutasGenericas } from "./api.ts";
/** @deprecated Renombrado a `OptionsApi` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OptionsApi as OpcionesApi } from "./schemas.ts";
/** @deprecated Renombrado a `RouteOptions` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RouteOptions as OpcionesRutas } from "./schemas.ts";
/** @deprecated Renombrado a `searchSecret` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { searchSecret as buscarSecreto } from "./config.ts";
/** @deprecated Renombrado a `loadApp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { loadApp as cargarApp } from "./config.ts";
/** @deprecated Renombrado a `loadAppFile` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { loadAppFile as cargarArchivoApp } from "./config.ts";
/** @deprecated Renombrado a `loadExtension` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { loadExtension as cargarExtension } from "./config.ts";
/** @deprecated Renombrado a `appFolder` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { appFolder as carpetaDeApp } from "./config.ts";
/** @deprecated Renombrado a `baseModeConfig` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { baseModeConfig as configModoBase } from "./config.ts";
/** @deprecated Renombrado a `currentEnvironment` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { currentEnvironment as entornoActual } from "./config.ts";
/** @deprecated Renombrado a `hasAppFile` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { hasAppFile as hayArchivoDeApp } from "./config.ts";
/** @deprecated Renombrado a `APP_FILE_NAMES` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { APP_FILE_NAMES as NOMBRES_ARCHIVO_APP } from "./config.ts";
/** @deprecated Renombrado a `PREFIX_VALIDO` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { VALID_PREFIX as PREFIJO_VALIDO } from "./config.ts";
/** @deprecated Renombrado a `prepareRoot` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { prepareRoot as prepararRoot } from "./config.ts";
/** @deprecated Renombrado a `secretsPath` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { secretsPath as rutaSecretos } from "./config.ts";
/** @deprecated Renombrado a `sqlitePath` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { sqlitePath as rutaSqlite } from "./config.ts";
/** @deprecated Renombrado a `rootPaths` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { rootPaths as rutasRoot } from "./config.ts";
/** @deprecated Renombrado a `ephemeralSecret` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ephemeralSecret as secretoEfimero } from "./config.ts";
/** @deprecated Renombrado a `validateAppFile` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { validateAppFile as validarArchivoApp } from "./config.ts";
/** @deprecated Renombrado a `AppLoaded` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { AppLoaded as AppCargada } from "./schemas.ts";
/** @deprecated Renombrado a `AppFile` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { AppFile as ArchivoApp } from "./schemas.ts";
/** @deprecated Renombrado a `RawAppFile` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RawAppFile as ArchivoAppCrudo } from "./schemas.ts";
/** @deprecated Renombrado a `RootPaths` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RootPaths as RutasRoot } from "./schemas.ts";
/** @deprecated Renombrado a `Secrets` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Secrets as Secretos } from "./schemas.ts";
/** @deprecated Renombrado a `EXTENSION_EMPTY` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { EXTENSION_EMPTY as EXTENSION_VACIA } from "./extension.ts";
/** @deprecated Renombrado a `ContextApp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ContextApp as ContextoApp } from "./schemas.ts";
/** @deprecated Renombrado a `ContextSeed` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ContextSeed as ContextoSeed } from "./schemas.ts";
/** @deprecated Renombrado a `RuleApp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RuleApp as ReglaApp } from "./schemas.ts";
/** @deprecated Renombrado a `AppRoot` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { AppRoot as RutaApp } from "./schemas.ts";
/** @deprecated Renombrado a `TaskApp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { TaskApp as TareaApp } from "./schemas.ts";
/** @deprecated Renombrado a `createNotifier` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createNotifier as crearNotificador } from "./service.ts";
/** @deprecated Renombrado a `INTERVAL_SUPERVISOR_MS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { INTERVAL_SUPERVISOR_MS as INTERVALO_SUPERVISOR_MS } from "./service.ts";
/** @deprecated Renombrado a `StateHealth` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { StateHealth as EstadoSalud } from "./schemas.ts";
/** @deprecated Renombrado a `StateTask` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { StateTask as EstadoTarea } from "./schemas.ts";
/** @deprecated Renombrado a `OptionsSupervisor` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OptionsSupervisor as OpcionesSupervisor } from "./schemas.ts";
/** @deprecated Renombrado a `Task` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Task as Tarea } from "./schemas.ts";
/** @deprecated Renombrado a `SYSTEMS_BASE` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { SYSTEMS_BASE as SISTEMAS_BASE } from "./schemas.ts";
/** @deprecated Renombrado a `ActionDer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ActionDer as AccionDer } from "./schemas.ts";
/** @deprecated Renombrado a `FieldDer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { FieldDer as CampoDer } from "./schemas.ts";
/** @deprecated Renombrado a `RelationDer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RelationDer as RelacionDer } from "./schemas.ts";
/** @deprecated Renombrado a `SystemDeclared` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { SystemDeclared as SistemaDeclarado } from "./schemas.ts";
/** @deprecated Renombrado a `SystemDer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { SystemDer as SistemaDer } from "./schemas.ts";
/** @deprecated Renombrado a `TableDer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { TableDer as TablaDer } from "./schemas.ts";
/** @deprecated Renombrado a `createClients` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createClients as crearClientes } from "../utils/plugins/clients/server.ts";
/** @deprecated Renombrado a `clientsPlugin` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { clientsPlugin as clientesPlugin } from "../utils/plugins/clients/index.ts";
/** @deprecated Renombrado a `clientsServer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { clientsServer as clientesServer } from "../utils/plugins/clients/server.ts";
/** @deprecated Renombrado a `Client` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Client as Cliente } from "../utils/plugins/clients/schemas.ts";
/** @deprecated Renombrado a `ClientInput` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientInput as ClienteInput } from "../utils/plugins/clients/schemas.ts";
/** @deprecated Renombrado a `ClientRecord` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ClientRecord as FichaCliente } from "../utils/plugins/clients/schemas.ts";
/** @deprecated Renombrado a `CustomerContact` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { CustomerContact as ContactoCliente } from "../utils/plugins/clients/schemas.ts";
/** @deprecated Renombrado a `CustomerContext` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { CustomerContext as ContextoCliente } from "../utils/plugins/clients/schemas.ts";
/** @deprecated Renombrado a `createWhatsapp` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createWhatsapp as crearWhatsapp } from "../utils/plugins/whatsapp/server.ts";
/** @deprecated Renombrado a `WaState` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaState as WaEstado } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaMessage` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaMessage as WaMensaje } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaNumber` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaNumber as WaNumero } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaNumberInput` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaNumberInput as WaNumeroInput } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `WaTurn` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaTurn as WaTurno } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `toolsOf` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { toolsOf as herramientasDe } from "./tools.ts";
/** @deprecated Renombrado a `allowed` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { allowed as permitido } from "./tools.ts";
/** @deprecated Renombrado a `ZToolChannel` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZToolChannel as ZCanalHerramienta } from "./schemas.ts";
/** @deprecated Renombrado a `ZToolsPolicy` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZToolsPolicy as ZPoliticaHerramientas } from "./schemas.ts";
/** @deprecated Renombrado a `ZToolVerb` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ZToolVerb as ZVerboHerramienta } from "./schemas.ts";
/** @deprecated Renombrado a `ToolChannel` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ToolChannel as CanalHerramienta } from "./schemas.ts";
/** @deprecated Renombrado a `ControllersBySystem` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ControllersBySystem as ControllersPorSistema } from "./schemas.ts";
/** @deprecated Renombrado a `DefForTools` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { DefForTools as DefParaHerramientas } from "./schemas.ts";
/** @deprecated Renombrado a `Tools` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Tools as Herramientas } from "./schemas.ts";
/** @deprecated Renombrado a `ToolsPolicy` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ToolsPolicy as PoliticaHerramientas } from "./schemas.ts";
/** @deprecated Renombrado a `ToolsSession` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ToolsSession as SesionHerramientas } from "./schemas.ts";
/** @deprecated Renombrado a `ToolVerb` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { ToolVerb as VerboHerramienta } from "./schemas.ts";

// ---- los alias @deprecated de la segunda ola (11-dic-2026): nombres que tambien estaban en español

/** @deprecated Renombrado a `assemblePlugins` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { assemblePlugins as armarPlugins } from "./plugins.ts";
/** @deprecated Renombrado a `seed` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { seed as sembrar } from "./der.ts";
/** @deprecated Renombrado a `validateCatalog` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { validateCatalog as validarCatalogo } from "./der.ts";
/** @deprecated Renombrado a `VALID_PREFIX` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { VALID_PREFIX as PREFIX_VALIDO } from "./config.ts";
/** @deprecated Renombrado a `normalizeExtension` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { normalizeExtension as normalizarExtension } from "./extension.ts";
/** @deprecated Renombrado a `Environment` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Environment as Entorno } from "./schemas.ts";
/** @deprecated Renombrado a `RootSubfolder` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { RootSubfolder as SubcarpetaRoot } from "./schemas.ts";
/** @deprecated Renombrado a `OrderGet` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OrderGet as PedidoGet } from "./schemas.ts";
/** @deprecated Renombrado a `OrderInsert` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OrderInsert as PedidoInsert } from "./schemas.ts";
/** @deprecated Renombrado a `OrderUpdate` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { OrderUpdate as PedidoUpdate } from "./schemas.ts";
/** @deprecated Renombrado a `Result` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { Result as Resultado } from "./schemas.ts";
/** @deprecated Renombrado a `WaConversation` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { WaConversation as WaConversacion } from "../utils/plugins/whatsapp/schemas.ts";
/** @deprecated Renombrado a `SdNotice` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export type { SdNotice as AvisoSd } from "./schemas.ts";
/** @deprecated Renombrado a `startHeartbeat` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { startHeartbeat as arrancarLatido } from "./service.ts";
/** @deprecated Renombrado a `ROOT_SUBFOLDERS` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { ROOT_SUBFOLDERS as SUBCARPETAS_ROOT } from "./schemas.ts";
