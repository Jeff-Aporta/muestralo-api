/**
 * salud.ts — LA SALUD DEL SERVICIO.
 *
 * Un servicio que se cae tiene que poder decir POR QUÉ y CUÁNDO. Aquí vive ese estado:
 *
 * - `GET /api/salud` — «estoy vivo»: responde 200 mientras el proceso exista. Lo mira el watchdog del sistema.
 * - `GET /api/salud/listo` — «estoy listo»: 200 solo si la base está sembrada y el worker Late despierto;
 *   503 si todavía no. Lo mira el balanceador (si lo hay) y el reinicio automático.
 *
 * Los dos son PÚBLICOS: no piden sesión (un watchdog no tiene usuario). No dicen nada del negocio: ni nombres de
 * clientes, ni cifras de ventas, ni secretos.
 */

/** El estado de una tarea programada. */
export type EstadoTarea = {
  /** Nombre de la tarea. */
  nombre: string;
  /** Cron de 5 campos en UTC. */
  cron: string;
  /** Cuándo se corrió por última vez (ISO) o `null` si nunca. */
  ultimo: string | null;
  /** Si la última corrida salió bien (`null` si nunca corrió). */
  ultimoOk: boolean | null;
  /** Cuántas veces ha corrido. */
  ejecuciones: number;
  /** Cuántas veces ha fallado. */
  fallos: number;
  /** El último error (texto corto) o `null`. */
  ultimoError: string | null;
};

/** El estado de salud del servicio. */
export type EstadoSalud = {
  /** `true` si el proceso está vivo (siempre, si esta respuesta llegó). */
  ok: boolean;
  /** `true` si el servicio está listo para recibir trabajo. */
  listo: boolean;
  /** La app a la que sirve este API. */
  app: { nombre: string; prefijo: string };
  /** La versión de la base. */
  version: string;
  /** Cuándo arrancó el proceso (ISO). */
  arranque: string;
  /** Cuánto lleva vivo, en segundos. */
  uptimeSeg: number;
  /** Avisos de arranque (por ejemplo, que falta un secreto). No son errores: son avisos. */
  avisos: string[];
  /** El estado de las tareas programadas. */
  tareas: EstadoTarea[];
};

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
