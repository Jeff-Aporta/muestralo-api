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
 *
 * El JSON de esquema de las TABLAS, CAMPOS, RELACIONES y ACCIONES de cada sistema **no se copia aquí**: lo declara
 * su plugin (en DER, por CDN) y `src/der.ts` lo reúne en el catálogo. Aquí está su FORMA (los tipos) y la parte
 * estática de la base: los sistemas que la base monta (`SISTEMAS_BASE`).
 */

import { z } from "zod";
import type { Entity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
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
  handler: (input: ExtraRouteInput, ctx: ServerCtx) => unknown;
};

/** Una tarea programada de la app: la corre el worker de la base. */
export type TareaApp = {
  /** Nombre de la tarea (único). */
  nombre: string;
  /** Cron de 5 campos en UTC (igual que el de DER). */
  cron: string;
  /** Lo que hace. Si lanza, el worker lo anota y sigue: una tarea rota no tumba el API. */
  handler: () => unknown | Promise<unknown>;
};

/** Lo que la app entrega a la base: su punto de extensión. */
export type ExtensionApp = {
  /** Las entidades de la app: se publican por el CRUD de DER. */
  entidades?: Entity<any>[];
  /** Las reglas de negocio con nombre. */
  reglas?: ReglaApp[];
  /** Las rutas de negocio. */
  rutas?: RutaApp[];
  /** Plugins de DER que la app además necesita. */
  plugins?: ServerPlugin[];
  /**
   * Los plugins TRANSVERSALES que la app además necesita (por su clave: los de `muestralo-api-utils`).
   *
   * La app NO los reimplementa: los pide por su clave y los monta el init de la base (`src/plugins.ts`). Si no se
   * dice nada, se montan todos los transversales que la base conoce.
   */
  transversales?: string[];
  /** Quién es la sesión y en qué ámbito actúa. Sin esto, la app es de un solo ámbito. */
  contexto?: (req: Request, sesion: SessionInfo | null | undefined) => Promise<ContextoApp> | ContextoApp;
  /** La siembra de la app (idempotente): se corre después de sembrar la base. */
  seed?: (ctx: ContextoSeed) => void | Promise<void>;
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
  /** Vistas (`GET /views/<nombre>`): la vista protegida `admin-agentes` (componente de muestralo-api-utils). */
  vistas: ServerPlugin;
};

/** Lo que aporta el componente `admin-agentes` además de su plugin de vistas: la ruta del EP de datos. */
export type AdminAgentesMontado = { vistas: ServerPlugin; ruta: ExtraRoute };

/**
 * TODOS los plugins montados: los genéricos de la base, los transversales (`muestralo-api-utils`) y los de la app.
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
   * Los plugins TRANSVERSALES que se montan (por su clave: los de `muestralo-api-utils`).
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
  controllers: Record<string, Record<string, ServerController<any>>>;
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
