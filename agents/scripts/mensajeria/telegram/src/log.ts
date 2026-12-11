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
export type LineaLog = {
  ts: string;
  nivel: "info" | "aviso" | "error";
  texto: string;
  datos?: Record<string, unknown>;
};

/** Dónde se escriben las líneas (por defecto: la salida estándar). */
export type DestinoLog = { escribir?: (linea: string) => void };

const ahora = () => new Date().toISOString();

/** Un resumen corto de un dato para el log (nunca un secreto entero). */
function resumen(datos: Record<string, unknown>): string {
  const partes: string[] = [];
  for (const [k, v] of Object.entries(datos)) {
    if (v === null || v === undefined) continue;
    const t = typeof v === "string" ? v : JSON.stringify(v);
    partes.push(`${k}=${String(t).slice(0, 120)}`);
  }
  return partes.length ? ` ${partes.join(" ")}` : "";
}

/**
 * Crea un log.
 *
 * `destino.escribir` recibe la línea ya formateada. Si no se da, va a la salida estándar.
 */
export function crearLog(destino: DestinoLog = {}): {
  info: (texto: string, datos?: Record<string, unknown>) => void;
  aviso: (texto: string, datos?: Record<string, unknown>) => void;
  error: (texto: string, datos?: Record<string, unknown> | unknown) => void;
  linea: (nivel: LineaLog["nivel"], texto: string, datos?: Record<string, unknown>) => LineaLog;
} {
  const escribir = destino.escribir ?? ((l: string) => console.log(l));
  const linea = (nivel: LineaLog["nivel"], texto: string, datos?: Record<string, unknown>): LineaLog => ({
    ts: ahora(),
    nivel,
    texto,
    ...(datos && Object.keys(datos).length ? { datos } : {}),
  });
  const salida = (nivel: LineaLog["nivel"], texto: string, datos?: Record<string, unknown>) => {
    const l = linea(nivel, texto, datos);
    escribir(`[${l.ts}] ${nivel.toUpperCase()} ${l.texto}${datos ? resumen(datos) : ""}`);
    return l;
  };
  return {
    linea,
    info: (texto, datos) => salida("info", texto, datos),
    aviso: (texto, datos) => salida("aviso", texto, datos),
    error: (texto, datos) => {
      if (datos && !(datos as Record<string, unknown>).error && !(datos as Record<string, unknown>).mensaje) {
        return salida("error", texto, datos as Record<string, unknown>);
      }
      const d = datos as { error?: unknown; mensaje?: unknown };
      const err = d.error ?? d.mensaje;
      const msg = err instanceof Error ? err.message : String(err ?? "error desconocido");
      return salida("error", texto, { ...d, error: msg });
    },
  };
}

/** El tipo del log (lo que devuelve `crearLog`). */
export type Log = ReturnType<typeof crearLog>;

/** El log por defecto (a la salida estándar). */
export const log: Log = crearLog();

/**
 * Anota un FALLO con su nombre de evento (para que en el log se vea QUÉ pasó, no solo el texto).
 *
 * `e` es el error (o el motivo): se guarda su mensaje, nunca el objeto entero.
 */
export function logError(evento: string, e: unknown, datos: Record<string, unknown> = {}): void {
  const msg = e instanceof Error ? e.message : String(e ?? "error desconocido");
  log.error(evento, { ...datos, error: msg });
}
