/**
 * worker.ts — EL WORKER (el proceso que no se cae).
 *
 * El API de una app es un servicio de larga vida: además de servir peticiones, corre tareas programadas (las de
 * la base y las que registre la app). Este archivo es el supervisor de esas tareas.
 *
 * Las reglas del supervisor (son la razón de existir):
 *
 * 1. **Una tarea que falla no tumba el API.** El error se anota, se avisa por log y se sigue.
 * 2. **Una tarea lenta no se solapa consigo misma.** Si la anterior sigue viva, la nueva espera.
 * 3. **El worker no depende de nadie.** No usa red, ni servicios externos, ni librerías raras: solo el reloj.
 * 4. **El reinicio automático es del sistema**, no de aquí: el servicio declara `Restart=always` y el watchdog
 *    manda un latido (ver `deploy/systemd/`). Si el proceso se cuelga, el watchdog lo mata y el sistema lo levanta.
 */

import { cronCoincide, validarCron } from "@Jeff-Aporta/DER/src/03-plugins/common/tareas.ts";
import type { EstadoTarea } from "./salud.ts";

/** Una tarea programada. */
export type Tarea = {
  /** Nombre único de la tarea. */
  nombre: string;
  /** Cron de 5 campos en UTC (el mismo formato que el de DER). */
  cron: string;
  /** Lo que hace. */
  handler: () => unknown | Promise<unknown>;
};

/** Las opciones del supervisor. */
export type OpcionesSupervisor = {
  /** Las tareas a correr. */
  tareas: Tarea[];
  /** Cada cuánto se mira el reloj (ms). Por defecto 30 000 (la mitad de un minuto). */
  intervaloMs?: number;
  /** El reloj (para las pruebas). Por defecto `Date.now`. */
  ahora?: () => number;
  /** Aviso de que una tarea terminó (se usa para el log). */
  alTerminar?: (tarea: Tarea, ok: boolean, error: string | null) => void;
};

/** El intervalo por defecto del reloj del supervisor. */
export const INTERVALO_SUPERVISOR_MS = 30_000;

/** El supervisor de tareas. */
export class Supervisor {
  readonly #tareas = new Map<string, Tarea>();
  readonly #estado = new Map<string, EstadoTarea>();
  readonly #corriendo = new Set<string>();
  readonly #ahora: () => number;
  readonly #intervaloMs: number;
  readonly #alTerminar?: (tarea: Tarea, ok: boolean, error: string | null) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #minuto: string | null = null;

  constructor(o: OpcionesSupervisor) {
    this.#ahora = o.ahora ?? (() => Date.now());
    this.#intervaloMs = o.intervaloMs ?? INTERVALO_SUPERVISOR_MS;
    this.#alTerminar = o.alTerminar;
    for (const tarea of o.tareas) {
      if (this.#tareas.has(tarea.nombre)) throw new Error(`La tarea «${tarea.nombre}» está repetida.`);
      validarCron(tarea.cron);
      this.#tareas.set(tarea.nombre, tarea);
      this.#estado.set(tarea.nombre, {
        nombre: tarea.nombre,
        cron: tarea.cron,
        ultimo: null,
        ultimoOk: null,
        ejecuciones: 0,
        fallos: 0,
        ultimoError: null,
      });
    }
  }

  /** Los nombres de las tareas que el supervisor conoce. */
  get nombres(): string[] {
    return [...this.#tareas.keys()];
  }

  /** El estado de cada tarea. */
  estado(): EstadoTarea[] {
    return [...this.#estado.values()].map((e) => ({ ...e }));
  }

  /** Corre una tarea ahora (a mano). Lanza si la tarea no existe; si la tarea falla, devuelve el error. */
  async ejecutar(nombre: string): Promise<unknown> {
    const tarea = this.#tareas.get(nombre);
    if (!tarea) throw new Error(`No hay tarea «${nombre}».`);
    return await this.#correr(tarea);
  }

  /** Mira el reloj y corre las tareas cuyo cron coincide con el minuto actual (una vez por minuto). */
  async revisar(): Promise<void> {
    const ahora = this.#ahora();
    const fecha = new Date(ahora);
    const minuto =
      `${fecha.getUTCFullYear()}-${fecha.getUTCMonth()}-${fecha.getUTCDate()}-${fecha.getUTCHours()}-${fecha.getUTCMinutes()}`;
    if (minuto === this.#minuto) return;
    this.#minuto = minuto;
    for (const tarea of this.#tareas.values()) {
      let coincide = false;
      try {
        coincide = cronCoincide(tarea.cron, fecha);
      } catch {
        coincide = false;
      }
      if (!coincide) continue;
      // `await` en serie: las tareas no se pisan. Si una se cuelga, las de después esperan (y el watchdog avisa).
      await this.#correr(tarea);
    }
  }

  /** Arranca el reloj del supervisor. */
  iniciar(): void {
    if (this.#timer !== null) return;
    this.#timer = setInterval(() => {
      void this.revisar().catch((e) => {
        console.error("[muestralo-api] el supervisor falló:", e instanceof Error ? e.message : String(e));
      });
    }, this.#intervaloMs);
    (this.#timer as unknown as { unref?: () => void }).unref?.();
  }

  /** Para el reloj del supervisor. */
  detener(): void {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Corre una tarea y anota el resultado. Nunca lanza: el API no se cae por una tarea. */
  async #correr(tarea: Tarea): Promise<unknown> {
    const estado = this.#estado.get(tarea.nombre);
    if (this.#corriendo.has(tarea.nombre)) {
      console.warn(`[muestralo-api] la tarea «${tarea.nombre}» ya está corriendo: no se solapa.`);
      return undefined;
    }
    this.#corriendo.add(tarea.nombre);
    const started = this.#ahora();
    try {
      const salida = await tarea.handler();
      if (estado) {
        estado.ejecuciones++;
        estado.ultimo = new Date(this.#ahora()).toISOString();
        estado.ultimoOk = true;
        estado.ultimoError = null;
      }
      this.#alTerminar?.(tarea, true, null);
      return salida;
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (estado) {
        estado.ejecuciones++;
        estado.fallos++;
        estado.ultimo = new Date(this.#ahora()).toISOString();
        estado.ultimoOk = false;
        estado.ultimoError = mensaje.slice(0, 500);
      }
      console.error(
        `[muestralo-api] la tarea «${tarea.nombre}» falló (tras ${this.#ahora() - started} ms): ${mensaje}`,
      );
      this.#alTerminar?.(tarea, false, mensaje);
      return undefined;
    } finally {
      this.#corriendo.delete(tarea.nombre);
    }
  }
}
