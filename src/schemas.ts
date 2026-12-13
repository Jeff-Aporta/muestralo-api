/**
 * schemas.ts — LA FORMA DE LA BASE: todos los TIPOS y los JSON de esquema, en un SOLO fichero.
 *
 * Aquí **no hay lógica**: solo la forma (tipos y Zod, al estilo `schemas.ts` de un plugin de DER). Cada módulo de `src/` tiene su lógica; las definiciones (los tipos y el
 * JSON de esquema) viven todas aquí, para que se lean de un vistazo y no se repitan por los módulos.
 *
 * Qué hay dentro:
 *
 * | Sección   | Qué define                                                                    |
 * |-----------|------------------------------------------------------------------------------|
 * | `app`     | El archivo de app (la configuración por app) y su versión cruda.             |
 * | `entorno` | El entorno del proceso y los secretos de la app.                             |
 * | `root`    | La convención `root/` (las rutas de las carpetas de la app).                  |
 * | `extension` | El punto de extensión de la app (entidades, reglas, rutas y tareas).        |
 * | `plugins` | Los plugins genéricos de la base (los que monta en cualquier app).            |
 * | `der`     | El catálogo DER: sistemas, tablas, campos, relaciones y acciones.             |
 * | `rutas`   | Las rutas genéricas de la base.                                               |
 * | `servicio`| La salud del servicio, las tareas y el aviso al watchdog de systemd.          |
 * | `api`     | El API armado (lo que `src/api.ts` devuelve).                                |
 * | `fronteras` | Lo que se VALIDA de lo que viene de fuera (plugins ya armados, JSON).      |
 * | `herramientas` | Las herramientas de los agentes (`get`, `insert`, `update`).           |
 *
 * El JSON de esquema de las TABLAS, CAMPOS, RELACIONES y ACCIONES de cada sistema **no se copia aquí**: lo declara
 * su plugin (en DER, por CDN) y `src/der.ts` lo reúne en el catálogo. Aquí está su FORMA (los tipos) y la parte
 * estática de la base: los sistemas que la base monta (`SISTEMAS_BASE`).
 */

