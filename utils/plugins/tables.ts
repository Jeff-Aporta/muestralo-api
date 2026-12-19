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
import { ctrl, fila, guardar, porPk } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { z } from "zod";

/** Una fila por su llave primaria, validada con Zod (`null` si no está). */
export async function rowPorPk<T>(
  plugin: ServerPlugin,
  entity: string,
  pk: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T | null> {
  const f = await porPk<unknown>(plugin, entity, pk);
  return f === null ? null : schema.parse(f);
}

/** Las filas de una consulta, validadas con Zod. */
export async function rowsOf<P, T>(
  plugin: ServerPlugin,
  entity: string,
  query: QuerySpec<P>,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const pojos = await ctrl(plugin, entity).query(query);
  return z.array(schema).parse(pojos.map(fila));
}

/**
 * Inserta o cambia por llave y devuelve la fila YA GUARDADA, validada con Zod.
 *
 * POR QUÉ SE VUELVE A LEER: lo que arma `guardar` es la mezcla de lo que había con el cambio, y esa mezcla NO trae
 * las columnas que nadie tocó (ni los valores por defecto que pone el motor). La fila de verdad es la que queda en
 * la base: se relee y se valida, así el tipo que devuelve el verbo es el de una fila real.
 */
export async function saveRow<T>(
  plugin: ServerPlugin,
  entity: string,
  pk: Record<string, unknown>,
  data: Record<string, unknown>,
  schema: z.ZodType<T>,
): Promise<T> {
  await guardar<unknown>(plugin, entity, pk, data);
  const f = await rowPorPk(plugin, entity, pk, schema);
  if (f === null) throw new ValidationError(`La fila de "${entity}" que se acaba de guardar no se puede leer`);
  return f;
}
