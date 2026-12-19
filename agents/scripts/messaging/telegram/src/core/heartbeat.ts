/**
 * EL LATIDO DEL BOT («estoy vivo»).
 *
 * QUÉ ES: un fichero diminuto en la carpeta de estado (`latido.json`) con la hora y el pid del
 * proceso. Quien vigila al bot (el watchdog del despliegue) lo mira: si el bot está vivo pero su
 * latido no se renueva, el bot se ha quedado sordo (se quedó esperando una respuesta) y hay que
 * reiniciarlo.
 *
 * POR QUÉ UN FICHERO Y NO EL LOG: el log lo lee un humano; el latido lo lee un programa (un
 * `stat` y un `cat`), que es lo que necesita para decidir sin preguntar a nadie.
 *
 * DÓNDE: en la carpeta de estado (`TELEGRAM_ESTADO_DIR`), la misma en el PC y en el VPS. El
 * nombre del fichero es el que ya usaba el bot antes de que este repo base existiera, para que
 * quien vigila no tenga que cambiar nada al hacer el corte.
 */
import fs from "node:fs";
import path from "node:path";

/** El nombre del fichero del latido. */
export const HEARTBEAT_FILE = "latido.json";

/** Lo que lleva el latido. */
export type Heartbeat = {
  /** La hora (ISO) de la última vuelta del bucle. */
  ts: string;
  /** El pid del proceso que lo escribió: dice QUIÉN está vivo (y solo ese vale). */
  pid: number;
};

/**
 * Escribe el latido (la hora de ahora y el pid del proceso) en la carpeta de estado.
 *
 * Devuelve la ruta del fichero. Si no se puede escribir, NO se tumba el bot: quien vigila lo
 * verá como «sordo» y lo reiniciará, que es mejor que quedarse mudo.
 */
export function writeHeartbeat(stateDir: string, pid: number = Deno.pid): string {
  const route = path.join(stateDir, HEARTBEAT_FILE);
  const dato: Heartbeat = { ts: new Date().toISOString(), pid };
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(route, JSON.stringify(dato));
  } catch {
    // El latido es una ayuda, no una condición de vida: si falla, el bot sigue.
  }
  return route;
}

/** Lee el latido (null si no hay o si no se puede leer). */
export function readHeartbeat(stateDir: string): Heartbeat | null {
  try {
    const dato = JSON.parse(fs.readFileSync(path.join(stateDir, HEARTBEAT_FILE), "utf8")) as unknown;
    if (dato && typeof dato === "object" && typeof (dato as Heartbeat).ts === "string") {
      return dato as Heartbeat;
    }
  } catch {
    // No hay latido (todavía no ha escrito, o se borró).
  }
  return null;
}
