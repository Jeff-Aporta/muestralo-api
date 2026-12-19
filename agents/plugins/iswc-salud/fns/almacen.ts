// @contexto agents/health/README.md
// @vendor Jeff-Aporta/is-webcomponents@a563b931960517bcc0ce45d1d4dedfa6d90def3d agents/plugins/iswc-salud/fns/almacen.ts
/**
 * fns/almacen.ts — el SQLite de logs de tests (el almacén).
 *
 * UN solo fichero por app con las DOS tablas de contexto (`e2e` y `consistencia`) más las de soporte:
 * `salud_corridas`, `salud_chequeos`, `salud_cooldowns` y `salud_reconfirmaciones`. La columna
 * `contexto` filtra. Todo lo que se registra se purga a los 30 días (`DIAS_RETENCION`).
 *
 * El motor es `node:sqlite` (Node y Deno). El fichero se puede trackear en el repo de la app: es el
 * histórico de tests, no el estado de la app.
 */

import type { TAlmacenSalud, TCooldown, Contexto, TCorrida, TFilaChequeo, TReconfirmacionFila } from "../schemas.ts";
import { RETENCION_DEFECTO } from "../schemas.ts";
import { abrirLogsSqlite, TABLAS_SALUD } from "../shared/salud-sqlite.ts";

const MS_DIA = 86_400_000;

const texto = (v: unknown): string | null => (typeof v === "string" ? v : null);
const entero = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));

/**
 * Abre (o crea) el SQLite de logs de una app y devuelve el almacén.
 * `rutaSqlite` es el fichero; `diasRetencion` governs la purga (30 por defecto).
 */