import { z } from "zod";
import type { Entity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import type { Pojo } from "@Jeff-Aporta/DER/src/01-objects/pojo.ts";
import type { HttpMethod, SecurityInput, SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import type { Router } from "@Jeff-Aporta/DER/src/02-controllers/server/router.ts";
import type {
  ExtraRoute,
  ExtraRouteInput,
  ServerCtx,
  ServerPlugin,
  ServerPluginDef,
} from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import type { FalloRegistrable } from "@Jeff-Aporta/DER/src/03-plugins/05-operacion-y-pagos/ops-errores/schemas.ts";
import type { Monitor, Supervisor } from "./servicio.ts";

// ===================================================================================== app (el archivo de app)

/** El archivo de app: lo mínimo que la base necesita para montar el API de una app. */
export type ArchivoApp = {
  /** Cómo se llama la app. */
  nombre: string;
  /** Identificador corto y único en la familia (`[a-z0-9-]`). */
  prefijo: string;
  /** Carpeta `root/` de la app (relativa al repo de la API, o absoluta). */
  root: string;
  /** Módulo de extensión de la app (relativo al repo de la API, o absoluto). */
  extension?: string;
  /** Puerto HTTP del API. */
  puerto: number;
  /** Nombre del usuario administrador inicial. */
  adminUsuario: string;
  /** URL pública del API (la usa el acortador de URLs). */
  basePublica: string;
  /** El catálogo de roles de la app (plugin `id-roles`): los GLOBALES (p. ej. `root`) y los POR APP (p. ej. `admn_main`). */
  roles: CatalogoRolesApp;
  /** Las apps cuyo administrador se puede ver en la vista `admin-agentes` (id → nombre visible); opcional. */
  appsAdmin?: Record<string, string>;
};

/** El catálogo de roles de una app (vive en la config de muestralo, nunca en DER). */
export type CatalogoRolesApp = { globales: string[]; app: string[] };

/** Lo que se lee del archivo, antes de aplicar los valores por defecto. */
export type ArchivoAppCrudo = {
  nombre?: unknown;
  prefijo?: unknown;
  root?: unknown;
  extension?: unknown;
  puerto?: unknown;
  adminUsuario?: unknown;
  basePublica?: unknown;
  roles?: unknown;
  appsAdmin?: unknown;
};

// ===================================================================================== entorno y secretos

/** El entorno del proceso (los valores que no están, valen `undefined`). */
export type Entorno = Record<string, string | undefined>;

/** Los secretos de una app, tal como están en `root/secrets.json`. */
export type Secretos = Record<string, string | undefined>;

// ===================================================================================== root (la convención de la app)

/** Las subcarpetas de `root/`, en el orden en que se crean. */
export const SUBCARPETAS_ROOT = ["db", "md", "rag", "scripts", "runbooks", "agentes"] as const;

/** Una subcarpeta de `root/`. */
export type SubcarpetaRoot = (typeof SUBCARPETAS_ROOT)[number];

/** Las rutas de `root/` de una app. */
export type RutasRoot = { root: string } & Record<SubcarpetaRoot, string>;

/** Una app cargada: su configuración y su extensión. */
export type AppCargada = {
  /** La configuración (el archivo de app, ya validado). */
  config: ArchivoApp;
  /** La extensión de la app (la vacía si no la hay). */
  extension: ExtensionApp;
  /** La carpeta del repo de la API de la app (la base del `root/` relativo). */
  dir: string;
  /** Si el proceso está en modo base (sin app). */
  modoBase: boolean;
};

// ===================================================================================== extension (el punto de extensión)

/** Quién es la sesión y en qué ámbito (tenant) actúa. El `iambito` es lo que aísla los datos de la app. */
export type ContextoApp = {
  /** Id del usuario de la sesión (vacío si no hay sesión). */
  iusuario: string;
  /** Ámbito activo: el isolation key de la app (vacío = un solo ámbito). */
  iambito: string;
  /** Rol declarado por la app (vacío si la app no usa roles propios). */
  rol: string;
};

/** Una regla de negocio, con nombre: la base la publica (no la ejecuta: la ejecuta la app). */
export type ReglaApp = {
  /** Nombre único de la regla (`[a-z0-9._-]`). */
  nombre: string;
  /** Qué hace la regla, en una frase. */
  descripcion: string;
  /** Ámbito al que aplica (vacío = todos). */
  ambito?: string;
};

/** Una ruta de negocio de la app (la que no es el CRUD de una entidad). */
export type RutaApp = {
  /** Verbo HTTP. */
  method: HttpMethod;
  /** Ruta relativa a `/api` (sin barra inicial). */
  path: string;
  /** Puerta: `"public"` (sin sesión), `"protected"` (con sesión) o `true` (sesión + permisos). */
  security?: SecurityInput;
  /** El manejador: recibe la entrada de la ruta y el contexto de la petición. */
  handler: ManejadorRutaApp;
};

/** Una tarea programada de la app: la corre el worker de la base. */
export type TareaApp = {
  /** Nombre de la tarea (único). */
  nombre: string;
  /** Cron de 5 campos en UTC (igual que el de DER). */
  cron: string;
  /** Lo que hace. Si lanza, el worker lo anota y sigue: una tarea rota no tumba el API. */
  handler: ManejadorTareaApp;
};

/** El manejador de una tarea de la app. */
export type ManejadorTareaApp = () => unknown | Promise<unknown>;

/** El manejador de una ruta de negocio de la app. */
export type ManejadorRutaApp = (input: ExtraRouteInput, ctx: ServerCtx) => unknown;

/** Quién es la sesión y en qué ámbito actúa (lo da la extensión de la app). */
export type ContextoDeApp = (
  req: Request,
  sesion: SessionInfo | null | undefined,
) => Promise<ContextoApp> | ContextoApp;

/** La siembra de la app (idempotente). */
export type SeedDeApp = (ctx: ContextoSeed) => void | Promise<void>;

/** Lo que la app entrega a la base: su punto de extensión. */
export type ExtensionApp = {
  /** Las entidades de la app: se publican por el CRUD de DER. */
  entidades?: Entity[];
  /** Las reglas de negocio con nombre. */
  reglas?: ReglaApp[];
  /** Las rutas de negocio. */
  rutas?: RutaApp[];
  /** Plugins de DER que la app además necesita. */
  plugins?: ServerPlugin[];
  /**
   * Los plugins TRANSVERSALES que la app además necesita (por su clave: los de `utils/`).
   *
   * La app NO los reimplementa: los pide por su clave y los monta el init de la base (`src/plugins.ts`). Si no se
   * dice nada, se montan todos los transversales que la base conoce.
   */
  transversales?: string[];
  /** Quién es la sesión y en qué ámbito actúa. Sin esto, la app es de un solo ámbito. */
  contexto?: ContextoDeApp;
  /** La siembra de la app (idempotente): se corre después de sembrar la base. */
  seed?: SeedDeApp;
  /** Las tareas programadas de la app. */
  tareas?: TareaApp[];
};

/** Lo que la base le da a la siembra de la app. */
export type ContextoSeed = {
  /** La base de datos de la app (la de `root/db/app.sqlite`). */
  db: unknown;
  /** Los plugins genéricos ya armados (por si la app necesita alguno). */
  plugins: Record<string, ServerPlugin>;
  /** La app (nombre y prefijo). */
  app: { nombre: string; prefijo: string };
};

// ===================================================================================== plugins (el init de la base)

/** Los plugins genéricos, ya armados. */
export type PluginsBase = {
  /** Identidad: login, sesiones, JWT, auditoría de intentos. */
  auth: ServerPlugin;
  /** Permisos: roles, catálogo de acciones y matriz (todo en la base). */
  permisos: ServerPlugin;
  /** Tiquetes: el tablero y el tiquete de negocio (catálogo declarativo por ámbito). */
  tiquetes: ServerPlugin;
  /** Mensajes: hilos comentados sobre cualquier entidad. */
  mensajes: ServerPlugin;
  /** Archivos: subidas, caducidad y almacén en disco. */
  archivos: ServerPlugin;
  /** Notificaciones: la campana (avisos por usuario). */
  notificaciones: ServerPlugin;
  /** URLs: enlaces cortos con caducidad. */
  urls: ServerPlugin;
  /** Errores: la bandeja de lo que falló (nada se pierde en silencio). */
  errores: ServerPlugin;
  /** Roles globales (root) y por app (admn_main, usr_cli…): el catálogo es el de la config de la app. */
  roles: ServerPlugin;
  /** Vistas (`GET /views/<nombre>`): la vista protegida `admin-agentes` (componente de `utils/`). */
  vistas: ServerPlugin;
};

/** Lo que aporta el componente `admin-agentes` además de su plugin de vistas: la ruta del EP de datos. */
export type AdminAgentesMontado = { vistas: ServerPlugin; ruta: ExtraRoute };

/**
 * TODOS los plugins montados: los genéricos de la base, los transversales (`utils/`) y los de la app.
 *
 * Cada plugin lleva su definición (tipos + JSON) y sus controllers: eso es lo que el index expone.
 */
export type PluginsMontados = PluginsBase & { [nombre: string]: ServerPlugin };

/**
 * El plugin de errores: el que TIENE la tabla (`ops_errores`) y el que REGISTRA los fallos.
 *
 * La tabla no es de la base: es de DER (el plugin `errores`). La base la consulta y la llena; no la reimplementa.
 */
export type PluginErrores = ServerPlugin & {
  /** Registra un fallo a mano en la tabla (con `tipo: "sistema"`, su `huella` y su contador de `repeticiones`). */
  registrarFallo?: (fallo: FalloRegistrable) => Promise<unknown>;
};

/** Lo que necesita la base para armar los plugins (el init). */
export type OpcionesPlugins = {
  /** La base de datos de la app. */
  db: Database;
  /** El entorno del proceso. */
  env: Entorno;
  /** Los secretos de `root/secrets.json`. */
  secretos: Secretos;
  /** La configuración de la app. */
  config: ArchivoApp;
  /** Las rutas de `root/`. */
  rutas: RutasRoot;
  /** Quién es la sesión y en qué ámbito actúa (lo da la extensión de la app; si no, un solo ámbito). */
  contexto: (
    req: Request,
    sesion: SessionInfo | null | undefined,
  ) => Promise<{ iusuario: string; iambito: string; rol: string }>;
  /**
   * Los plugins TRANSVERSALES que se montan (por su clave: los de `utils/`).
   *
   * Si no se dice nada, se montan TODOS los que la base conoce. La app puede pedir solo los que necesita.
   */
  transversales?: string[];
  /** Los plugins de la app (los que registró en su extensión): se registran con su nombre. */
  pluginsApp?: ServerPlugin[];
};

/**
 * LAS DEFINICIONES: los tipos, los esquemas y los controllers de todo lo montado, DE UNA VEZ.
 *
 * Es lo que el index expone (`src/index.ts`): otra app que quiera interactuar con esta toma el index, pide las
 * definiciones y hace sus acciones por los controllers de DER (nunca por la base de datos).
 */
export type Definiciones = {
  /** Los plugins montados (por su clave). */
  plugins: Record<string, ServerPlugin>;
  /** Los controllers del server (por plugin y por entidad): los verbos de DER. */
  controllers: Record<string, Record<string, ServerController<Pojo>>>;
  /** La definición de cada plugin (sus tipos y su JSON de esquema). */
  defs: Record<string, ServerPluginDef>;
  /** El catálogo del sistema (sistemas, tablas, relaciones y acciones). */
  catalogo: CatalogoDer;
};

// ===================================================================================== der (el catálogo del sistema)

/** Zod de un CAMPO (columna) de una tabla, tal como lo declara su esquema. */
export const ZCampoDer = z.strictObject({
  /** El nombre de la columna. */
  nombre: z.string(),
  /** El tipo (`string`, `int`, `bool`, `datetime`…). */
  tipo: z.string(),
  /** Si forma parte de la llave primaria. */
  pk: z.boolean(),
  /** Si puede quedar vacío (las pks, no). */
  nullable: z.boolean(),
  /** La longitud (si el tipo la tiene). */
  longitud: z.number().optional(),
  /** Si sale en el listado. */
  listar: z.boolean(),
  /** Si es única. */
  unica: z.boolean(),
  /** Si no se persiste (la calcula el servidor). */
  virtual: z.boolean(),
  /** Los valores permitidos (si el campo es una enumeración). */
  valores: z.array(z.union([z.string(), z.number()])).readonly().optional(),
});
/** Un CAMPO (columna) de una tabla. */
export type CampoDer = z.infer<typeof ZCampoDer>;

/** Zod del método HTTP de una acción. */
export const ZMetodoHttp = z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]);

