/**
 * config.ts — LA CONFIGURACIÓN DE LA APP.
 *
 * Aquí está todo lo que dice **cómo se sirve** una app: su archivo de app, el entorno y los secretos, las rutas de
 * `root/` y la carga de la app (su archivo y su extensión). Los TIPOS están en `src/schemas.ts`; aquí solo la lógica.
 *
 * ## El archivo de app
 *
 * Cada API privada de app (`muestralo-<prefijo>-api`) declara UN archivo de app en la raíz de su repo. La base
 * (`muestralo-api`) no sabe nada de la app: solo lee ese archivo, monta los plugins genéricos de DER y deja un
 * punto de extensión abierto para que la app registre sus entidades, sus reglas y sus rutas.
 *
 * Formato (JSON, sin comentarios):
 *
 * ```json
 * {
 *   "nombre": "Nombre de la app",
 *   "prefijo": "miapp",
 *   "root": "./root",
 *   "extension": "./extension.ts",
 *   "puerto": 8431
 * }
 * ```
 *
 * - `nombre`: cómo se llama la app (lo que ve el usuario).
 * - `prefijo`: identificador corto y único en la familia (`[a-z0-9-]`). Es el prefijo de sus repos y de sus rutas.
 * - `root`: dónde vive la carpeta `root/` de la app (relativa al repo de la API o absoluta). Ver `agents/specs/root.md`.
 * - `extension`: (opcional) módulo `.ts` de la app con su punto de extensión. Si no está, la app arranca sin
 *   negocio: solo los plugins genéricos.
 * - `puerto`: (opcional) puerto HTTP. Por defecto `8431`.
 * - `adminUsuario`: (opcional) nombre del usuario administrador inicial. Por defecto `root`.
 * - `basePublica`: (opcional) URL pública de la API (la usa el acortador de URLs). Por defecto
 *   `http://127.0.0.1:<puerto>/api`.
 *
 * Lo que NO va aquí: secretos (van en el entorno o en `root/secrets.json`), datos de clientes y reglas de negocio
 * (van en el módulo de extensión de la app).
 *
 * ## El entorno y los secretos
 *
 * Los secretos NUNCA están en el repo ni en un `.md`: viven en el entorno del proceso o en `root/secrets.json`
 * (la carpeta privada de la app). La base los lee de los dos sitios y nunca los imprime.
 *
 * Regla de oro: si un secreto NO está, el API **arranca igual** (en modo degradado) y lo dice en el log. Un API
 * que no arranca por una variable que falta es un API que se cae: eso es lo que esta base evita.
 *
 * ## La convención `root/`
 *
 * ```
 * <repo de la api de la app>/
 *   root/
 *     db/         las bases SQLite de la app (la de datos vive aquí: `app.sqlite`)
 *     md/         el contexto en markdown (lo que la app y sus agentes leen)
 *     rag/        el índice de recuperación (RAG) de la app
 *     scripts/    scripts de la app (migraciones, sembrados, mantenimiento)
 *     runbooks/   runbooks de la app (procedimientos repetibles)
 *     agentes/    instrucciones y perfiles de agentes de la app
 * ```
 *
 * Reglas:
 * - `root/db/` es la ÚNICA carpeta donde viven las bases de datos. La base de datos principal se llama `app.sqlite`.
 * - `root/` es PRIVADA de la app: no se versiona lo que tenga datos de clientes ni secretos.
 * - `root/secrets.json` (opcional, ignorado por git) tiene los secretos: la base los lee de ahí si el entorno no los da.
 *
 * ## La carga de la app
 *
 * El proceso no sabe de antemano qué app sirve: lo lee del entorno.
 *
 * - `MUESTRALO_APP_DIR` (o `--app-dir=<ruta>`): la carpeta del repo de la API de la app. Dentro están
 *   `app.json` (el archivo de app) y, si la app lo declara, `extension.ts` (su punto de extensión).
 * - Sin nada de eso: el proceso arranca en MODO BASE (la base pelada, sin negocio). Sirve para comprobar que
 *   la base está viva; no es una app.
 */

import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  type AppCargada,
  type ArchivoApp,
  type CatalogoRolesApp,
  type Entorno,
  type ExtensionApp,
  type RutasRoot,
  type Secretos,
  type SubcarpetaRoot,
  SUBCARPETAS_ROOT,
  ZExtensionApp,
  ZObjetoCrudo,
} from "./schemas.ts";
import { EXTENSION_VACIA } from "./extension.ts";

export type {
  AppCargada,
  ArchivoApp,
  ArchivoAppCrudo,
  Entorno,
  RutasRoot,
  Secretos,
  SubcarpetaRoot,
} from "./schemas.ts";
export { SUBCARPETAS_ROOT } from "./schemas.ts";

