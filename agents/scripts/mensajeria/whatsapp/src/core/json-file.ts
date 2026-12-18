/**
 * Lectura y escritura de un fichero JSON pequeño (los almacenes locales del bot: intentos, seguimiento…).
 * Si el fichero no existe o está roto, se parte del valor por defecto; escribir nunca lanza.
 */
import { logError } from "./log.ts";

/** Lee el JSON (o el valor por defecto). */
export async function leerJson<T>(ruta: string, def: T): Promise<T> {
  try {
    return { ...def, ...JSON.parse(await Deno.readTextFile(ruta)) } as T;
  } catch {
    return structuredClone(def);
  }
}

/** Escribe el JSON (crea la carpeta si hace falta). */
export async function escribirJson(ruta: string, datos: unknown): Promise<void> {
  try {
    const carpeta = ruta.replace(/[\\/][^\\/]*$/, "");
    if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
    await Deno.writeTextFile(ruta, JSON.stringify(datos, null, 2));
  } catch (e) {
    logError("json_guardar", e, { ruta });
  }
}
