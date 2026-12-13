/**
 * Tipos transversales de los plugins de este repo (el JSON que declara cada plugin).
 *
 * POR QUÉ EXISTEN: `PluginDef` (el JSON transversal de DER) declara sus entidades con `cfg?: CfgDef`, y el
 * `ServerPluginDef` (el JSON del server) las espera con `cfg?: false | CfgTableDef`. Por eso un plugin anotado como
 * `PluginDef` NO se puede usar, sin un cast, como base del JSON del server. Estas dos formas describen EXACTAMENTE lo
 * que declara un plugin de este repo (entidades privadas, sin `cfg` de tabla) y encajan en los dos lados: el cliente
 * (`createClient`) y el server (`createServer`), sin casts.
 */
import type { IrregularPath, Schema } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";

/** Una entidad del plugin: su nombre, su tabla, su esquema de columnas y su puerta (todo lo que declara un plugin de aquí). */
export type EntidadJson = {
  name: string;
  singular: string;
  plural: string;
  table: string;
  exposed: boolean;
  administrable: boolean;
  security: boolean;
  schema: Schema;
};

/** El JSON transversal de un plugin: sus entidades y sus rutas irregulares. */
export type PluginJson = {
  name: string;
  entities: Record<string, EntidadJson>;
  irregularPaths: Record<string, IrregularPath>;
};
