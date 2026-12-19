import type { ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";

/**
 * schemas.ts (invariants) — los TIPOS del catálogo de casos base de inconsistencia de `muestralo-api`: las filas que
 * mira el inspector y la violación que devuelve cada detector.
 *
 * Los tipos viven aquí (y no en los casos) para que la lógica sea solo lógica: las funciones de `cases.ts` son PURAS
 * (reciben filas, devuelven violaciones) y no saben nada del API ni de la base de datos.
 *
 * El QUÉ (qué es cada caso, de dónde salen sus datos y a quién se avisa) está en
 * `agents/specs/invariants-muestralo-api.md`; el inspector que las corre (y que sí abre la base) está en
 * `agents/scripts/invariants.ts`.
 */

/** Una violación de un caso base: qué se rompió, sobre qué objeto y por qué (con su huella: la que deduplica). */
export type Violation = { caso: string; objeto: string; detalle: string; huella: string };

/** El sondeo de la salud: lo que respondió el endpoint y qué dice el servicio del sistema. */
export type HealthProbe = { http: number; servicio: string };

/** Un plugin declarado en el ensamblado (la base lo declara; la app puede pedir transversales). */
export type DeclaredPlugin = { clave: string };

/** Un plugin que el API dice haber montado (la lista de `GET /api/info`). */
export type LoadedPlugin = { clave: string };

/** Una entidad declarada por el ensamblado: su tabla física y las columnas que declara. */
export type DeclaredEntity = { tabla: string; columnas: string[] };

/** Una tabla que existe en la base desplegada: su nombre y sus columnas reales. */
export type DeployedTable = { tabla: string; columnas: string[] };

/** Una fila de `ops_errores` (lo justo: nada de datos de clientes). */
export type RowError = { ierror: number; titulo: string | null; estado: string | null; huella: string | null; fhcre: string | null; repeticiones: number };

/** Una fila de `id_acciones` (el catálogo de acciones). */
export type RowAction = { clave: string };

/** Una fila de `id_matriz` (una celda del permiso de un rol sobre una acción). */
export type RowMatrix = { irol: string; clave: string };

/** Un evento de pago (`pag_eventos`): el estado anterior y el nuevo. */
export type RowPaymentEvent = { estadoAnterior: string | null; estado: string };

/** Una fila de `ops_tks` (la operación): su paso actual y el vencimiento del SLA de ese paso. */
export type RowTicket = { id: string; titulo: string | null; estado: string; paso: string | null; fhsla: string | null; bfinalizado: number };

/** El sondeo del token: la respuesta que dio el API a una petición con un token vencido. */
export type TokenProbe = { url: string; estado: number };

/** Las transiciones de pago canónicas: de un estado, a qué estados se puede ir. */
export type PaymentTransitions = Record<string, readonly string[]>;

/** Lo que el ensamblado declara de una app: sus transversales y sus plugins. */
export type DeclaredAssembly = {
  /** Los transversales que la app pide (por su clave). */
  transversales?: string[];
  /** Los plugins de la app (los que registró en su extensión): ya montados. */
  pluginsApp?: ServerPlugin[];
};
