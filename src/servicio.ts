/**
 * servicio.ts — EL SERVICIO: la salud, las tareas y el latido.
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
 *      manda un latido (ver `agents/scripts/instalar.ts`).
 * - **El latido** (`src/sdnotify.ts`): el aviso a systemd (`READY=1`, `WATCHDOG=1`, `STATUS=…`). Si no hay
 *   `NOTIFY_SOCKET`, esto no hace nada: el API sigue igual.
 *
 * Los TIPOS están en `src/schemas.ts`: aquí solo la lógica.
 */

import { connect } from "node:net";
import { cronCoincide, validarCron } from "@Jeff-Aporta/DER/src/03-plugins/00-common/tasks.ts";
import type {
  AvisoSd,
  EstadoSalud,
  EstadoTarea,
  Notificador,
  OpcionesSupervisor,
  Tarea,
  TimerSoltable,
} from "./schemas.ts";

export type { AvisoSd, EstadoSalud, EstadoTarea, Notificador, OpcionesSupervisor, Tarea } from "./schemas.ts";

/**
 * Si un timer es de los que se pueden soltar del bucle de eventos (`unref`): en Deno el timer es un número y no
 * lo tiene; en Node es un objeto y sí. Sin `as`: se estrecha por su forma.
 */
function esTimerSoltable(valor: unknown): valor is TimerSoltable {
  if (typeof valor !== "object" || valor === null) return false;
  if (!("unref" in valor)) return false;
  return typeof valor.unref === "function";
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

  constructor(ahora: number = Date.now()) {
    this.arranque = new Date(ahora).toISOString();
  }

  /** Anota un aviso de arranque (no un error: algo que el operador debe saber). */
  avisar(texto: string): void {
    if (!this.avisos.includes(texto)) this.avisos.push(texto);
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
    o: { app: { nombre: string; prefijo: string }; version: string; tareas: EstadoTarea[]; ahora?: number },
  ): EstadoSalud {
    const ahora = o.ahora ?? Date.now();
    return {
      ok: true,
      listo: this.#listo,
      app: o.app,
      version: o.version,
      arranque: this.arranque,
      uptimeSeg: Math.max(0, Math.round((ahora - Date.parse(this.arranque)) / 1000)),
      avisos: [...this.avisos],
      tareas: o.tareas,
    };
  }
}

// ===================================================================================== el worker (las tareas)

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
  readonly #alFallar?: (error: unknown) => void;
  #timer: ReturnType<typeof setInterval> | null = null;
  #minuto: string | null = null;

  constructor(o: OpcionesSupervisor) {
    this.#ahora = o.ahora ?? (() => Date.now());
    this.#intervaloMs = o.intervaloMs ?? INTERVALO_SUPERVISOR_MS;
    this.#alTerminar = o.alTerminar;
    this.#alFallar = o.alFallar;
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
    const salida = await this.#correr(tarea);
    return salida;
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
        // El RELOJ falló (no es el fallo de una tarea): sin él, las tareas ya no corren. No se pierde en silencio.
        console.error("[muestralo-api] el supervisor falló:", e instanceof Error ? e.message : String(e));
        this.#alFallar?.(e);
      });
    }, this.#intervaloMs);
    soltarTimer(this.#timer);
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

// ===================================================================================== el latido (systemd)

/** El socket de systemd (si lo hay). */
function socketDeSistema(): string | null {
  const bruto = Deno.env.get("NOTIFY_SOCKET");
  if (!bruto) return null;
  // systemd usa `@` para el espacio de nombres abstracto: en realidad es un byte nulo inicial.
  return bruto.startsWith("@") ? `\0${bruto.slice(1)}` : bruto;
}

/**
 * Prepara el notificador. Si no hay `NOTIFY_SOCKET`, devuelve uno inactivo (no rompe nada).
 */
export function crearNotificador(): Notificador {
  const ruta = socketDeSistema();
  if (!ruta) {
    return { avisar: () => {}, cerrar: () => {}, activo: false };
  }
  try {
    const socket = connect({ path: ruta });
    let abierto = true;
    socket.on("error", () => {
      abierto = false;
    });
    return {
      get activo() {
        return abierto;
      },
      avisar(aviso: AvisoSd, valor?: string) {
        if (!abierto) return;
        const linea = valor === undefined ? `${aviso}=1` : `${aviso}=${valor}`;
        try {
          socket.write(`${linea}\n`);
        } catch {
          abierto = false;
        }
      },
      cerrar() {
        if (!abierto) return;
        abierto = false;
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
export function arrancarLatido(periodoSeg: number, avisar: (n: AvisoSd, valor?: string) => void): () => void {
  const timer = setInterval(() => avisar("WATCHDOG"), Math.max(1, periodoSeg) * 1000);
  soltarTimer(timer);
  return () => clearInterval(timer);
}
