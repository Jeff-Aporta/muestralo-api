/**
 * schemas.ts — LOS TIPOS de los scripts de `agents/scripts/`.
 *
 * Los scripts de esta carpeta se sirven también **por CDN** y se ejecutan solos (`deno run -A <url>`), sin el
 * `import map` del repo: por eso aquí los tipos son planos y este fichero **no importa nada** (ni Zod). Los scripts
 * lo consumen con `import type`, que el runtime borra: no añade ninguna dependencia.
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
 */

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
