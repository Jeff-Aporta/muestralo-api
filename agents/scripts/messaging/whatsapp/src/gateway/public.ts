/**
 * EL CDN DEL BOT: los archivos que el bot publica, servidos por HTTP en `/cdn/<prefijo>/<ruta>`.
 *
 * QUÉ ES: el plugin `cdn` del core (la misma pieza que usa el resto de la trilogía). El bot expone su carpeta
 * `public/` (hoy: la página que resuelve los enlaces cortos) con su tipo MIME, su ETag y su caché, para que otra
 * app los importe por URL sin que el repo del bot tenga que ser público.
 *
 * Reglas (las del plugin): no se listan directorios, no se sale de la carpeta (`..` no vale) y cada archivo lleva su
 * `ETag` (con `If-None-Match` contesta 304).
 */
import { isAbsolute, join, normalize, resolve, SEPARATOR } from "@std/path";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ExtraRouteInput, ServerCtx, ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { cdnServer } from "@Jeff-Aporta/DER/src/03-plugins/dat-cdn/server.ts";
import { raizRepo } from "../core/config.ts";
import { logFailure } from "../core/log.ts";

/** El CDN del bot. */
export type Cdn = {
  /** La respuesta de un archivo del CDN (404 si el prefijo o el archivo no existen). */
  servir: (peticion: Request, prefix: string, route: string) => Promise<Response>;
};

/** El almacén de bytes: lee de la carpeta expuesta (el plugin no toca el disco). */
function storageOf(folder: string, raiz: string): { leer(route: string): Promise<{ bytes: Uint8Array } | null> } {
  const base = resolve(raiz, folder);
  return {
    async leer(route: string): Promise<{ bytes: Uint8Array } | null> {
      const destino = resolve(raiz, normalize(route));
      // Red de seguridad: el archivo tiene que estar DENTRO de la carpeta expuesta.
      if (destino !== base && !destino.startsWith(base + SEPARATOR)) return null;
      try {
        const bytes = await Deno.readFile(destino);
        return { bytes };
      } catch {
        return null;
      }
    },
  };
}

/** Monta el CDN del bot sobre la carpeta indicada. */
export function createCdn(op: { db: Database; carpeta: string; prefijo: string; raiz?: string }): Cdn {
  const raiz = op.raiz ?? raizRepo();
  const cdn = createServer(cdnServer, {
    db: op.db,
    cfg: { carpetas: [{ ruta: op.carpeta, prefijo: op.prefijo }] },
    services: { almacen: storageOf(op.carpeta, raiz) },
  }) as ServerPlugin;
  return {
    async servir(peticion, prefix, route): Promise<Response> {
      const routeCdn = cdn.routes.find((r) => r.method === "GET");
      if (!routeCdn?.handler) return new Response("El CDN no está disponible", { status: 503 });
      const url = new URL(peticion.url);
      try {
        const response = await routeCdn.handler.call(
          cdn,
          { request: peticion, params: { prefijo: prefix, ruta: route }, query: url.searchParams, body: null } as unknown as ExtraRouteInput,
          {} as ServerCtx,
        );
        return response as Response;
      } catch (e) {
        // Un archivo que no se puede servir no es un fallo del bot: se contesta 404 y se sigue.
        logFailure("cdn_error", e, { prefijo: prefix, ruta: route });
        return new Response("No encontrado", { status: 404 });
      }
    },
  };
}

/** La página que resuelve los enlaces cortos (la que el bot sirve en `/` y publica en el CDN). */
export async function resolverPage(folder = "public", raiz = raizRepo()): Promise<string> {
  const route = isAbsolute(folder) ? join(folder, "resolver.html") : join(raiz, folder, "resolver.html");
  try {
    return await Deno.readTextFile(route);
  } catch {
    // @iswc-ok: es la pagina de error que se sirve sin el kit: el texto va en HTML puro.
    return "<!doctype html><meta charset=\"utf-8\"><title>Enlace</title><p>Este enlace ya no sirve.</p>";
  }
}
