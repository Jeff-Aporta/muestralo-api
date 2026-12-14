/**
 * public-controllers.ts — EL ENDPOINT ÚNICO DE LOS CONTROLLERS DE CLIENTE.
 *
 * DER trae un plugin (`public-controllers`) que sirve por UN SOLO endpoint (`GET {base}/public-controllers`) los
 * controllers de cliente que DER genera del estado montado en el servidor:
 *
 * - el **manifiesto** (JSON): el contrato del servidor, el núcleo y los módulos;
 * - el **núcleo** (`core.<hash>.js`): el lado cliente de DER + zod, UNA sola copia (un solo `registry`);
 * - un **módulo ESM** (`<modulo>.<hash>.js`) por plugin montado y por las entidades de la app.
 *
 * Para qué: para que un front NO tenga que traer su propia copia (vendor) del lado cliente de DER. Lo carga desde
 * el API (import del módulo ES o `<script type="module" src="...">`).
 *
 * AQUÍ NO SE VERSIONA NADA DEL NÚCLEO: la base importa DER por CDN con un SHA fijo, así que el núcleo se baja de
 * ese pin por HTTP (una vez, a memoria) y el artefacto que genera el runtime se cachea también en memoria. Si el
 * `deno.json` cambia de pin, el núcleo cambia con él: no hay dos copias que puedan desincronizarse.
 *
 * Hoja de DER: https://cdn.jsdelivr.net/gh/Jeff-Aporta/DER@<pin>/docs/050-Plugins/270-Public-controllers.md
 */

import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import { publicControllersServer } from "@Jeff-Aporta/DER/src/02-controllers/public-controllers/server.ts";
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";

/**
 * El nombre del módulo de las entidades PROPIAS de la app (las que registró en su extensión).
 *
 * En el catálogo del sistema (`src/der.ts`) ese mismo conjunto de entidades es el sistema `app`: el módulo que las
 * publica en el manifiesto se llama igual, para que el front no tenga que adivinar.
 */
export const DOMINIO_APP = "app";

/** El texto del núcleo de DER: se baja del pin una vez y queda en memoria (lo usa el plugin para armar los módulos). */
let nucleoEnMemoria: string | null = null;

/**
 * La URL del núcleo de DER (`core.js`): la del pin que declara el `deno.json` de la base (el import map).
 *
 * No está escrita a mano a propósito: si el pin sube, esta URL sube con él (un solo sitio donde cambiarlo).
 */
export function urlDelNucleo(): URL {
  return new URL(import.meta.resolve("@Jeff-Aporta/DER/src/02-controllers/public-controllers/core.js"));
}

/**
 * El texto del núcleo de DER.
 *
 * Se lee del pin por HTTP (que es como lo consume la base: DER por CDN). Si algún día el import fuera local, se lee
 * del disco. El núcleo cachea su cabecera (`der`, `zod`, `plugins`), que es lo que el manifiesto publica.
 */
export async function textoDelNucleo(): Promise<string> {
  if (nucleoEnMemoria !== null) return nucleoEnMemoria;
  const url = urlDelNucleo();
  const respuesta = url.protocol === "file:" ? null : await fetch(url);
  if (!respuesta) {
    nucleoEnMemoria = await Deno.readTextFile(url);
    return nucleoEnMemoria;
  }
  if (!respuesta.ok) throw new Error(`public-controllers: el núcleo de DER no se pudo bajar (${respuesta.status})`);
  nucleoEnMemoria = await respuesta.text();
  return nucleoEnMemoria;
}

/**
 * El plugin de `public-controllers`, montado con la base de datos de la app.
 *
 * - `cfg.dominio`: el nombre del módulo de las entidades propias (`app`);
 * - `services.nucleo`: el texto del núcleo (la base no tiene disco con el `core.js` del pin: lo baja por HTTP).
 *
 * No hay artefacto (ni `public-controllers.gen.json`): esta API es solo Deno, así que el runtime genera el manifiesto
 * del estado montado. DER lo resuelve **una vez por router** y lo sirve de memoria: la primera petición paga la
 * generación y las siguientes son un mapa ya hecho.
 */
export function crearPluginPublicControllers(db: Database): ServerPlugin {
  return createServer(publicControllersServer, {
    db,
    cfg: { dominio: DOMINIO_APP },
    services: { nucleo: textoDelNucleo },
  });
}