export function abrirAlmacen(rutaSqlite: string, opciones: { diasRetencion?: number; ahora?: number } = {}): TAlmacenSalud {
    const db = abrirLogsSqlite(rutaSqlite);
    const dias = opciones.diasRetencion ?? RETENCION_DEFECTO;

    const registrarCorrida = (corrida: TCorrida): number => {
        db.prepare("INSERT INTO salud_corridas (app, contexto, suite, estado, inicio, fin, duracion_ms, detalle) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(
            corrida.app,
            corrida.contexto,
            corrida.suite,
            corrida.estado,
            corrida.inicio,
            corrida.fin,
            corrida.duracionMs,
            corrida.detalle ?? null,
        );
        return Number(db.prepare("SELECT last_insert_rowid() AS id").get()?.id ?? 0);
    };

    const registrarChequeo = (chequeo: TFilaChequeo, corrida?: number): number => {
        db.prepare("INSERT INTO salud_chequeos (corrida, app, contexto, suite, caso, estado, inicio, fin, duracion_ms, detalle, evidencia, proxima) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
            corrida ?? null,
            chequeo.app,
            chequeo.contexto,
            chequeo.suite,
            chequeo.caso,
            chequeo.estado,
            chequeo.inicio,
            chequeo.fin,
            chequeo.duracionMs,
            chequeo.detalle ?? null,
            chequeo.evidencia ?? null,
            chequeo.proxima ?? null,
        );
        return Number(db.prepare("SELECT last_insert_rowid() AS id").get()?.id ?? 0);
    };

    const registrarReconfirmacion = (fila: TReconfirmacionFila): number => {
        db.prepare("INSERT INTO salud_reconfirmaciones (app, caso, intento, inicio, fin, estado, detalle) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
            fila.app,
            fila.caso,
            fila.intento,
            fila.inicio,
            fila.fin,
            fila.estado,
            fila.detalle ?? null,
        );
        return Number(db.prepare("SELECT last_insert_rowid() AS id").get()?.id ?? 0);
    };

    const guardarCooldown = (cooldown: TCooldown): void => {
        db.prepare("INSERT INTO salud_cooldowns (app, contexto, clave, duracion_ms, ok_at, until, fail_at, registrado) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (app, contexto, clave) DO UPDATE SET duracion_ms = excluded.duracion_ms, ok_at = excluded.ok_at, until = excluded.until, fail_at = excluded.fail_at, registrado = excluded.registrado").run(
            cooldown.app,
            cooldown.contexto,
            cooldown.clave,
            cooldown.duracionMs,
            cooldown.okAt,
            cooldown.until,
            cooldown.failAt,
            Date.now(),
        );
    };

    const leerCooldown = (app: string, contexto: Contexto, clave: string): TCooldown | null => {
        const fila = db.prepare("SELECT app, contexto, clave, duracion_ms, ok_at, until, fail_at FROM salud_cooldowns WHERE app = ? AND contexto = ? AND clave = ?").get(app, contexto, clave);
        if (!fila) return null;
        return {
            app: String(fila.app),
            contexto: String(fila.contexto) as Contexto,
            clave: String(fila.clave),
            duracionMs: entero(fila.duracion_ms),
            okAt: fila.ok_at === null ? null : entero(fila.ok_at),
            until: entero(fila.until),
            failAt: fila.fail_at === null ? null : entero(fila.fail_at),
        };
    };

    const cooldowns = (app: string, contexto: Contexto): TCooldown[] => {
        const filas = db.prepare("SELECT app, contexto, clave, duracion_ms, ok_at, until, fail_at FROM salud_cooldowns WHERE app = ? AND contexto = ? ORDER BY clave").all(app, contexto);
        return filas.map((f) => ({
            app: String(f.app),
            contexto: String(f.contexto) as Contexto,
            clave: String(f.clave),
            duracionMs: entero(f.duracion_ms),
            okAt: f.ok_at === null ? null : entero(f.ok_at),
            until: entero(f.until),
            failAt: f.fail_at === null ? null : entero(f.fail_at),
        }));
    };

    const filaChequeo = (f: Record<string, unknown>): TFilaChequeo => ({
        app: String(f.app),
        contexto: String(f.contexto) as Contexto,
        suite: String(f.suite),
        caso: String(f.caso),
        estado: String(f.estado) as TFilaChequeo["estado"],
        inicio: entero(f.inicio),
        fin: entero(f.fin),
        duracionMs: entero(f.duracion_ms),
        detalle: texto(f.detalle),
        evidencia: texto(f.evidencia),
        proxima: f.proxima === null ? null : entero(f.proxima),
    });

    const ultimoChequeo = (app: string, contexto: Contexto, caso: string): TFilaChequeo | null => {
        const f = db.prepare("SELECT app, contexto, suite, caso, estado, inicio, fin, duracion_ms, detalle, evidencia, proxima FROM salud_chequeos WHERE app = ? AND contexto = ? AND caso = ? ORDER BY fin DESC LIMIT 1").get(app, contexto, caso);
        return f ? filaChequeo(f as Record<string, unknown>) : null;
    };

    const historialChequeo = (app: string, contexto: Contexto, caso: string, limite = 50): TFilaChequeo[] => {
        const filas = db.prepare("SELECT app, contexto, suite, caso, estado, inicio, fin, duracion_ms, detalle, evidencia, proxima FROM salud_chequeos WHERE app = ? AND contexto = ? AND caso = ? ORDER BY fin DESC LIMIT ?").all(app, contexto, caso, limite);
        return filas.map((f) => filaChequeo(f as Record<string, unknown>));
    };

    const purgar = (dias: number, ahora = Date.now()): number => {
        const limite = ahora - dias * MS_DIA;
        let total = 0;
        for (const tabla of Object.keys(TABLAS_SALUD)) {
            const res = db.prepare(`DELETE FROM ${tabla} WHERE ${TABLAS_SALUD[tabla] ?? "fin"} < ?`).run(limite);
            total += Number(res.changes ?? 0);
        }
        return total;
    };

    const contar = (tabla: string): number => {
        if (!Object.keys(TABLAS_SALUD).includes(tabla)) return 0;
        return entero(db.prepare(`SELECT COUNT(*) AS n FROM ${tabla}`).get()?.n ?? 0);
    };

    const contarContexto = (tabla: string, contexto: Contexto): number => {
        if (!Object.keys(TABLAS_SALUD).includes(tabla)) return 0;
        if (tabla === "salud_cooldowns") {
            return entero(db.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE contexto = ?`).get(contexto)?.n ?? 0);
        }
        return entero(db.prepare(`SELECT COUNT(*) AS n FROM ${tabla} WHERE contexto = ?`).get(contexto)?.n ?? 0);
    };

    const cerrar = (): void => db.close();

    purgar(dias, opciones.ahora ?? Date.now());

    return { db, registrarCorrida, registrarChequeo, registrarReconfirmacion, guardarCooldown, leerCooldown, cooldowns, ultimoChequeo, historialChequeo, purgar, contar, contarContexto, cerrar };
}