/** Zod de una RELACIÓN entre dos tablas (la declara la entidad que la tiene). */
export const ZRelacionDer = z.strictObject({
  /** El sistema (plugin) que declara la relación. */
  sistema: z.string(),
  /** La entidad que la declara. */
  entidad: z.string(),
  /** El nombre de la relación (la clave en `relations`). */
  nombre: z.string(),
  /** `one` (1:1 / N:1) o `many` (1:N). */
  tipo: z.enum(["one", "many"]),
  /** La entidad destino. */
  destino: z.string(),
  /** Qué columnas se emparejan (`columna local` → `columna del detalle`). */
  por: z.record(z.string(), z.string()),
});
/** Una RELACIÓN entre dos tablas. */
export type RelacionDer = z.infer<typeof ZRelacionDer>;

/** Zod de una ACCIÓN: un verbo que el sistema expone sobre una tabla. */
export const ZAccionDer = z.strictObject({
  /** El verbo (`listar`, `consultar`, `crear`, `modificar`, `eliminar`, `relacionar` o el id de un path). */
  verbo: z.string(),
  /** El método HTTP. */
  metodo: ZMetodoHttp,
  /** La ruta (relativa a `/api`). */
  ruta: z.string(),
  /** El sistema (plugin) que la expone. */
  sistema: z.string(),
  /** La tabla sobre la que actúa (si es de una tabla). */
  tabla: z.string().optional(),
  /** Si es pública (no pide sesión). */
  publica: z.boolean(),
});
/** Una ACCIÓN. */
export type AccionDer = z.infer<typeof ZAccionDer>;

