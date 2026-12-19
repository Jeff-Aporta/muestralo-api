/**
 * service.ts — EL SERVICIO: la salud, las tareas y el latido.
 *
 * Un API de una app es un servicio de larga vida: además de servir peticiones, corre tareas programadas (las de la
 * base y las que registre la app) y le dice al sistema que sigue vivo. Eso vive aquí, en un solo sitio.
 *
 * - **La salud** (`src/salud.ts`): `GET /api/salud` — «estoy vivo» (lo mira el watchdog del sistema);
 *   `GET /api/salud/listo` — «estoy listo» (503 si todavía no). Los dos son PÚBLICOS: no piden sesión (un watchdog no
 *   tiene usuario) y no dicen nada del negocio.
 * - **El worker** (`src/worker.ts`): el supervisor de las tareas. Sus reglas son la razón de existir:
 *   1. **Una tarea que falla no tumba el API.** El error se anota, se avisa por log y se sigue.
 *   2. **Una tarea lenta no se solapa consigo misma.** Si la anterior sigue viva, la nueva espera.
 *   3. **El worker no depende de nadie.** No usa red, ni servicios externos, ni librerías raras: solo el reloj.
 *   4. **El reinicio automático es del sistema**, no de aquí: el servicio declara `Restart=always` y el watchdog
 *      manda un latido (ver `agents/scripts/install.ts`).
 * - **El latido** (`src/sdnotify.ts`): el aviso a systemd (`READY=1`, `WATCHDOG=1`, `STATUS=…`). Si no hay
 *   `NOTIFY_SOCKET`, esto no hace nada: el API sigue igual.
 *
 * Los TIPOS están en `src/schemas.ts`: aquí solo la lógica.
 */

import { connect } from "node:net";
import { cronCoincide, validarCron } from "@Jeff-Aporta/DER/src/03-plugins/common/tareas.ts";
import type {
  SdNotice,
  StateHealth,
  StateTask,
  Notifier,
  OptionsSupervisor,
  Task,
  TimerSoltable,
} from "./schemas.ts";

export type { SdNotice, StateHealth, StateTask, Notifier, OptionsSupervisor, Task } from "./schemas.ts";

/**
 * Si un timer es de los que se pueden soltar del bucle de eventos (`unref`): en Deno el timer es un número y no
 * lo tiene; en Node es un objeto y sí. Sin `as`: se estrecha por su forma.
 */
function esTimerSoltable(value: unknown): value is TimerSoltable {
  if (typeof value !== "object" || value === null) return false;
  if (!("unref" in value)) return false;
  return typeof value.unref === "function";
}

/** Suelta un timer del bucle de eventos (si el runtime lo permite): no mantiene vivo el proceso. */
function soltarTimer(timer: ReturnType<typeof setInterval>): void {
  const candidato: unknown = timer;
  if (esTimerSoltable(candidato)) candidato.unref();
}

// ===================================================================================== la salud

/** El monitor de salud: guarda el arranque, los avisos y si el servicio ya está listo. */
export class Monitor {
  readonly arranque: string;
  readonly avisos: string[] = [];
  #listo = false;

  constructor(now: number = Date.now()) {
    this.arranque = new Date(now).toISOString();
  }

  /** Anota un aviso de arranque (no un error: algo que el operador debe saber). */
  avisar(text: string): void {
    if (!this.avisos.includes(text)) this.avisos.push(text);
  }

  /** Marca el servicio como listo (la base está sembrada y el worker ya está). */
  marcarListo(): void {
    this.#listo = true;
  }

  /** Si el servicio ya está listo. */
  get listo(): boolean {
    return this.#listo;
  }

  /** El estado de salud completo. */
  estado(
    o: { app: { nombre: string; prefijo: string }; version: string; tareas: StateTask[]; ahora?: number },
  ): StateHealth {
    const now = o.ahora ?? Date.now();
    return {
      ok: true,
      listo: this.#listo,
      app: o.app,
      version: o.version,
      arranque: this.arranque,
      uptimeSeg: Math.max(0, Math.round((now - Date.parse(this.arranque)) / 1000)),
      avisos: [...this.avisos],
      tareas: o.tareas,
    };
  }
}

// ===================================================================================== el worker (las tareas)

/** El intervalo por defecto del reloj del supervisor. */
export const INTERVAL_SUPERVISOR_MS = 30_000;

/** El supervisor de tareas. */
export class Supervisor {
  readonly #tasks = new Map<string, Task>();
  readonly #state = new Map<string, StateTask>();
  readonly #corriendo = new Set<string>();
  readonly #now: () => number;
  readonly #intervalMs: number;
  readonly #alFinish?: (task: Task, ok: boolean, failure: string | null) => void;
  readonly #alFail?: (failure: unknown) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #minute: string | null = null;

