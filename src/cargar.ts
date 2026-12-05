/**
 * cargar.ts — CARGAR LA APP (su archivo y su extensión).
 *
 * El proceso no sabe de antemano qué app sirve: lo lee del entorno.
 *
 * - `MUESTRALO_APP_DIR` (o `--app-dir=<ruta>`): la carpeta del repo de la API de la app. Dentro están
 *   `app.json` (el archivo de app) y, si la app lo declara, `extension.ts` (su punto de extensión).
 * - Sin nada de eso: el proceso arranca en MODO BASE (la base pelada, sin negocio). Sirve para comprobar que
 *   la base está viva; no es una app.
 */

import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { cargarArchivoApp } from "./config.ts";
import type { ArchivoApp } from "./config.ts";
import type { ExtensionApp } from "./extension.ts";
import { EXTENSION_VACIA } from "./extension.ts";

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

/** La configuración de la base pelada (modo base). */
export function configModoBase(): ArchivoApp {
  return {
    nombre: "muestralo-api",
    prefijo: "base",
    root: "./root",
    puerto: 8431,
    adminUsuario: "root",
    basePublica: "http://127.0.0.1:8431/api",
  };
}

/** Carga el módulo de extensión de la app (si el archivo de app lo declara). */
export async function cargarExtension(config: ArchivoApp, dir: string): Promise<ExtensionApp> {
  if (!config.extension) return EXTENSION_VACIA;
  const ruta = resolve(dir, config.extension);
  let modulo: Record<string, unknown>;
  try {
    modulo = (await import(pathToFileURL(ruta).href)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(
      `No se pudo cargar la extensión de la app («${ruta}»): ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  const candidato = (modulo["extension"] ?? modulo["default"] ?? modulo) as ExtensionApp;
  if (!candidato || typeof candidato !== "object") {
    throw new Error(`La extensión de la app («${ruta}») no exporta un objeto de extensión.`);
  }
  return candidato;
}

/** Carga la app de una carpeta (su archivo y su extensión). */
export async function cargarApp(dir: string): Promise<AppCargada> {
  const config = await cargarArchivoApp(dir);
  const extension = await cargarExtension(config, dir);
  return { config, extension, dir, modoBase: false };
}

/** La carpeta de la app que hay que servir: la del entorno, la de la línea de órdenes o la de este directorio. */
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
  for (const nombre of ["app.json", "app.config.json"]) {
    try {
      const info = await Deno.stat(`${dir.replace(/\/+$/, "")}/${nombre}`);
      if (info.isFile) return true;
    } catch {
      // no está: se sigue con el siguiente nombre
    }
  }
  return false;
}