/** Zod de una TABLA (una entidad) con sus campos, sus relaciones y sus acciones. */
export const ZTablaDer = z.strictObject({
  /** El sistema (plugin) al que pertenece. */
  sistema: z.string(),
  /** La clave de la entidad dentro de su sistema. */
  clave: z.string(),
  /** El nombre lógico (`mensajes.mensaje`). */
  nombre: z.string(),
  /** El singular (para las rutas de un registro). */
  singular: z.string(),
  /** El plural (para las rutas del listado). */
  plural: z.string(),
  /** El nombre de la tabla en la base de datos. */
  tabla: z.string(),
  /** Si se publica por API. */
  expuesta: z.boolean(),
  /** Si admite escrituras por el CRUD. */
  administrable: z.boolean(),
  /** Sus campos. */
  campos: z.array(ZCampoDer),
  /** Sus relaciones. */
  relaciones: z.array(ZRelacionDer),
  /** Sus acciones. */
  acciones: z.array(ZAccionDer),
});
/** Una TABLA (una entidad). */
export type TablaDer = z.infer<typeof ZTablaDer>;

/** Zod de un SISTEMA: un plugin montado (un bloque de tablas, relaciones y acciones). */
export const ZSistemaDer = z.strictObject({
  /** La clave del sistema (la del plugin). */
  clave: z.string(),
  /** Cómo se llama. */
  nombre: z.string(),
  /** Qué hace, en una frase. */
  que: z.string(),
  /** Las tablas que trae (sus claves). */
  tablas: z.array(z.string()),
});
/** Un SISTEMA. */
export type SistemaDer = z.infer<typeof ZSistemaDer>;

/** Zod del CATÁLOGO del sistema: qué hay, cómo se relaciona y qué se puede hacer. */
export const ZCatalogoDer = z.strictObject({
  /** Los sistemas montados. */
  sistemas: z.array(ZSistemaDer),
  /** Las tablas. */
  tablas: z.array(ZTablaDer),
  /** Las relaciones entre las tablas. */
  relaciones: z.array(ZRelacionDer),
  /** Las acciones que el sistema expone. */
  acciones: z.array(ZAccionDer),
});
/** EL CATÁLOGO del sistema. */
export type CatalogoDer = z.infer<typeof ZCatalogoDer>;

/** Un sistema declarado por la base (la parte estática del catálogo). */
export type SistemaDeclarado = {
  /** La clave del sistema. */
  clave: string;
  /** Cómo se llama. */
  nombre: string;
  /** Qué hace, en una frase. */
  que: string;
};

/**
 * Los SISTEMAS que la base monta en cualquier app (los plugins genéricos de DER).
 *
 * Es la parte estática del catálogo: qué bloques de tablas trae la base. Las tablas, los campos, las relaciones y
 * las acciones de cada sistema los declara su plugin (en DER, por CDN) y `src/der.ts` los reúne en el catálogo.
 */
export const SISTEMAS_BASE: readonly SistemaDeclarado[] = [
  { clave: "auth", nombre: "Identidad", que: "Login, sesiones, JWT y auditoría de intentos." },
  { clave: "permisos", nombre: "Permisos", que: "Roles, catálogo de acciones y matriz de permisos." },
  {
    clave: "tiquetes",
    nombre: "Tiquetes",
    que: "El tablero y el tiquete de negocio (catálogo declarativo por ámbito).",
  },
  { clave: "mensajes", nombre: "Mensajes", que: "Hilos comentados sobre cualquier entidad." },
  { clave: "archivos", nombre: "Archivos", que: "Subidas, caducidad y almacén en disco." },
  { clave: "notificaciones", nombre: "Notificaciones", que: "La campana: avisos por usuario." },
  { clave: "urls", nombre: "URLs", que: "Enlaces cortos con caducidad." },
  { clave: "errores", nombre: "Errores", que: "La bandeja de lo que falló (nada se pierde en silencio)." },
] as const;

// ===================================================================================== rutas (las genéricas de la base)

/** Lo que necesitan las rutas genéricas. */
export type OpcionesRutas = {
  /** La configuración de la app. */
  config: ArchivoApp;
  /** El monitor de salud. */
  monitor: Monitor;
  /** El supervisor de tareas (para el estado). */
  supervisor: Supervisor;
  /** La versión de la base. */
  version: string;
  /** Los plugins genéricos montados. */
  plugins: string[];
  /** Las reglas que registró la app. */
  reglas: ReglaApp[];
  /** El catálogo del sistema (sistemas, tablas, relaciones y acciones). */
  catalogo: () => CatalogoDer;
};

// ===================================================================================== servicio (salud, tareas y watchdog)

/** El estado de una tarea programada. */
export type EstadoTarea = {
  /** Nombre de la tarea. */
  nombre: string;
  /** Cron de 5 campos en UTC. */
  cron: string;
  /** Cuándo se corrió por última vez (ISO) o `null` si nunca. */
  ultimo: string | null;
  /** Si la última corrida salió bien (`null` si nunca corrió). */
  ultimoOk: boolean | null;
  /** Cuántas veces ha corrido. */
  ejecuciones: number;
  /** Cuántas veces ha fallado. */
  fallos: number;
  /** El último error (texto corto) o `null`. */
  ultimoError: string | null;
};

/** El estado de salud del servicio. */
export type EstadoSalud = {
  /** `true` si el proceso está vivo (siempre, si esta respuesta llegó). */
  ok: boolean;
  /** `true` si el servicio está listo para recibir trabajo. */
  listo: boolean;
  /** La app a la que sirve este API. */
  app: { nombre: string; prefijo: string };
  /** La versión de la base. */
  version: string;
  /** Cuándo arrancó el proceso (ISO). */
  arranque: string;
  /** Cuánto lleva vivo, en segundos. */
  uptimeSeg: number;
  /** Avisos de arranque (por ejemplo, que falta un secreto). No son errores: son avisos. */
  avisos: string[];
  /** El estado de las tareas programadas. */
  tareas: EstadoTarea[];
};

