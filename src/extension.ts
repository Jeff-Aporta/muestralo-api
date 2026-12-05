/**
 * extension.ts — EL PUNTO DE EXTENSIÓN.
 *
 * La base (este repo) monta lo GENÉRICO: el servidor, los plugins transversales de DER, la salud y el worker.
 * La app (su repo privado `muestralo-<prefijo>-api`) monta lo SUYO: sus entidades, sus reglas y sus rutas de
 * negocio. Para eso la base abre UNA puerta, esta.
 *
 * Lo que la app registra aquí:
 *
 * | Campo       | Para qué                                                        |
 * |-------------|-----------------------------------------------------------------|
 * | `entidades` | Las entidades de la app (se publican por el CRUD de DER).       |
 * | `reglas`    | Las reglas de negocio, con nombre: se publican en `/api/reglas`. |
 * | `rutas`     | Las rutas de negocio (las que no son CRUD).                      |
 * | `plugins`   | Plugins de DER que la app además necesita.                      |
 * | `contexto`  | Quién es la sesión y en qué ámbito actúa (el aislamiento).      |
 * | `seed`      | La siembra de la app (idempotente).                              |
 * | `tareas`    | Las tareas programadas de la app (las corre el worker).          |
 *
 * Lo que la app NO hace aquí: tocar el servidor, el worker, la salud ni los plugins genéricos. Eso es de la base.
 *
 * Los TIPOS de la extensión están en `src/schemas.ts`: aquí solo la lógica.
 */

import type { ExtensionApp } from "./schemas.ts";

export type { ContextoApp, ContextoSeed, ExtensionApp, ReglaApp, RutaApp, TareaApp } from "./schemas.ts";

/** La extensión vacía: la base funciona sola, sin app. */
export const EXTENSION_VACIA: ExtensionApp = {};

/** Normaliza una extensión (rellena lo que falte) y avisa de los nombres repetidos. */
export function normalizarExtension(extension: ExtensionApp | undefined): ExtensionApp {
  const ext = extension ?? EXTENSION_VACIA;
  const reglas = ext.reglas ?? [];
  const vistas = new Set<string>();
  for (const regla of reglas) {
    const nombre = String(regla?.nombre ?? "").trim();
    if (!nombre) throw new Error("Una regla de la app no tiene nombre.");
    if (vistas.has(nombre)) throw new Error(`La regla «${nombre}» está repetida en la app.`);
    vistas.add(nombre);
  }
  const tareas = ext.tareas ?? [];
  const vistasTarea = new Set<string>();
  for (const tarea of tareas) {
    const nombre = String(tarea?.nombre ?? "").trim();
    if (!nombre) throw new Error("Una tarea de la app no tiene nombre.");
    if (vistasTarea.has(nombre)) throw new Error(`La tarea «${nombre}» está repetida en la app.`);
    vistasTarea.add(nombre);
  }
  return { ...ext, reglas, tareas };
}
