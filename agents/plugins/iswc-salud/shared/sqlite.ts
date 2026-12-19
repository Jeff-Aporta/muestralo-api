// @contexto agents/health/README.md
/**
 * sqlite.ts — los tipos del motor SQLite que usa el plugin de salud.
 *
 * Vienen del `shared` del kit (is-webcomponents), que los tiene en un fichero único de tipos.
 * Aquí están solo los que necesita el plugin: el motor, la sentencia y los dos contratos de la
 * migración de cooldowns. El tipo global lo pone el consumidor (el guion de arranque).
 */

/** Los valores que una sentencia SQLite puede leer o escribir. */
export type TSqliteValor = null | number | bigint | string | Uint8Array;

/** Una sentencia preparada (la parte que usa el kit). */
export type TSqliteSentencia = {
  all(...params: TSqliteValor[]): Record<string, TSqliteValor>[];
  get(...params: TSqliteValor[]): Record<string, TSqliteValor> | undefined;
  run(...params: TSqliteValor[]): { changes: number | bigint; lastInsertRowid: number | bigint };
};

/** La base SQLite que usa el plugin de salud. */
export type TSqliteDb = { exec(sql: string): void; prepare(sql: string): TSqliteSentencia; close(): void };

/** Como se abre la base SQLite (la pone el consumidor: Node 22.5+ o Deno 2.2+). */
export type TAbrirSqlite = (rutaSqlite: string) => TSqliteDb;

declare global {
  /**
   * El motor SQLite del consumidor. Lo registra el guion de arranque ANTES de importar el runner:
   * el codigo compartido NO importa `node:sqlite` y usa este global.
   */
  var __iswcAbrirSqlite: TAbrirSqlite | undefined;
}

/** Cuántos cooldowns vigentes se importaron y cuáles se omitieron. */
export type ResultadoMigracionCooldown = { importados: number; omitidos: number; rutas: string[] };

/** La entrada del cooldown legacy (JSON): lo que hace falta para migrarla. */
export type EntradaCooldownLegacy = {
  durationMs?: number;
  okAt?: number | null;
  until: number;
  cooldownMin?: number;
  failAt?: number | null;
};