/** Una tarea programada. */
export type Tarea = {
  /** Nombre único de la tarea. */
  nombre: string;
  /** Cron de 5 campos en UTC (el mismo formato que el de DER). */
  cron: string;
  /** Lo que hace. */
  handler: () => unknown | Promise<unknown>;
};

/** Las opciones del supervisor. */
export type OpcionesSupervisor = {
  /** Las tareas a correr. */
  tareas: Tarea[];
  /** Cada cuánto se mira el reloj (ms). Por defecto 30 000 (la mitad de un minuto). */
  intervaloMs?: number;
  /** El reloj (para las pruebas). Por defecto `Date.now`. */
  ahora?: () => number;
  /** Aviso de que una tarea terminó (se usa para el log). */
  alTerminar?: (tarea: Tarea, ok: boolean, error: string | null) => void;
  /**
   * Aviso de que el RELOJ del supervisor falló (no es el fallo de una tarea: es que las tareas ya no corren).
   * Sin esto, ese fallo se perdía en silencio.
   */
  alFallar?: (error: unknown) => void;
};

/** Lo que se puede mandar a systemd. */
export type AvisoSd = "READY" | "WATCHDOG" | "STATUS" | "STOPPING";

/** El que escribe los avisos a systemd: se queda con la conexión abierta. */
export type Notificador = {
  /** Manda un aviso (`WATCHDOG=1`, `READY=1`, `STATUS=lo que sea`...). */
  avisar(aviso: AvisoSd, valor?: string): void;
  /** Cierra el socket. */
  cerrar(): void;
  /** Si el watchdog está activo de verdad. */
  readonly activo: boolean;
};

// ===================================================================================== api (lo que se arma)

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
  /** El catálogo del sistema (sistemas, tablas, relaciones y acciones). */
  catalogo(): CatalogoDer;
};

// ===================================================================================== fronteras (lo que se valida de fuera)

/**
 * Zod de un objeto plano SIN validar (un JSON que llega de un fichero, de una petición o de un módulo externo).
 *
 * Es la frontera: lo que no es un objeto de texto → valor, no pasa. El tipo sale del esquema, no de un `as`.
 */
export const ZObjetoCrudo = z.record(z.string(), z.unknown());

/** Un timer de Node (el que se puede soltar del bucle de eventos con `unref`). */
export type TimerSoltable = { unref(): void };

/** Lo que devuelve el verificador de tokens del plugin de identidad (`plugins.auth.verify`). */
export type VerificadorToken = (token: string) => Promise<{ id?: string } | null>;

/** Zod del verificador de tokens (es una función: se comprueba que lo sea). */
export const ZVerificadorToken = z.custom<VerificadorToken>((v) => typeof v === "function");

/** Zod del plugin de identidad con su verificador de tokens. */
export const ZPluginConVerify = z.object({ verify: ZVerificadorToken });

/** Zod de una tarea programada tal como la expone un plugin ya armado (se valida en la frontera). */
export const ZTarea = z.looseObject({
  nombre: z.string(),
  cron: z.string(),
  handler: z.custom<() => unknown | Promise<unknown>>((v) => typeof v === "function"),
});

/** Zod de la lista de tareas de un plugin (`plugins.errores.tareas()`). */
export const ZTareas = z.array(ZTarea);

/** Zod de la función que devuelve las tareas de un plugin. */
export const ZTareasDePlugin = z.custom<() => unknown>((v) => typeof v === "function");

/** Zod del plugin de errores con su función de tareas. */
export const ZPluginConTareas = z.object({ tareas: ZTareasDePlugin });

/** Lo que registra un fallo a mano en la tabla (`plugins.errores.registrarFallo`). */
export type RegistradorFallo = (fallo: FalloRegistrable) => Promise<unknown>;

/** Zod del registrador de fallos (es una función: se comprueba que lo sea). */
export const ZRegistradorFallo = z.custom<RegistradorFallo>((v) => typeof v === "function");

/** Zod del plugin de errores con su registrador de fallos. */
export const ZPluginConRegistrador = z.object({ registrarFallo: ZRegistradorFallo });

/** Lo que enriquece una sesión con sus roles (`plugins.roles.conRoles`). */
export type EnriquecedorSesion = (sesion: SessionInfo) => Promise<SessionInfo>;

/** Zod del enriquecedor de sesiones (es una función: se comprueba que lo sea). */
export const ZEnriquecedorSesion = z.custom<EnriquecedorSesion>((v) => typeof v === "function");

/**
 * Zod de una entidad de DER, por su FORMA (no por `instanceof`: la app puede pinear otro DER y ser otra clase).
 */
export const ZEntidad = z.custom<Entity>((v) =>
  typeof v === "object" && v !== null && "toPojo" in v && typeof v.toPojo === "function"
);

/** Zod de un plugin de DER ya armado, por su forma. */
export const ZServerPlugin = z.custom<ServerPlugin>((v) =>
  typeof v === "object" && v !== null && "name" in v && "controllers" in v
);

/** Zod de una regla de negocio de la app. */
export const ZReglaApp = z.looseObject({
  nombre: z.string().min(1),
  descripcion: z.string(),
  ambito: z.string().optional(),
});

/** Zod de una ruta de negocio de la app. */
export const ZRutaApp = z.looseObject({
  method: ZMetodoHttp,
  path: z.string().min(1),
  security: z.custom<SecurityInput | undefined>((v) =>
    v === undefined || typeof v === "string" || typeof v === "boolean" || (typeof v === "object" && v !== null)
  ).optional(),
  handler: z.custom<ManejadorRutaApp>((v) => typeof v === "function"),
});

/** Zod de una tarea programada de la app. */
export const ZTareaApp = z.looseObject({
  nombre: z.string().min(1),
  cron: z.string().min(1),
  handler: z.custom<ManejadorTareaApp>((v) => typeof v === "function"),
});

