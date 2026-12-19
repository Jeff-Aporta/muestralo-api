/**
 * schemas.ts — LOS TIPOS de los scripts de `agents/scripts/`.
 *
 * Los scripts de esta carpeta se sirven también **por CDN** y se ejecutan solos (`deno run -A <url>`), sin el
 * `import map` del repo: por eso aquí los tipos son planos y este fichero **no importa nada** (ni Zod). Los scripts
 * lo consumen con `import type`, que el runtime borra: no añade ninguna dependencia. Los `import type` de este
 * fichero también se borran en runtime: solo existen para el check de tipos.
 *
 * Qué define cada tipo:
 *
 * | Tipo                  | Script                | Qué es                                                     |
 * |-----------------------|-----------------------|------------------------------------------------------------|
 * | `TipoRepo`            | `create-app.ts`       | Uno de los cinco repos de una app (el contenedor y sus hijos). |
 * | `NodoArbol`           | `create-app.ts`       | Un nodo del árbol de ficheros que se imprime al simular.   |
 * | `Instalacion`         | `install.ts`         | Los datos de una instalación (ya validados).               |
 * | `DeclaredCapability`     | `verify-autonomy.ts`    | Una capacidad declarada en `agents/autonomia.json`.     |
 * | `CapabilityResult`      | `verify-autonomy.ts`    | El resultado de comprobar una capacidad.                |
 * | `CoincidenciaPatron`  | `verify-autonomy.ts` | Una frase que delata dependencia de un agente.          |
 * | `ReferenciaRunbook`   | `verify-autonomy.ts` | Un script que menciona un runbook.                      |
 * | `FilaError`           | `verify-errors.ts`| Una fila de `ops_errores` (lo justo: nada de datos de clientes). |
 * | `GrupoErrores`        | `verify-errors.ts`| Los errores agrupados por `huella`.                        |
 * | `AccionInvariante`    | `invariants.ts`    | Lo que se puede hacer cuando un caso base se rompe.        |
 * | `ResultadoCaso`       | `invariants.ts`    | Lo que devuelve la comprobación de un caso base.           |
 * | `CasoInvariante`      | `invariants.ts`    | Un caso base del catálogo: qué mira y qué necesita.        |
 * | `ContextoInspector`   | `invariants.ts`    | Lo que tiene el inspector a mano (base, reloj, app).       |
 * | `VeredictoCaso`       | `invariants.ts`    | El veredicto de un caso: sano, roto o no evaluable.        |
 */

import type { DatabaseSync } from "node:sqlite";
import type { AppLoaded, Environment, Secrets } from "../../src/schemas.ts";
import type { Violation } from "../../src/invariants/schemas.ts";

/** Uno de los cinco repos de una app: el contenedor (`full`) y sus cuatro hijos. */
export type TypeRepo = "full" | "cli" | "crm" | "api" | "app";

/** Un nodo del árbol de ficheros (una carpeta con sus hijos, o un archivo). */
export type NodoArbol = { hijos: Map<string, NodoArbol>; archivo: boolean };

/** Los datos de una instalación (ya validados). */
export type Install = {
  app: string;
  base: string;
  appDir: string;
  puerto: string;
  usuario: string;
  instalar: boolean;
};

/** Una capacidad declarada en `agents/autonomia.json`. */
export type DeclaredCapability = {
  id: string;
  titulo?: string;
  comprobacion?: string;
  fichero?: string;
  script?: string;
  args?: string[];
  umbral?: number;
  carpeta?: string;
  carpetas?: string[];
  excluir?: string[];
};

/** La declaración de capacidades de la app (lo que se lee de `agents/autonomia.json`). */
export type AutonomyDeclaration = {
  app?: string;
  patrones?: string[];
  capacidades?: Record<string, Omit<DeclaredCapability, "id">>;
};

/** El resultado de comprobar una capacidad. */
export type CapabilityResult = {
  id: string;
  title: string;
  ok: boolean;
  reason: string;
  file?: string;
  line?: number;
  detail?: unknown;
};

/** Una frase que delata dependencia de un agente (fichero y línea). */
export type PatternMatch = { file: string; line: number; pattern: string; text: string };

/** Un script que menciona un runbook. */
export type ReferenceRunbook = { text: string; line: number };

/** Una fila de `ops_errores` (lo justo: nada de datos de clientes ni de secretos). */
export type RowError = Record<string, unknown>;

/** Los errores agrupados por `huella` (el mismo fallo se cuenta, no se multiplica). */
export type GroupErrors = {
  huella: unknown;
  tipo: unknown;
  severidad: unknown;
  ruta: unknown;
  titulo: unknown;
  estado: unknown;
  repeticiones: number;
  fhcre: string | null;
  ierror: number;
  ids: number[];
};

/** Lo que se puede hacer cuando un caso base se rompe: solo avisar, o avisar y marcar un campo derivado. */
export type AccionInvariante = "reportar" | "reportar y marcar";

/** Lo que devuelve la comprobación de un caso base: las violaciones y si el caso se pudo comprobar. */
export type ResultadoCaso = { violaciones: Violation[]; evaluable: boolean; detalle?: string };

/** Un caso base del catálogo: qué mira, qué necesita y qué se puede hacer cuando se rompe. */
export type CasoInvariante = {
  caso: string;
  descripcion: string;
  accion: AccionInvariante;
  /** Las tablas que el caso NECESITA (si falta una, el caso no es evaluable). */
  tablas: string[][];
  comprobar: (ctx: ContextoInspector) => Promise<ResultadoCaso> | ResultadoCaso;
};

/** Lo que tiene el inspector a mano: la base (de solo lectura), el reloj, la app y la URL del API. */
export type ContextoInspector = {
  db: DatabaseSync;
  ahoraMs: number;
  ahoraIso: string;
  /** La URL base del API (sin `/api`). */
  base: string;
  /** La unidad systemd del API (o "" si no se puede mirar). */
  servicio: string;
  /** La app cargada (o `null` si el API va en modo base). */
  app: AppLoaded | null;
  /** Los secretos de la app (para el sondeo del token: nunca se imprimen). */
  secrets: Secrets;
  /** El entorno del proceso. */
  env: Environment;
};

/** El veredicto de un caso: si está sano, qué se rompió y cuánto tardó. */
export type VeredictoCaso = {
  caso: string;
  ok: boolean;
  evaluable: boolean;
  detalle: string;
  violaciones: Violation[];
  duracionMs: number;
};
