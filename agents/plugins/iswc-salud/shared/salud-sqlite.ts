// @contexto agents/health/README.md
// @vendor Jeff-Aporta/is-webcomponents@a563b931960517bcc0ce45d1d4dedfa6d90def3d src/vendor-distributions/shared/testing/salud-sqlite.ts
// @doc https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@main/agents/specs/testing.md
/**
 * salud-sqlite.ts — el SQLite de LOGS de tests, compartido por los DOS contextos (`e2e` y
 * `consistencia`). Es la única implementación del esquema: lo usan el cooldown de los tests
 * (`test-cooldown.ts`) y el plugin de salud del kit.
 *
 * Tablas: `salud_corridas`, `salud_chequeos`, `salud_cooldowns` y `salud_reconfirmaciones`. Los
 * tiempos son epoch en milisegundos (`int`): los usa el cooldown y la retención (30 días).
 *
 * Perfil: shared. Este fichero NO es un barrel: se importa directo. Imports que deben viajar con
 * él: ninguno (solo `node:sqlite` y `node:fs`).
 * Skill: agents/skills/iswc-foundation/references/07-pruebas-y-gate.md
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import type { EntradaCooldownLegacy, ResultadoMigracionCooldown, TSqliteDb } from "./sqlite.ts";

/** Días que vive un registro en el SQLite de logs antes de purgarse. */
export const DIAS_RETENCION = 30;

/** El esquema del SQLite de logs (las dos tablas de contexto y las de soporte). */
export const DDL_SALUD = `
CREATE TABLE IF NOT EXISTS salud_corridas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app TEXT NOT NULL,
  contexto TEXT NOT NULL,
  suite TEXT NOT NULL,
  estado TEXT NOT NULL,
  inicio INTEGER NOT NULL,
  fin INTEGER NOT NULL,
  duracion_ms INTEGER NOT NULL,
  detalle TEXT
);
CREATE TABLE IF NOT EXISTS salud_chequeos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  corrida INTEGER,
  app TEXT NOT NULL,
  contexto TEXT NOT NULL,
  suite TEXT NOT NULL,
  caso TEXT NOT NULL,
  estado TEXT NOT NULL,
  inicio INTEGER NOT NULL,
  fin INTEGER NOT NULL,
  duracion_ms INTEGER NOT NULL,
  detalle TEXT,
  evidencia TEXT,
  proxima INTEGER
);
CREATE TABLE IF NOT EXISTS salud_cooldowns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app TEXT NOT NULL,
  contexto TEXT NOT NULL,
  clave TEXT NOT NULL,
  duracion_ms INTEGER NOT NULL DEFAULT 0,
  ok_at INTEGER,
  until INTEGER NOT NULL,
  fail_at INTEGER,
  registrado INTEGER NOT NULL DEFAULT 0,
  UNIQUE (app, contexto, clave)
);
CREATE TABLE IF NOT EXISTS salud_reconfirmaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app TEXT NOT NULL,
  caso TEXT NOT NULL,
  intento INTEGER NOT NULL,
  inicio INTEGER NOT NULL,
  fin INTEGER NOT NULL,
  estado TEXT NOT NULL,
  detalle TEXT
);
CREATE INDEX IF NOT EXISTS ix_salud_chequeos_caso ON salud_chequeos (app, contexto, caso);
CREATE INDEX IF NOT EXISTS ix_salud_chequeos_proxima ON salud_chequeos (contexto, proxima);
CREATE INDEX IF NOT EXISTS ix_salud_corridas_inicio ON salud_corridas (contexto, inicio);
CREATE INDEX IF NOT EXISTS ix_salud_cooldowns_until ON salud_cooldowns (contexto, until);
CREATE INDEX IF NOT EXISTS ix_salud_reconfirmaciones_caso ON salud_reconfirmaciones (app, caso);
`;