/**
 * Zod de la EXTENSIÓN de una app: lo que se carga de su módulo (una frontera: datos externos).
 *
 * Valida la forma de lo que la app registró; lo que no encaja, no se monta (el arranque lo dice).
 */
export const ZExtensionApp = z.looseObject({
  entidades: z.array(ZEntidad).optional(),
  reglas: z.array(ZReglaApp).optional(),
  rutas: z.array(ZRutaApp).optional(),
  plugins: z.array(ZServerPlugin).optional(),
  transversales: z.array(z.string()).optional(),
  contexto: z.custom<ContextoDeApp>((v) => typeof v === "function").optional(),
  seed: z.custom<SeedDeApp>((v) => typeof v === "function").optional(),
  tareas: z.array(ZTareaApp).optional(),
});

// ===================================================================================== herramientas (las de los agentes)

/** Los controllers por sistema (plugin) y entidad: lo que devuelve `definiciones(...).controllers`. */
export type ControllersPorSistema = Record<string, Record<string, ServerController<Pojo>>>;

/** Zod de los verbos de las herramientas. */
export const ZVerboHerramienta = z.enum(["get", "insert", "update"]);

/** Los verbos de las herramientas. */
export type VerboHerramienta = z.infer<typeof ZVerboHerramienta>;

/** Zod de los canales de la herramienta de los agentes (el que lee la política). */
export const ZCanalHerramienta = z.enum(["wpp", "tg", "admin"]);

/** Los canales que la herramienta de los agentes conoce. */
export type CanalHerramienta = z.infer<typeof ZCanalHerramienta>;

/**
 * Zod de la política de un canal (lo que se lee de `root/agentes/politica-<canal>.json`).
 *
 * Cada lista tiene entradas `sistema.entidad` (o `sistema.*` para todas las del sistema). Lo que no figura, se
 * rechaza. `alcance` es la columna que debe valer lo mismo que el id de la sesión.
 */
export const ZPoliticaHerramientas = z.object({
  get: z.array(z.string()).readonly().optional(),
  insert: z.array(z.string()).readonly().optional(),
  update: z.array(z.string()).readonly().optional(),
  alcance: z.record(z.string(), z.string()).optional(),
});

/** Qué se permite por canal (sin política, nada se restringe: uso administrativo, de confianza). */
export type PoliticaHerramientas = z.infer<typeof ZPoliticaHerramientas>;

/** La sesión de quien habla con el canal (su id es lo que el alcance exige). */
export type SesionHerramientas = { id: string };

/** Zod del pedido de lectura. */
export const ZGet = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  /** Las llaves primarias: si vienen, se consulta UN registro. */
  pks: z.record(z.string(), z.unknown()).optional(),
  /** Un filtro de igualdad por columna (para listar). */
  where: z.record(z.string(), z.unknown()).optional(),
  /** Las relaciones que se piden junto con la fila (`{ lineas: true }`). */
  include: z.record(z.string(), z.unknown()).optional(),
  /** Tope de filas al listar (1 a 200; por defecto 50). */
  limite: z.number().int().min(1).max(200).optional(),
});
/** El pedido de lectura. */
export type PedidoGet = z.infer<typeof ZGet>;

/** Zod del pedido de creación. */
export const ZInsert = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  datos: z.record(z.string(), z.unknown()),
});
/** El pedido de creación. */
export type PedidoInsert = z.infer<typeof ZInsert>;

/** Zod del pedido de modificación. */
export const ZUpdate = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  pks: z.record(z.string(), z.unknown()),
  cambios: z.record(z.string(), z.unknown()),
});
/** El pedido de modificación. */
export type PedidoUpdate = z.infer<typeof ZUpdate>;

/** Lo que devuelven las herramientas: o `ok` con el dato, o `ok: false` con el motivo. */
export type Resultado<T> = ({ ok: true } & T) | { ok: false; motivo: string; detalle?: unknown };

/**
 * Las herramientas armadas.
 *
 * El pedido llega SIN validar (es el JSON de un agente): cada verbo lo valida con su Zod y, si no encaja, devuelve
 * `{ ok: false, motivo }` (nunca lanza por un rechazo).
 */
export type Herramientas = {
  get(pedido: unknown): Promise<Resultado<{ filas: unknown[]; total: number }>>;
  insert(pedido: unknown): Promise<Resultado<{ fila: unknown }>>;
  update(pedido: unknown): Promise<Resultado<{ fila: unknown }>>;
};

/** Lo que las herramientas necesitan de la definición de un sistema: qué entidades admiten escritura. */
export type DefParaHerramientas = {
  entities?: Record<string, { administrable?: boolean } | undefined> | undefined;
};

/* ------------------------------------------------------------------------------------------------
 * `permisos`: EL CATALOGO DE ACCIONES Y LOS ROLES BASE DE LA BASE.
 *
 * Son DATO de la base (no de la libreria): la libreria (DER) no trae ni un rol ni una accion quemados; los
 * siembra la app que los usa, y solo si no existen (INSERT si no existe: el dueno puede cambiarlos por API y
 * no pierde sus cambios al reiniciar). Cada app declara sus acciones propias en `cfg.accionesExtra`.
 * ---------------------------------------------------------------------------------------------- */

/** Una accion del catalogo de permisos: la clave es lo que el codigo comprueba (`usuarios.rol`). */
export type AccionSemilla = { clave: string; grupo: string; descripcion: string };

/** Un rol de la base, con la lista de acciones permitidas ("*" = todo el catalogo). */
export type RolSemilla = { clave: string; nombre: string; descripcion: string; etiqueta: string; nivel: number; grupo?: string; permisos: "*" | string[] };

