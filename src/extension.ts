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

export type { ContextApp, ContextSeed, ExtensionApp, RuleApp, AppRoot, TaskApp } from "./schemas.ts";

/** La extensión vacía: la base funciona sola, sin app. */
export const EXTENSION_EMPTY: ExtensionApp = {};

/** Normaliza una extensión (rellena lo que falte) y avisa de los nombres repetidos. */
export function normalizeExtension(extension: ExtensionApp | undefined): ExtensionApp {
  const ext = extension ?? EXTENSION_EMPTY;
  const rules = ext.reglas ?? [];
  const views = new Set<string>();
  for (const rule of rules) {
    const name = String(rule?.nombre ?? "").trim();
    if (!name) throw new Error("Una regla de la app no tiene nombre.");
    if (views.has(name)) throw new Error(`La regla «${name}» está repetida en la app.`);
    views.add(name);
  }
  const tasks = ext.tareas ?? [];
  const viewsTask = new Set<string>();
  for (const task of tasks) {
    const name = String(task?.nombre ?? "").trim();
    if (!name) throw new Error("Una tarea de la app no tiene nombre.");
    if (viewsTask.has(name)) throw new Error(`La tarea «${name}» está repetida en la app.`);
    viewsTask.add(name);
  }
  return { ...ext, reglas: rules, tareas: tasks };
}
