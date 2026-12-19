// @contexto agents/health/README.md
// @vendor Jeff-Aporta/is-webcomponents@a563b931960517bcc0ce45d1d4dedfa6d90def3d agents/plugins/iswc-salud/fns/consistencia.ts
/**
 * fns/consistencia.ts — el runner de consistencia: verificación PERIÓDICA PREVENTIVA de los casos
 * base de una API ya en funcionamiento.
 *
 * El ciclo de un caso base:
 *
 *   1. ¿Toca correr? (intervalo de la API o del caso). Si no, se omite.
 *   2. Se ejecuta el caso (comando, endpoint o función; lo aporta el consumidor).
 *   3. Si PASA: se registra (verde) y el cooldown evita repetirlo hasta el próximo intervalo.
 *   4. Si FALLA: entra en RECONFIRMACIÓN con su propio temporizador (cada `cadaMin`, durante una
 *      holgura total de `holguraMin`). Cada intento queda registrado.
 *   5. Si la falla PERSISTE al acabar la holgura: se REPORTA al sistema de errores de DER, que
 *      despierta al admin de esa API.
 */
import type { TChequeo, TOptsConsistencia, TResumenConsistencia, TSuiteConsistencia } from "../schemas.ts";
import { crearCooldownSqlite } from "./cooldown.ts";

const MS_MIN = 60_000;

const dormirReal = async (ms: number): Promise<void> => {
    await new Promise<void>((r) => setTimeout(r, ms));
};

/**
 * Corre una vuelta de consistencia de la suite y devuelve el resumen.
 * Nunca lanza por un caso que falla: un fallo se reconfirma y, si persiste, se reporta.
 */
export async function correrConsistencia(opts: TOptsConsistencia): Promise<TResumenConsistencia> {
    const ahora = opts.ahora ?? (() => Date.now());
    const dormir = opts.dormir ?? dormirReal;
    const def = opts.definicion;
    const suite = opts.suite ?? def.api;
    const cd = crearCooldownSqlite(opts.almacen, { app: def.app, contexto: "consistencia", factor: 1, now: ahora });
    const resumen: TResumenConsistencia = { app: def.app, corridos: 0, omitidos: 0, verdes: 0, rojos: 0, reportados: 0 };
    const inicioCorrida = ahora();

    for (const chequeo of def.checks) {
        const clave = `${def.app}::${chequeo.caso}`;
        if (cd.check(clave).skip) {
            resumen.omitidos += 1;
            continue;
        }
        const primer = await ejecutarCaso(opts, def, suite, chequeo, ahora);
        resumen.corridos += 1;
        if (primer.ok) {
            resumen.verdes += 1;
            cd.record(clave, intervaloMs(def, chequeo), true);
            continue;
        }
        resumen.rojos += 1;
        cd.record(clave, intervaloMs(def, chequeo), false);
        const confirmado = await reconfirmar(opts, def, suite, chequeo, primer, ahora, dormir);
        if (confirmado.ok) {
            resumen.verdes += 1;
            cd.record(clave, intervaloMs(def, chequeo), true);
            continue;
        }
        resumen.reportados += 1;
        if (opts.reportar) {
            await opts.reportar({
                app: def.app,
                api: def.api,
                caso: chequeo.caso,
                criterio: chequeo.criterio,
                admin: def.admin,
                intentos: confirmado.intentos,
                detalle: confirmado.detalle,
                evidencia: confirmado.evidencia,
            });
        }
    }

    const fin = ahora();
    opts.almacen.registrarCorrida({
        app: def.app,
        contexto: "consistencia",
        suite,
        estado: resumen.rojos > 0 ? "rojo" : "verde",
        inicio: inicioCorrida,
        fin,
        duracionMs: fin - inicioCorrida,
        detalle: `corridos=${resumen.corridos} omitidos=${resumen.omitidos} verdes=${resumen.verdes} rojos=${resumen.rojos} reportados=${resumen.reportados}`,
    });

    return resumen;
}

/** El intervalo del caso (el de la API si el caso no trae el suyo). */
function intervaloMs(def: TSuiteConsistencia, chequeo: TChequeo): number {
    const minutos = chequeo.intervaloMin ?? def.intervaloMin;
    return minutos * MS_MIN;
}

/** Ejecuta un caso y lo registra en el SQLite de logs. */
async function ejecutarCaso(
    opts: TOptsConsistencia,
    def: TSuiteConsistencia,
    suite: string,
    chequeo: TChequeo,
    ahora: () => number,
): Promise<{ ok: boolean; detalle: string; evidencia?: string; duracionMs: number }> {
    const inicio = ahora();
    let ok = false;
    let detalle = "";
    let evidencia: string | undefined;
    try {
        const res = await opts.ejecutar(chequeo);
        ok = res.ok;
        detalle = res.detalle ?? "";
        evidencia = res.evidencia;
    } catch (e) {
        ok = false;
        detalle = e instanceof Error ? e.message : String(e);
    }
    const fin = ahora();
    const duracionMs = fin - inicio;
    opts.almacen.registrarChequeo({
        app: def.app,
        contexto: "consistencia",
        suite,
        caso: chequeo.caso,
        estado: ok ? "verde" : "rojo",
        inicio,
        fin,
        duracionMs,
        detalle,
        evidencia,
        proxima: fin + intervaloMs(def, chequeo),
    });
    return { ok, detalle, evidencia, duracionMs };
}

/**
 * Reconfirma un fallo: cada `cadaMin`, durante una holgura total de `holguraMin`.
 * Si un intento pasa, la falla se cierra (verde). Si la holgura se acaba con el fallo vivo, la
 * falla queda CONFIRMADA (la reporta el runner).
 */
async function reconfirmar(
    opts: TOptsConsistencia,
    def: TSuiteConsistencia,
    suite: string,
    chequeo: TChequeo,
    primer: { detalle: string; evidencia?: string },
    ahora: () => number,
    dormir: (ms: number) => Promise<void>,
): Promise<{ ok: boolean; intentos: number; detalle: string; evidencia?: string }> {
    const plan = chequeo.reconfirmacion;
    if (!plan) return { ok: false, intentos: 1, detalle: primer.detalle, evidencia: primer.evidencia };
    const cadaMs = plan.cadaMin * MS_MIN;
    const holguraMs = plan.holguraMin * MS_MIN;
    const inicio = ahora();
    let intentos = 1;
    let detalle = primer.detalle;
    let evidencia = primer.evidencia;
    while (ahora() - inicio < holguraMs) {
        await dormir(cadaMs);
        intentos += 1;
        const reintento = await ejecutarCaso(opts, def, suite, chequeo, ahora);
        opts.almacen.registrarReconfirmacion({
            app: def.app,
            caso: chequeo.caso,
            intento: intentos,
            inicio: ahora() - reintento.duracionMs,
            fin: ahora(),
            estado: reintento.ok ? "verde" : "rojo",
            detalle: reintento.detalle,
        });
        if (reintento.ok) return { ok: true, intentos, detalle: reintento.detalle, evidencia: reintento.evidencia };
        detalle = reintento.detalle;
        evidencia = reintento.evidencia;
    }
    return { ok: false, intentos, detalle, evidencia };
}