// ===================================================================================== el archivo de app

/** Nombres que se aceptan para el archivo de app (en este orden). */
export const NOMBRES_ARCHIVO_APP = ["app.json", "app.config.json"] as const;

/** Prefijos válidos: minúscula, dígitos y guiones; empieza por letra o dígito. */
export const PREFIJO_VALIDO = /^[a-z0-9][a-z0-9-]*$/;

/** Puerto por defecto cuando el archivo de app no dice otro. */
export const PUERTO_POR_DEFECTO = 8431;

/**
 * El catálogo de roles por defecto de una app de Muéstralo (plugin `id-roles` de DER): `root` es GLOBAL (ve todas las
 * apps) y `admn_main` / `usr_cli` son POR APP. Vive aquí (config de muestralo), nunca en DER; el archivo de app puede
 * sustituirlo con «roles»: { "globales": [...], "app": [...] }.
 */
export const CATALOGO_ROLES_POR_DEFECTO: CatalogoRolesApp = { globales: ["root"], app: ["admn_main", "usr_cli"] };

/** Una lista de nombres de rol del archivo de app (o la de por defecto si no viene). */
function listaDeRoles(valor: unknown, porDefecto: string[], campo: string): string[] {
  if (valor === undefined) return [...porDefecto];
  if (!Array.isArray(valor) || !valor.every((r) => typeof r === "string" && /^[a-z0-9][a-z0-9_.:-]{0,79}$/.test(r))) {
    throw new ErrorConfigApp(`«roles.${campo}» debe ser una lista de nombres de rol (a-z, 0-9, _ . : -).`);
  }
  return valor.map((r) => String(r));
}

/** El catálogo de roles del archivo de app. */
function catalogoDeRoles(valor: unknown): CatalogoRolesApp {
  if (valor === undefined) {
    return { globales: [...CATALOGO_ROLES_POR_DEFECTO.globales], app: [...CATALOGO_ROLES_POR_DEFECTO.app] };
  }
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) {
    throw new ErrorConfigApp("«roles» debe ser un objeto { globales, app }.");
  }
  const globales = "globales" in valor ? valor.globales : undefined;
  const app = "app" in valor ? valor.app : undefined;
  return {
    globales: listaDeRoles(globales, CATALOGO_ROLES_POR_DEFECTO.globales, "globales"),
    app: listaDeRoles(app, CATALOGO_ROLES_POR_DEFECTO.app, "app"),
  };
}

/** Las apps visibles en la vista admin-agentes (id → nombre). */
function appsAdminDe(valor: unknown): Record<string, string> | undefined {
  if (valor === undefined) return undefined;
  if (typeof valor !== "object" || valor === null || Array.isArray(valor)) {
    throw new ErrorConfigApp("«appsAdmin» debe ser un objeto { id: nombre }.");
  }
  const salida: Record<string, string> = {};
  for (const [id, nombre] of Object.entries(valor)) {
    if (typeof nombre !== "string" || !nombre.trim()) throw new ErrorConfigApp(`«appsAdmin.${id}» debe ser un nombre.`);
    salida[id] = nombre.trim();
  }
  return salida;
}

/** Error de configuración: el mensaje dice QUÉ falta, para no dejar al operador adivinando. */
export class ErrorConfigApp extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorConfigApp";
  }
}

/** Valida el archivo de app y devuelve la configuración completa (con los valores por defecto aplicados). */
export function validarArchivoApp(datos: unknown): ArchivoApp {
  if (!datos || typeof datos !== "object" || Array.isArray(datos)) {
    throw new ErrorConfigApp("El archivo de app debe ser un objeto JSON.");
  }
  const crudo = ZObjetoCrudo.parse(datos);
  const nombre = typeof crudo.nombre === "string" ? crudo.nombre.trim() : "";
  if (!nombre) throw new ErrorConfigApp("El archivo de app necesita «nombre» (no vacío).");
  const prefijo = typeof crudo.prefijo === "string" ? crudo.prefijo.trim() : "";
  if (!prefijo) throw new ErrorConfigApp("El archivo de app necesita «prefijo» (no vacío).");
  if (!PREFIJO_VALIDO.test(prefijo)) {
    throw new ErrorConfigApp(
      `El «prefijo» «${prefijo}» no vale: solo minúsculas, dígitos y guiones (empieza por letra o dígito).`,
    );
  }
  const root = typeof crudo.root === "string" ? crudo.root.trim() : "";
  if (!root) throw new ErrorConfigApp("El archivo de app necesita «root» (la carpeta root/ de la app).");
  const extension = typeof crudo.extension === "string" ? crudo.extension.trim() : "";
  if (crudo.extension !== undefined && typeof crudo.extension !== "string") {
    throw new ErrorConfigApp("El «extension» del archivo de app debe ser una ruta (texto).");
  }
  const puerto = crudo.puerto === undefined ? PUERTO_POR_DEFECTO : Number(crudo.puerto);
  if (!Number.isInteger(puerto) || puerto < 1 || puerto > 65535) {
    throw new ErrorConfigApp(`El «puerto» del archivo de app no vale: ${String(crudo.puerto)} (de 1 a 65535).`);
  }
  const adminUsuario = typeof crudo.adminUsuario === "string" && crudo.adminUsuario.trim()
    ? crudo.adminUsuario.trim()
    : "root";
  const basePublica = typeof crudo.basePublica === "string" && crudo.basePublica.trim()
    ? crudo.basePublica.trim().replace(/\/+$/, "")
    : `http://127.0.0.1:${puerto}/api`;
  return {
    nombre,
    prefijo,
    root,
    ...(extension ? { extension } : {}),
    puerto,
    adminUsuario,
    basePublica,
    roles: catalogoDeRoles(crudo.roles),
    ...(crudo.appsAdmin !== undefined ? { appsAdmin: appsAdminDe(crudo.appsAdmin) ?? {} } : {}),
  };
}

