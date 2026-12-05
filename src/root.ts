/**
 * root.ts — LA CONVENCIÓN `root/`.
 *
 * Toda API de app (privada) tiene su carpeta `root/`: lo sensible y lo administrativo de esa app. La base
 * (este repo) no guarda NADA de la app: solo conoce la convención y la deja preparada.
 *
 * ```
 * <repo de la api de la app>/
 *   root/
 *     db/         las bases SQLite de la app (la de datos vive aquí: `app.sqlite`)
 *     md/         el contexto en markdown (lo que la app y sus agentes leen)
 *     rag/        el índice de recuperación (RAG) de la app
 *     scripts/    scripts de la app (migraciones, sembrados, mantenimiento)
 *     runbooks/   runbooks de la app (procedimientos repetibles)
 *     agentes/    instrucciones y perfiles de agentes de la app
 * ```
 *
 * Reglas:
 * - `root/db/` es la ÚNICA carpeta donde viven las bases de datos. La base de datos principal se llama `app.sqlite`.
 * - `root/` es PRIVADA de la app: no se versiona lo que tenga datos de clientes ni secretos.
 * - `root/secrets.json` (opcional, ignorado por git) tiene los secretos: la base los lee de ahí si el entorno no los da.
 *
 * Ver `agents/specs/root.md` para el detalle.
 */

import { join, resolve } from "node:path";

/** Las subcarpetas de `root/`, en el orden en que se crean. */
export const SUBCARPETAS_ROOT = ["db", "md", "rag", "scripts", "runbooks", "agentes"] as const;

/** Una subcarpeta de `root/`. */
export type SubcarpetaRoot = (typeof SUBCARPETAS_ROOT)[number];

/** Las rutas de `root/` de una app. */
export type RutasRoot = { root: string } & Record<SubcarpetaRoot, string>;

/**
 * Calcula las rutas de `root/`.
 *
 * @param root Carpeta `root/` (relativa a `base` o absoluta).
 * @param base Carpeta desde la que se resuelve una `root` relativa (la raíz del repo de la API de la app).
 */
export function rutasRoot(root: string, base?: string): RutasRoot {
  const absoluta = base ? resolve(base, root) : resolve(root);
  const rutas = { root: absoluta } as RutasRoot;
  for (const sub of SUBCARPETAS_ROOT) rutas[sub] = join(absoluta, sub);
  return rutas;
}

/** Crea `root/` y sus subcarpetas si no existen (no borra ni toca lo que ya está). */
export function prepararRoot(rutas: RutasRoot): void {
  Deno.mkdirSync(rutas.root, { recursive: true });
  for (const sub of SUBCARPETAS_ROOT) Deno.mkdirSync(rutas[sub], { recursive: true });
}

/** Ruta de una base SQLite dentro de `root/db/`. */
export function rutaSqlite(rutas: RutasRoot, nombre: string): string {
  return join(rutas.db, nombre.endsWith(".sqlite") ? nombre : `${nombre}.sqlite`);
}

/** Ruta de un fichero dentro de `root/secrets.json` (el archivo de secretos de la app). */
export function rutaSecretos(rutas: RutasRoot): string {
  return join(rutas.root, "secrets.json");
}
