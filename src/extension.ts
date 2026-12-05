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
 */

import type { Entity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import type { ExtraRouteInput, ServerCtx, ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import type { HttpMethod, SecurityInput, SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";

/** Quién es la sesión y en qué ámbito (tenant) actúa. El `iambito` es lo que aísla los datos de la app. */
export type ContextoApp = {
  /** Id del usuario de la sesión (vacío si no hay sesión). */
  iusuario: string;
  /** Ámbito activo: el isolation key de la app (vacío = un solo ámbito). */
  iambito: string;
  /** Rol declarado por la app (vacío si la app no usa roles propios). */
  rol: string;
};

/** Una regla de negocio, con nombre: la base la publica (no la ejecuta: la ejecuta la app). */
export type ReglaApp = {
  /** Nombre único de la regla (`[a-z0-9._-]`). */
  nombre: string;
  /** Qué hace la regla, en una frase. */
  descripcion: string;
  /** Ámbito al que aplica (vacío = todos). */
  ambito?: string;
};

/** Una ruta de negocio de la app (la que no es el CRUD de una entidad). */
export type RutaApp = {
  /** Verbo HTTP. */
  method: HttpMethod;
  /** Ruta relativa a `/api` (sin barra inicial). */
  path: string;
  /** Puerta: `"public"` (sin sesión), `"protected"` (con sesión) o `true` (sesión + permisos). */
  security?: SecurityInput;
  /** El manejador: recibe la entrada de la ruta y el contexto de la petición. */
  handler: (input: ExtraRouteInput, ctx: ServerCtx) => unknown;
};

/** Una tarea programada de la app: la corre el worker de la base. */
export type TareaApp = {
  /** Nombre de la tarea (único). */
  nombre: string;
  /** Cron de 5 campos en UTC (igual que el de DER). */
  cron: string;
  /** Lo que hace. Si lanza, el worker lo anota y sigue: una tarea rota no tumba el API. */
  handler: () => unknown | Promise<unknown>;
};

/** Lo que la app entrega a la base: su punto de extensión. */
export type ExtensionApp = {
  /** Las entidades de la app: se publican por el CRUD de DER. */
  entidades?: Entity<any>[];
  /** Las reglas de negocio con nombre. */
  reglas?: ReglaApp[];
  /** Las rutas de negocio. */
  rutas?: RutaApp[];
  /** Plugins de DER que la app además necesita. */
  plugins?: ServerPlugin[];
  /** Quién es la sesión y en qué ámbito actúa. Sin esto, la app es de un solo ámbito. */
  contexto?: (req: Request, sesion: SessionInfo | null | undefined) => Promise<ContextoApp> | ContextoApp;
  /** La siembra de la app (idempotente): se corre después de sembrar la base. */
  seed?: (ctx: ContextoSeed) => void | Promise<void>;
  /** Las tareas programadas de la app. */
  tareas?: TareaApp[];
};

/** Lo que la base le da a la siembra de la app. */
export type ContextoSeed = {
  /** La base de datos de la app (la de `root/db/app.sqlite`). */
  db: unknown;
  /** Los plugins genéricos ya armados (por si la app necesita alguno). */
  plugins: Record<string, ServerPlugin>;
  /** La app (nombre y prefijo). */
  app: { nombre: string; prefijo: string };
};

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