/**
 * CATALOGO DE ACCIONES: la lista completa de lo que el sistema sabe hacer. Cada accion es una capacidad
 * verificable (`exigirPermiso(ctx, "usuarios.rol")`) y el front pinta los botones con `puede("usuarios.rol")`.
 * El grupo ordena la pantalla de permisos.
 */
export const ACCIONES_SEMILLA: readonly AccionSemilla[] = [
  // permisos: administrar el propio sistema de permisos
  { clave: "permisos.ver", grupo: "permisos", descripcion: "Ver el catalogo de acciones, los roles y sus matrices" },
  { clave: "permisos.editar", grupo: "permisos", descripcion: "Crear y editar roles, matrices y acciones del catalogo" },
  { clave: "permisos.asignar", grupo: "permisos", descripcion: "Asignar y quitar roles a los usuarios de la empresa" },
  // bandeja y chat
  { clave: "inbox.ver", grupo: "inbox", descripcion: "Ver la bandeja de atencion (conversaciones y clientes)" },
  { clave: "inbox.responder", grupo: "inbox", descripcion: "Responder, resolver borradores y calificar en la bandeja" },
  { clave: "chat.ver", grupo: "chat", descripcion: "Leer el chat interno y sus adjuntos" },
  { clave: "chat.enviar", grupo: "chat", descripcion: "Escribir mensajes y adjuntar archivos en el chat" },
  { clave: "chat.modo", grupo: "chat", descripcion: "Cambiar el modo del chat (auto, manual, entrenamiento)" },
  { clave: "chat.crear", grupo: "chat", descripcion: "Abrir conversaciones y hilos nuevos" },
  { clave: "chat.grupos", grupo: "chat", descripcion: "Agregar y quitar participantes de una conversacion" },
  // contactos y prospectos
  { clave: "contactos.ver", grupo: "contactos", descripcion: "Ver los contactos de la empresa" },
  { clave: "contactos.crear", grupo: "contactos", descripcion: "Crear contactos" },
  { clave: "contactos.editar", grupo: "contactos", descripcion: "Editar y dar de baja contactos" },
  { clave: "prospectos.ver", grupo: "prospectos", descripcion: "Ver la agenda privada de prospectos" },
  { clave: "prospectos.editar", grupo: "prospectos", descripcion: "Crear, editar y borrar prospectos" },
  // metricas
  { clave: "metricas.ver", grupo: "metricas", descripcion: "Ver el panel de metricas de la empresa" },
  // usuarios y empresa
  { clave: "usuarios.ver", grupo: "usuarios", descripcion: "Ver los usuarios y miembros de la empresa" },
  { clave: "usuarios.rol", grupo: "usuarios", descripcion: "Cambiar el rol de un usuario de la empresa" },
  { clave: "empresa.ver", grupo: "empresa", descripcion: "Entrar al panel de la empresa" },
  { clave: "empresa.perfil", grupo: "empresa", descripcion: "Editar el perfil publico del negocio" },
  { clave: "empresa.numeros", grupo: "empresa", descripcion: "Administrar los numeros (canales) y el principal" },
  { clave: "empresa.canales", grupo: "empresa", descripcion: "Ver la configuracion de canales y el token enmascarado" },
  { clave: "empresa.legal", grupo: "empresa", descripcion: "Editar enlaces legales y condiciones" },
  { clave: "notificaciones.prefs", grupo: "notificaciones", descripcion: "Configurar a quien se le avisa de cada tipo de notificacion" },
  { clave: "retencion.ver", grupo: "retencion", descripcion: "Ver la politica de retencion de datos" },
  { clave: "retencion.editar", grupo: "retencion", descripcion: "Cambiar la politica de retencion de datos" },
  // tiquetes
  { clave: "tiquetes.ver", grupo: "tiquetes", descripcion: "Ver los tiquetes de la empresa" },
  { clave: "tiquetes.crear", grupo: "tiquetes", descripcion: "Crear tiquetes" },
  { clave: "tiquetes.adoptar", grupo: "tiquetes", descripcion: "Adoptar un tiquete (tomarlo para si)" },
  { clave: "tiquetes.asignar", grupo: "tiquetes", descripcion: "Asignar tiquetes a otros usuarios" },
  { clave: "tiquetes.estado", grupo: "tiquetes", descripcion: "Cambiar el estado de un tiquete" },
  { clave: "tiquetes.cerrar", grupo: "tiquetes", descripcion: "Cerrar y resolver tiquetes" },
  { clave: "tiquetes.comentar", grupo: "tiquetes", descripcion: "Comentar en un tiquete" },
  // sistema
  { clave: "errores.ver", grupo: "errores", descripcion: "Ver la cola de errores reportados por las apps" },
  { clave: "errores.gestionar", grupo: "errores", descripcion: "Tomar, avanzar y atender los errores reportados" },
  { clave: "errores.solicitar", grupo: "errores", descripcion: "Pedir que un agente resuelva un error" },
  { clave: "salud.ver", grupo: "salud", descripcion: "Ver la salud del sistema y las sondas de rutas" },
  // calidad y formacion
  { clave: "csat.ver", grupo: "csat", descripcion: "Ver las encuestas de calidad (CSAT)" },
  { clave: "csat.destinatarios", grupo: "csat", descripcion: "Elegir a quien se le envian las encuestas" },
  { clave: "entrenamientos.ver", grupo: "entrenamientos", descripcion: "Ver los entrenamientos y materiales del equipo" },
  // adjuntos
  { clave: "adjuntos.subir", grupo: "adjuntos", descripcion: "Subir adjuntos (archivos, audios, imagenes)" },
  // CRM: acciones finas del barrido RBAC
  { clave: "usuarios.telefono", grupo: "usuarios", descripcion: "Dar acceso a un usuario por su telefono" },
  { clave: "notas.editar", grupo: "notas", descripcion: "Crear, editar y borrar notas de un chat" },
  { clave: "marcas.editar", grupo: "marcas", descripcion: "Poner y quitar marcas en mensajes" },
  { clave: "ia.usar", grupo: "ia", descripcion: "Usar las herramientas de IA del chat" },
  { clave: "enlaces.crear", grupo: "enlaces", descripcion: "Crear enlaces cortos" },
  { clave: "csat.enviar", grupo: "csat", descripcion: "Enviar una encuesta de calidad a un cliente" },
  { clave: "csat.forzar", grupo: "csat", descripcion: "Reenviar una encuesta aunque ya se haya enviado" },
  { clave: "resumenes.generar", grupo: "resumenes", descripcion: "Generar resumenes de conversaciones" },
  { clave: "reportes.ver", grupo: "reportes", descripcion: "Ver reportes y observaciones del auditor" },
  { clave: "apps.administrar", grupo: "apps", descripcion: "Crear y editar apps (negocios) y su ficha publica" },
  { clave: "catalogo.editar", grupo: "catalogo", descripcion: "Editar el catalogo de productos y servicios" },
  { clave: "pagos.ver", grupo: "pagos", descripcion: "Ver los pagos de la app" },
  { clave: "pagos.verificar", grupo: "pagos", descripcion: "Verificar pagos por transferencia y efectivo" },
  { clave: "grupos.globales", grupo: "grupos", descripcion: "Administrar grupos globales de chats" },
];