  constructor(o: OptionsSupervisor) {
    this.#now = o.ahora ?? (() => Date.now());
    this.#intervalMs = o.intervaloMs ?? INTERVAL_SUPERVISOR_MS;
    this.#alFinish = o.alTerminar;
    this.#alFail = o.alFallar;
    for (const task of o.tareas) {
      if (this.#tasks.has(task.nombre)) throw new Error(`La tarea «${task.nombre}» está repetida.`);
      validarCron(task.cron);
      this.#tasks.set(task.nombre, task);
      this.#state.set(task.nombre, {
        nombre: task.nombre,
        cron: task.cron,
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
    return [...this.#tasks.keys()];
  }

  /** El estado de cada tarea. */
  estado(): StateTask[] {
    return [...this.#state.values()].map((e) => ({ ...e }));
  }

  /** Corre una tarea ahora (a mano). Lanza si la tarea no existe; si la tarea falla, devuelve el error. */
  async ejecutar(name: string): Promise<unknown> {
    const task = this.#tasks.get(name);
    if (!task) throw new Error(`No hay tarea «${name}».`);
    const output = await this.#correr(task);
    return output;
  }

  /** Mira el reloj y corre las tareas cuyo cron coincide con el minuto actual (una vez por minuto). */
  async revisar(): Promise<void> {
    const now = this.#now();
    const date = new Date(now);
    const minute =
      `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}-${date.getUTCHours()}-${date.getUTCMinutes()}`;
    if (minute === this.#minute) return;
    this.#minute = minute;
    for (const task of this.#tasks.values()) {
      let coincide = false;
      try {
        coincide = cronCoincide(task.cron, date);
      } catch {
        coincide = false;
      }
      if (!coincide) continue;
      // `await` en serie: las tareas no se pisan. Si una se cuelga, las de después esperan (y el watchdog avisa).
      await this.#correr(task);
    }
  }

  /** Arranca el reloj del supervisor. */
  iniciar(): void {
    if (this.#timer !== null) return;
    this.#timer = setInterval(() => {
      void this.revisar().catch((e) => {
        // El RELOJ falló (no es el fallo de una tarea): sin él, las tareas ya no corren. No se pierde en silencio.
        console.error("[muestralo-api] el supervisor falló:", e instanceof Error ? e.message : String(e));
        this.#alFail?.(e);
      });
    }, this.#intervalMs);
    soltarTimer(this.#timer);
  }

  /** Para el reloj del supervisor. */
  detener(): void {
    if (this.#timer === null) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  /** Corre una tarea y anota el resultado. Nunca lanza: el API no se cae por una tarea. */
  async #correr(task: Task): Promise<unknown> {
    const state = this.#state.get(task.nombre);
    if (this.#corriendo.has(task.nombre)) {
      console.warn(`[muestralo-api] la tarea «${task.nombre}» ya está corriendo: no se solapa.`);
      return undefined;
    }
    this.#corriendo.add(task.nombre);
    const started = this.#now();
    try {
      const output = await task.handler();
      if (state) {
        state.ejecuciones++;
        state.ultimo = new Date(this.#now()).toISOString();
        state.ultimoOk = true;
        state.ultimoError = null;
      }
      this.#alFinish?.(task, true, null);
      return output;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (state) {
        state.ejecuciones++;
        state.fallos++;
        state.ultimo = new Date(this.#now()).toISOString();
        state.ultimoOk = false;
        state.ultimoError = message.slice(0, 500);
      }
      console.error(
        `[muestralo-api] la tarea «${task.nombre}» falló (tras ${this.#now() - started} ms): ${message}`,
      );
      this.#alFinish?.(task, false, message);
      return undefined;
    } finally {
      this.#corriendo.delete(task.nombre);
    }
  }
}

// ===================================================================================== el latido (systemd)

/** El socket de systemd (si lo hay). */
function socketOfSystem(): string | null {
  const bruto = Deno.env.get("NOTIFY_SOCKET");
  if (!bruto) return null;
  // systemd usa `@` para el espacio de nombres abstracto: en realidad es un byte nulo inicial.
  return bruto.startsWith("@") ? `\0${bruto.slice(1)}` : bruto;
}

/**
 * Prepara el notificador. Si no hay `NOTIFY_SOCKET`, devuelve uno inactivo (no rompe nada).
 */
export function createNotifier(): Notifier {
  const route = socketOfSystem();
  if (!route) {
    return { avisar: () => {}, cerrar: () => {}, activo: false };
  }
  try {
    const socket = connect({ path: route });
    let open = true;
    socket.on("error", () => {
      open = false;
    });
    return {
      get activo() {
        return open;
      },
      avisar(aviso: SdNotice, value?: string) {
        if (!open) return;
        const line = value === undefined ? `${aviso}=1` : `${aviso}=${value}`;
        try {
          socket.write(`${line}\n`);
        } catch {
          open = false;
        }
      },
      cerrar() {
        if (!open) return;
        open = false;
        try {
          socket.end();
        } catch {
          // nada que hacer: el proceso se está apagando
        }
      },
    };
  } catch {
    return { avisar: () => {}, cerrar: () => {}, activo: false };
  }
}

/**
 * Arranca el latido: manda `WATCHDOG=1` cada `periodoSeg` segundos.
 *
 * @param periodoSeg Cada cuánto late. systemd exige latigar al menos cada `WatchdogSec / 2`.
 * @param avisar Se llama al empezar (para el `READY=1`).
 */
export function startHeartbeat(periodoSeg: number, avisar: (n: SdNotice, value?: string) => void): () => void {
  const timer = setInterval(() => avisar("WATCHDOG"), Math.max(1, periodoSeg) * 1000);
  soltarTimer(timer);
  return () => clearInterval(timer);
}
