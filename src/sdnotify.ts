/**
 * sdnotify.ts — EL LATIDO PARA EL WATCHDOG DE SYSTEMD.
 *
 * systemd puede vigilar el proceso: si deja de latir, lo da por muerto y lo vuelve a levantar. Eso es lo que
 * convierte «se colgó» en «se reinició», que es lo que pide un worker que no se cae.
 *
 * El protocolo es sencillo: se escribe en el socket Unix que systemd indica en `NOTIFY_SOCKET`.
 * - `READY=1`: el servicio ya sirve.
 * - `WATCHDOG=1`: «sigo vivo».
 * - `STATUS=...`: una línea de estado que se ve en `systemctl status`.
 *
 * Si no hay `NOTIFY_SOCKET` (o si el socket no se puede abrir), esto no hace nada: el API sigue igual.
 */

import { connect } from "node:net";

/** Lo que se puede mandar a systemd. */
export type AvisoSd = "READY" | "WATCHDOG" | "STATUS" | "STOPPING";

/** El que escribe los avisos: se queda con la conexión abierta. */
export type Notificador = {
  /** Manda un aviso (`WATCHDOG=1`, `READY=1`, `STATUS=lo que sea`...). */
  avisar(aviso: AvisoSd, valor?: string): void;
  /** Cierra el socket. */
  cerrar(): void;
  /** Si el watchdog está activo de verdad. */
  readonly activo: boolean;
};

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
  (timer as unknown as { unref?: () => void }).unref?.();
  return () => clearInterval(timer);
}
