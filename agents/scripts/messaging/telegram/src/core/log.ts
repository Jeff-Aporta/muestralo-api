/**
 * EL LOG DEL BOT (lo mínimo y general).
 *
 * QUÉ ES: una línea por evento, con la hora, en la salida estándar (el servicio systemd la recoge)
 * y opcionalmente en un fichero. NUNCA escribe secretos: si le pasan un objeto, lo resume.
 *
 * POR QUÉ EXISTE: el bot tiene que poder decir lo que hace sin inventar. Los fallos se avisan
 * (un fallo silencioso es lo que dejó la BD del chat sin escribir diez días).
 */

/** Una línea de log, ya formateada. */
export type LineLog = {
  ts: string;
  nivel: "info" | "aviso" | "error";
  texto: string;
  datos?: Record<string, unknown>;
};

/** Dónde se escriben las líneas (por defecto: la salida estándar). */
export type DestinoLog = { escribir?: (line: string) => void };

const now = () => new Date().toISOString();

/** Un resumen corto de un dato para el log (nunca un secreto entero). */
function summary(data: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === null || v === undefined) continue;
    const t = typeof v === "string" ? v : JSON.stringify(v);
    parts.push(`${k}=${String(t).slice(0, 120)}`);
  }
  return parts.length ? ` ${parts.join(" ")}` : "";
}

/**
 * Crea un log.
 *
 * `destino.escribir` recibe la línea ya formateada. Si no se da, va a la salida estándar.
 */
export function createLog(destino: DestinoLog = {}): {
  info: (text: string, data?: Record<string, unknown>) => void;
  aviso: (text: string, data?: Record<string, unknown>) => void;
  error: (text: string, data?: Record<string, unknown> | unknown) => void;
  linea: (level: LineLog["nivel"], text: string, data?: Record<string, unknown>) => LineLog;
} {
  const write = destino.escribir ?? ((l: string) => console.log(l));
  const line = (level: LineLog["nivel"], text: string, data?: Record<string, unknown>): LineLog => ({
    ts: now(),
    nivel: level,
    texto: text,
    ...(data && Object.keys(data).length ? { datos: data } : {}),
  });
  const output = (level: LineLog["nivel"], text: string, data?: Record<string, unknown>) => {
    const l = line(level, text, data);
    write(`[${l.ts}] ${level.toUpperCase()} ${l.texto}${data ? summary(data) : ""}`);
    return l;
  };
  return {
    linea: line,
    info: (text, data) => output("info", text, data),
    aviso: (text, data) => output("aviso", text, data),
    error: (text, data) => {
      if (data && !(data as Record<string, unknown>).error && !(data as Record<string, unknown>).mensaje) {
        return output("error", text, data as Record<string, unknown>);
      }
      const d = data as { error?: unknown; mensaje?: unknown };
      const err = d.error ?? d.mensaje;
      const msg = err instanceof Error ? err.message : String(err ?? "error desconocido");
      return output("error", text, { ...d, error: msg });
    },
  };
}

/** El tipo del log (lo que devuelve `crearLog`). */
export type Log = ReturnType<typeof createLog>;

/** El log por defecto (a la salida estándar). */
export const log: Log = createLog();

/**
 * Anota un FALLO con su nombre de evento (para que en el log se vea QUÉ pasó, no solo el texto).
 *
 * `e` es el error (o el motivo): se guarda su mensaje, nunca el objeto entero.
 */
export function logFailure(event: string, e: unknown, data: Record<string, unknown> = {}): void {
  const msg = e instanceof Error ? e.message : String(e ?? "error desconocido");
  log.error(event, { ...data, error: msg });
}