/** Las tablas que se purgan por antigüedad y la columna de tiempo de cada una. */
export const TABLAS_SALUD: Record<string, string> = {
    salud_corridas: "fin",
    salud_chequeos: "fin",
    salud_cooldowns: "registrado",
    salud_reconfirmaciones: "fin",
};

/** `true` si el consumidor ha registrado el motor SQLite. */
export function hayDriverSqlite(): boolean {
    return typeof globalThis.__iswcAbrirSqlite === "function";
}

/**
 * Abre (o crea) el SQLite de logs y aplica el esquema.
 * El motor lo pone el consumidor (`globalThis.__iswcAbrirSqlite`): este codigo no importa
 * `node:sqlite` a proposito (el typecheck de un consumidor con muchos modulos se rompe si lo hace).
 */
export function abrirLogsSqlite(rutaSqlite: string): TSqliteDb {
    const abrir = globalThis.__iswcAbrirSqlite;
    if (!abrir) throw new Error("salud: el consumidor no ha registrado el motor SQLite (globalThis.__iswcAbrirSqlite)");
    mkdirSync(dirname(rutaSqlite), { recursive: true });
    const db = abrir(rutaSqlite);
    // Con varios procesos escribiendo a la vez (el gate en paralelo), SQLite devuelve SQLITE_BUSY al
    // que llega segundo: con `busy_timeout` espera a que el otro termine en vez de fallar.
    db.exec("PRAGMA busy_timeout = 15000");
    db.exec(DDL_SALUD);
    return db;
}

/** Purga los registros con más de `dias` días; devuelve cuántos se fueron. */
export function purgarLogsSqlite(db: TSqliteDb, dias = DIAS_RETENCION, ahora = Date.now()): number {
    const limite = ahora - dias * 86_400_000;
    let total = 0;
    for (const [tabla, columna] of Object.entries(TABLAS_SALUD)) {
        const res = db.prepare(`DELETE FROM ${tabla} WHERE ${columna} < ?`).run(limite);
        total += Number(res.changes ?? 0);
    }
    return total;
}

/**
 * Migra el cooldown legacy (JSON) al SQLite de logs.
 *
 * - Los cooldowns VIGENTES se conservan con su `until` intacto: el gate sigue saltándose lo mismo.
 * - Los vencidos (o los rojos, `until <= 0`) no se importan: ya no aplican.
 * - Es idempotente: repetirla no cambia nada.
 */
export function migrarCooldownsJsonSqlite(
    db: TSqliteDb,
    opciones: { rutaJson: string; app: string; contexto?: string; now?: () => number },
): ResultadoMigracionCooldown {
    const ahora = opciones.now ?? (() => Date.now());
    const contexto = opciones.contexto ?? "e2e";
    const t = ahora();
    const res: ResultadoMigracionCooldown = { importados: 0, omitidos: 0, rutas: [] };
    if (!existsSync(opciones.rutaJson)) return res;
    let crudo: unknown;
    try {
        crudo = JSON.parse(readFileSync(opciones.rutaJson, "utf8"));
    } catch {
        return res;
    }
    if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return res;
    const insertar = db.prepare("INSERT INTO salud_cooldowns (app, contexto, clave, duracion_ms, ok_at, until, fail_at, registrado) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (app, contexto, clave) DO UPDATE SET duracion_ms = excluded.duracion_ms, ok_at = excluded.ok_at, until = excluded.until, fail_at = excluded.fail_at, registrado = excluded.registrado");
    for (const [clave, valor] of Object.entries(crudo as Record<string, unknown>)) {
        if (!valor || typeof valor !== "object" || Array.isArray(valor)) {
            res.omitidos += 1;
            continue;
        }
        const e = valor as EntradaCooldownLegacy;
        if (typeof e.until !== "number" || e.until <= 0 || e.until <= t) {
            res.omitidos += 1;
            continue;
        }
        insertar.run(opciones.app, contexto, clave, e.durationMs ?? 0, e.okAt ?? null, e.until, e.failAt ?? null, t);
        res.importados += 1;
        res.rutas.push(clave);
    }
    return res;
}
