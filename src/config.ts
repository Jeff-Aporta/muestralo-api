/**
 * config.ts — EL ARCHIVO DE APP (la configuración por app).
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
 */

/** Nombres que se aceptan para el archivo de app (en este orden). */
export const NOMBRES_ARCHIVO_APP = ["app.json", "app.config.json"] as const;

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
};

/** Lo que se lee del archivo, antes de aplicar los valores por defecto. */
export type ArchivoAppCrudo = {
  nombre?: unknown;
  prefijo?: unknown;
  root?: unknown;
  extension?: unknown;
  puerto?: unknown;
  adminUsuario?: unknown;
  basePublica?: unknown;
};

/** Prefijos válidos: minúscula, dígitos y guiones; empieza por letra o dígito. */
export const PREFIJO_VALIDO = /^[a-z0-9][a-z0-9-]*$/;

/** Puerto por defecto cuando el archivo de app no dice otro. */
export const PUERTO_POR_DEFECTO = 8431;

/** Error de configuración: el mensaje dice QUÉ falta, para no dejar al operador adivinando. */
export class ErrorConfigApp extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = "ErrorConfigApp";
  }
}

/** Valida el archivo de app y devuelve la configuración completa (con los valores por defecto aplicados). */
export function validarArchivoApp(datos: unknown): ArchivoApp {
  if (!datos || typeof datos !== "object") throw new ErrorConfigApp("El archivo de app debe ser un objeto JSON.");
  const crudo = datos as ArchivoAppCrudo;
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
