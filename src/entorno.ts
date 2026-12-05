/**
 * entorno.ts — EL ENTORNO Y LOS SECRETOS.
 *
 * Los secretos NUNCA están en el repo ni en un `.md`: viven en el entorno del proceso o en `root/secrets.json`
 * (la carpeta privada de la app). La base los lee de los dos sitios y nunca los imprime.
 *
 * Regla de oro: si un secreto NO está, el API **arranca igual** (en modo degradado) y lo dice en el log. Un API
 * que no arranca por una variable que falta es un API que se cae: eso es lo que esta base evita.
 */

/** El entorno del proceso (los valores que no están, valen `undefined`). */
export type Entorno = Record<string, string | undefined>;

/** Los secretos de una app, tal como están en `root/secrets.json`. */
export type Secretos = Record<string, string | undefined>;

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
    if (!datos || typeof datos !== "object" || Array.isArray(datos)) return {};
    const salida: Secretos = {};
    for (const [clave, valor] of Object.entries(datos as Record<string, unknown>)) {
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
