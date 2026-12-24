/**
 * La frontera de la base de los plugins: leer y escribir filas SIEMPRE validadas con Zod.
 *
 * POR QUÉ: lo que devuelve el motor (SQLite, PostgreSQL, D1…) es un dato EXTERNO. `porPk`/`guardar`/`fila` de DER
 * devuelven la fila tal cual; aquí se le pasa por el Zod de la fila (`ZWaNumeroFila`, `ZClienteFila`…) y se devuelve
 * el tipo derivado (`z.infer`). Si la fila no tiene la forma que el plugin espera, se falla aquí y no más tarde, con
 * un dato mal tipado corriendo por la lógica. Nada de `as Tipo` sobre datos sin validar.
 */
import type { QuerySpec } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { ValidationError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ctrl, fila, guardar, porPk } from "@Jeff-Aporta/DER/src/03-plugins/00-common/tables.ts";
import { z } from "zod";

/** Una fila por su llave primaria, validada con Zod (`null` si no está). */
export async function filaPorPk<T>(
  plugin: ServerPlugin,
  entidad: string,
  pk: Record<string, unknown>,
  esquema: z.ZodType<T>,
): Promise<T | null> {
  const f = await porPk<unknown>(plugin, entidad, pk);
  return f === null ? null : esquema.parse(f);
}

/** Las filas de una consulta, validadas con Zod. */
export async function filasDe<P, T>(
  plugin: ServerPlugin,
  entidad: string,
  consulta: QuerySpec<P>,
  esquema: z.ZodType<T>,
): Promise<T[]> {
  const pojos = await ctrl(plugin, entidad).query(consulta);
  return z.array(esquema).parse(pojos.map(fila));
}

/**
 * Inserta o cambia por llave y devuelve la fila YA GUARDADA, validada con Zod.
 *
 * POR QUÉ SE VUELVE A LEER: lo que arma `guardar` es la mezcla de lo que había con el cambio, y esa mezcla NO trae
 * las columnas que nadie tocó (ni los valores por defecto que pone el motor). La fila de verdad es la que queda en
 * la base: se relee y se valida, así el tipo que devuelve el verbo es el de una fila real.
 */
export async function guardarFila<T>(
  plugin: ServerPlugin,
  entidad: string,
  pk: Record<string, unknown>,
  datos: Record<string, unknown>,
  esquema: z.ZodType<T>,
): Promise<T> {
  await guardar<unknown>(plugin, entidad, pk, datos);
  const f = await filaPorPk(plugin, entidad, pk, esquema);
  if (f === null) throw new ValidationError(`La fila de "${entidad}" que se acaba de guardar no se puede leer`);
  return f;
}