/** Grupo al que pertenece cada accion. */
const GRUPO: Record<string, string> = Object.fromEntries(ACCIONES_SEMILLA.map((a) => [a.clave, a.grupo]));

/** Las acciones de un grupo (azucar para escribir la matriz sin repetir el prefijo a mano). */
function grupo(nombre: string): string[] {
  return ACCIONES_SEMILLA.filter((a) => GRUPO[a.clave] === nombre).map((a) => a.clave);
}

/** TODAS las acciones del catalogo (lo que trae "*"). */
const TODAS: readonly string[] = ACCIONES_SEMILLA.map((a) => a.clave);

/**
 * MATRIZ POR DEFECTO. Propietario (ROOT) lo puede todo; gerente (ADMN_MAIN) administra la empresa pero no
 * edita matrices de permisos; admin (ADMN) administra la operacion (con el comodin); auditor vigila;
 * agente atiende la operacion; wrkr (trabajador) SOLO tiquetes (adopta, cambia estado, comenta y resuelve);
 * lector solo lee; cliente no tiene permisos (es el cliente final).
 */
export const ROLES_SEMILLA: readonly RolSemilla[] = [
  { clave: "root", nombre: "Root", etiqueta: "ROOT", nivel: 100, grupo: "sistema", descripcion: "El dueno de la empresa: todo, incluidos los permisos y los canales.", permisos: "*" },
  {
    clave: "gerente",
    grupo: "sistema",
    nombre: "Gerente",
    etiqueta: "GERENTE",
    nivel: 90,
    descripcion: "Administra la empresa y su equipo; no edita las matrices de permisos.",
    permisos: TODAS.filter((a) => a !== "permisos.editar"),
  },
  {
    clave: "admin",
    grupo: "sistema",
    nombre: "Administrador",
    etiqueta: "ADMN",
    nivel: 80,
    descripcion: "Administra la operacion de la empresa: tiene el comodin (todo permitido, incluidas las acciones que la app declare).",
    permisos: "*",
  },
  { clave: "auditor", nombre: "Auditor", etiqueta: "AUDITOR", nivel: 70, grupo: "control", descripcion: "Revisa errores, salud y metricas; no administra.", permisos: ["empresa.ver", "usuarios.ver", "metricas.ver", "errores.ver", "errores.solicitar", "reportes.ver", "salud.ver", "retencion.ver", "tiquetes.ver"] },
  {
    clave: "agente",
    nombre: "Agente",
    etiqueta: "AGENTE",
    nivel: 50,
    descripcion: "Atiende la bandeja, el chat y los tiquetes de la empresa.",
    permisos: [...grupo("inbox"), ...grupo("chat"), ...grupo("contactos"), ...grupo("prospectos"), "metricas.ver", "empresa.ver", "usuarios.ver", "notificaciones.prefs", "retencion.ver", ...grupo("tiquetes"), "csat.ver", "csat.enviar", "pagos.ver", "entrenamientos.ver", "adjuntos.subir", "notas.editar", "marcas.editar", "ia.usar", "resumenes.generar", "salud.ver"],
  },
  { clave: "wrkr", nombre: "Trabajador", etiqueta: "WRKR", nivel: 30, descripcion: "Trabajador de tiquetes: SOLO tiquetes (adopta, cambia estado, comenta y resuelve); sin conversaciones, errores ni estadisticas.", permisos: ["tiquetes.ver", "tiquetes.adoptar", "tiquetes.estado", "tiquetes.comentar", "tiquetes.cerrar"] },
  { clave: "lector", nombre: "Lector", etiqueta: "LECTURA", nivel: 20, descripcion: "Solo lectura de la bandeja y la empresa.", permisos: ["inbox.ver", "chat.ver", "contactos.ver", "empresa.ver", "tiquetes.ver"] },
  { clave: "cliente", nombre: "Cliente", etiqueta: "CLIENTE", nivel: 10, descripcion: "Cliente final: sin permisos administrativos.", permisos: [] },
];