/**
 * Lee el archivo de app de un repositorio de API de app.
 *
 * @param dir Carpeta que contiene el archivo de app (la raíz del repo `muestralo-<prefijo>-api`).
 */
export async function cargarArchivoApp(dir: string): Promise<ArchivoApp> {
  const vistos: string[] = [];
  for (const nombre of NOMBRES_ARCHIVO_APP) {
    const ruta = `${dir.replace(/\/+$/, "")}/${nombre}`;
    let texto: string;
    try {
      texto = await Deno.readTextFile(ruta);
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) {
        vistos.push(ruta);
        continue;
      }
      throw e;
    }
    let datos: unknown;
    try {
      datos = JSON.parse(texto);
    } catch (e) {
      throw new ErrorConfigApp(
        `El archivo de app «${ruta}» no es JSON válido: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    return validarArchivoApp(datos);
  }
  throw new ErrorConfigApp(
    `No hay archivo de app en «${dir}». Se buscó: ${vistos.join(", ")}. ` +
      `Crea uno con «nombre», «prefijo» y «root» (ver el README de la base).`,
  );
}

// ===================================================================================== el entorno y los secretos

/** El entorno tal como lo ve el proceso. */
export function entornoActual(): Entorno {
  return { ...Deno.env.toObject() };
}

/**
 * Lee `root/secrets.json` de la app. Si no existe o está mal, devuelve `{}` (la app arranca igual).
 * Nunca lanza: un archivo de secretos roto no puede tumbar el API.
 */
export async function leerSecretos(ruta: string): Promise<Secretos> {
  try {
    const texto = await Deno.readTextFile(ruta);
    const datos: unknown = JSON.parse(texto);
    const leido = ZObjetoCrudo.safeParse(datos);
    if (!leido.success) return {};
    const salida: Secretos = {};
    for (const [clave, valor] of Object.entries(leido.data)) {
      if (typeof valor === "string") salida[clave] = valor;
      else if (typeof valor === "number" || typeof valor === "boolean") salida[clave] = String(valor);
    }
    return salida;
  } catch {
    return {};
  }
}

/**
 * Busca un secreto: primero el entorno, después `root/secrets.json`.
 *
 * @param nombre Nombre de la variable de entorno (por ejemplo `JWT_SECRET`).
 * @param clave Clave en `root/secrets.json` (por defecto, el nombre de la variable en minúscula).
 */
export function buscarSecreto(
  nombre: string,
  env: Entorno,
  secretos: Secretos,
  clave?: string,
): string | undefined {
  const delEntorno = env[nombre]?.trim();
  if (delEntorno) return delEntorno;
  const delArchivo = secretos[clave ?? nombre.toLowerCase()]?.trim();
  return delArchivo ? delArchivo : undefined;
}

/**
 * Genera un secreto efímero (para poder arrancar sin configurarlo). No se persiste: al reiniciar, las sesiones
 * anteriores dejan de valer. Por eso el log avisa.
 */
export function secretoEfimero(longitud = 48): string {
  const bytes = new Uint8Array(Math.ceil((longitud * 3) / 4));
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, longitud);
}

// ===================================================================================== la convención root/

/**
 * Calcula las rutas de `root/`.
 *
 * @param root Carpeta `root/` (relativa a `base` o absoluta).
 * @param base Carpeta desde la que se resuelve una `root` relativa (la raíz del repo de la API de la app).
 */
export function rutasRoot(root: string, base?: string): RutasRoot {
  const absoluta = base ? resolve(base, root) : resolve(root);
  // Cada subcarpeta de la convención (`SUBCARPETAS_ROOT`): si se añade una, esto deja de compilar.
  const subcarpetas: Record<SubcarpetaRoot, string> = {
    db: join(absoluta, "db"),
    md: join(absoluta, "md"),
    rag: join(absoluta, "rag"),
    scripts: join(absoluta, "scripts"),
    runbooks: join(absoluta, "runbooks"),
    agentes: join(absoluta, "agentes"),
  };
  const rutas: RutasRoot = { root: absoluta, ...subcarpetas };
  return rutas;
}

/** Crea `root/` y sus subcarpetas si no existen (no borra ni toca lo que ya está). */
export function prepararRoot(rutas: RutasRoot): void {
  Deno.mkdirSync(rutas.root, { recursive: true });
  for (const sub of SUBCARPETAS_ROOT) Deno.mkdirSync(rutas[sub], { recursive: true });
}

/** Ruta de una base SQLite dentro de `root/db/`. */
export function rutaSqlite(rutas: RutasRoot, nombre: string): string {
  return join(rutas.db, nombre.endsWith(".sqlite") ? nombre : `${nombre}.sqlite`);
}

/** Ruta de un fichero dentro de `root/secrets.json` (el archivo de secretos de la app). */
export function rutaSecretos(rutas: RutasRoot): string {
  return join(rutas.root, "secrets.json");
}

// ===================================================================================== la carga de la app

/** La configuración de la base pelada (modo base). */
export function configModoBase(): ArchivoApp {
  return {
    nombre: "muestralo-api",
    prefijo: "base",
    root: "./root",
    puerto: 8431,
    adminUsuario: "root",
    basePublica: "http://127.0.0.1:8431/api",
    roles: { globales: [...CATALOGO_ROLES_POR_DEFECTO.globales], app: [...CATALOGO_ROLES_POR_DEFECTO.app] },
  };
}

/** El valor de una clave de un objeto (o `undefined` si no es un objeto o no la tiene): sin `as`. */
function valorDe(objeto: unknown, clave: string): unknown {
  if (typeof objeto !== "object" || objeto === null) return undefined;
  const registro: Record<string, unknown> = { ...objeto };
  return registro[clave];
}

/** Carga el módulo de extensión de la app (si el archivo de app lo declara) y lo valida en la frontera. */
export async function cargarExtension(config: ArchivoApp, dir: string): Promise<ExtensionApp> {
  if (!config.extension) return EXTENSION_VACIA;
  const ruta = resolve(dir, config.extension);
  let modulo: unknown;
  try {
    modulo = await import(pathToFileURL(ruta).href);
  } catch (e) {
    throw new Error(
      `No se pudo cargar la extensión de la app («${ruta}»): ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const candidato = valorDe(modulo, "extension") ?? valorDe(modulo, "default") ?? modulo;
  if (!candidato || typeof candidato !== "object") {
    throw new Error(`La extensión de la app («${ruta}») no exporta un objeto de extensión.`);
  }
  const leido = ZExtensionApp.safeParse(candidato);
  if (!leido.success) {
    throw new Error(
      `La extensión de la app («${ruta}») no tiene la forma de una extensión: ${
        leido.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
      }`,
    );
  }
  const extension: ExtensionApp = leido.data;
  return extension;
}

/** Carga la app de una carpeta (su archivo y su extensión). */
export async function cargarApp(dir: string): Promise<AppCargada> {
  const config = await cargarArchivoApp(dir);
  const extension = await cargarExtension(config, dir);
  return { config, extension, dir, modoBase: false };
}

/** La carpeta de la app que hay que servir: la del entorno, la de la línea de órdenes o de este directorio. */
export function carpetaDeApp(args: string[] = Deno.args): string | null {
  const bandera = args.find((a) => a.startsWith("--app-dir="));
  if (bandera) return resolve(bandera.slice("--app-dir=".length));
  const i = args.indexOf("--app-dir");
  const suelta = i >= 0 ? args[i + 1] : undefined;
  if (suelta && !suelta.startsWith("--")) return resolve(suelta);
  const delEntorno = Deno.env.get("MUESTRALO_APP_DIR");
  if (delEntorno) return resolve(delEntorno);
  return null;
}

/** Si en una carpeta hay un archivo de app. */
export async function hayArchivoDeApp(dir: string): Promise<boolean> {
  for (const nombre of NOMBRES_ARCHIVO_APP) {
    try {
      const info = await Deno.stat(`${dir.replace(/\/+$/, "")}/${nombre}`);
      if (info.isFile) return true;
    } catch {
      // no está: se sigue con el siguiente nombre
    }
  }
  return false;
}
