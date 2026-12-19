// @contexto agents/health/README.md
// @vendor Jeff-Aporta/is-webcomponents@a563b931960517bcc0ce45d1d4dedfa6d90def3d agents/plugins/iswc-salud/fns/cooldown.ts
/**
 * fns/cooldown.ts — el cooldown sobre SQLite y la migración del JSON legacy.
 *
 * El cooldown deja de vivir en un JSON: vive en la tabla `salud_cooldowns` del SQLite de logs, con
 * la columna `contexto` (`e2e` | `consistencia`). El JSON legacy (`.tmp/test-cooldown.json`) se
 * migra UNA vez: los cooldowns VIGENTES se conservan tal cual (mismo `until`), así que el gate
 * respeta el cooldown que ya tenía.
 */
import type { TAlmacenSalud, TCooldown, Contexto, TCooldownSqlite, TDecisionCooldown, TResultadoMigracion } from "../schemas.ts";
import { FACTOR_COOLDOWN } from "../schemas.ts";
import { migrarCooldownsJsonSqlite } from "../shared/salud-sqlite.ts";

/**
 * Crea el cooldown de un contexto (`e2e` o `consistencia`) sobre el SQLite de logs.
 * `factor` es el multiplicador del cooldown (1440 por defecto: 1 min de verde -> 24 h).
 */
export function crearCooldownSqlite(
    almacen: TAlmacenSalud,
    opciones: { app: string; contexto: Contexto; factor?: number; now?: () => number },
): TCooldownSqlite {
    const factor = opciones.factor ?? FACTOR_COOLDOWN;
    const ahora = opciones.now ?? (() => Date.now());

    const check = (clave: string): TDecisionCooldown => {
        const fila = almacen.leerCooldown(opciones.app, opciones.contexto, clave);
        const t = ahora();
        if (fila && fila.until > t) return { skip: true, until: fila.until, remainingMs: fila.until - t };
        return { skip: false, until: fila?.until ?? -1, remainingMs: 0 };
    };

    const record = (clave: string, duracionMs: number, ok: boolean, factorCooldown = 1): void => {
        const t = ahora();
        const ms = Math.max(0, Math.round(duracionMs * factor * factorCooldown));
        almacen.guardarCooldown({
            app: opciones.app,
            contexto: opciones.contexto,
            clave,
            duracionMs: ms,
            okAt: ok ? t : null,
            until: ok ? t + ms : -1,
            failAt: ok ? null : t,
        });
    };

    const leer = (clave: string): TCooldown | null => almacen.leerCooldown(opciones.app, opciones.contexto, clave);

    return { check, record, leer };
}

/**
 * Migra el cooldown legacy (JSON) al SQLite de logs.
 *
 * - Los cooldowns VIGENTES se conservan con su `until` intacto: el gate sigue saltándose lo que ya
 *   se había saltado (y solo eso).
 * - Una entrada con `until` vencido no se importa (ya no aplica): se cuenta como omitida.
 * - La migración es idempotente: repetirla no cambia nada.
 */
export function migrarCooldownsJson(
    almacen: TAlmacenSalud,
    opciones: { rutaJson: string; app: string; contexto?: Contexto; now?: () => number },
): TResultadoMigracion {
    return migrarCooldownsJsonSqlite(almacen.db, { rutaJson: opciones.rutaJson, app: opciones.app, contexto: opciones.contexto, now: opciones.now });
}
