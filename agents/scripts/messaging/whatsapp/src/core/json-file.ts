/**
 * Lectura y escritura de un fichero JSON pequeño (los almacenes locales del bot: intentos, seguimiento…).
 * Si el fichero no existe o está roto, se parte del valor por defecto; escribir nunca lanza.
 */
import { logError } from "./log.ts";

/** Lee el JSON (o el valor por defecto). */
export async function readJson<T>(route: string, def: T): Promise<T> {
  try {
    return { ...def, ...JSON.parse(await Deno.readTextFile(route)) } as T;
  } catch {
    return structuredClone(def);
  }
}

/** Escribe el JSON (crea la carpeta si hace falta). */
export async function writeJson(route: string, data: unknown): Promise<void> {
  try {
    const carpeta = route.replace(/[\\/][^\\/]*$/, "");
    if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(route, JSON.stringify(data, null, 2));
  } catch (e) {
    logError("json_guardar", e, { ruta: route });
  }
}
