/**
 * COLA LOCAL DE ERRORES: el plan B cuando no hay API de api-crm (o esta no responde).
 *
 * Esquema idéntico al plugin `errores` de DER (mismos campos, mismos estados), para que el solucionador
 * atienda los dos igual: `ierror`, `titulo`, `descripcion`, `severidad`, `estado`, `ruta`, `contexto`,
 * `atendido_por`, `ftoma`, `avance[]`, `fhcre`.
 *
 * Se guarda en un fichero JSON (uno por fila, en orden) para que sobreviva a un reinicio y se pueda volcar
 * a mano: `deno task errores`.
 */
import { logError } from "./log.ts";

/** Estados de un error (los de DER: `recibiendo`, `pendiente`, `en_proceso`, `atendido`). */
export type EstadoError = "pendiente" | "en_proceso" | "atendido";

/** Una línea de la bitácora de quien atiende. */
export type LineaAvance = { fh: string; agente: string; texto: string };

/** Un error en la cola (mismo esquema que la fila de DER). */
export type ErrorEnCola = {
  ierror: number;
  titulo: string;
  descripcion: string;
  severidad: "baja" | "media" | "alta";
  estado: EstadoError;
  ruta: string | null;
  contexto: Record<string, unknown> | null;
  atendido_por: string | null;
  ftoma: string | null;
  avance: LineaAvance[];
  fhcre: string;
  apporigin: string;
};

/** La cola de errores. */
export type ColaErrores = {
  /** Mete un error y devuelve su id (`ierror`). */
  encolar: (e: { titulo: string; descripcion: string; severidad?: "baja" | "media" | "alta"; ruta?: string | null; contexto?: Record<string, unknown> | null; apporigin?: string }) => Promise<{ ierror: number }>;
  /** Los errores (abiertos primero, por id). */
  listar: (estado?: EstadoError) => Promise<ErrorEnCola[]>;
  /** Uno por id. */
  uno: (ierror: number) => Promise<ErrorEnCola | null>;
  /** Lo toma un agente. */
  tomar: (ierror: number, agente: string) => Promise<ErrorEnCola | null>;
  /** Anota un avance. */
  avance: (ierror: number, agente: string, texto: string) => Promise<ErrorEnCola | null>;
  /** Lo da por atendido. */
  atendido: (ierror: number, agente: string, texto?: string) => Promise<ErrorEnCola | null>;
};

/** Lee el fichero de la cola (si no está, lista vacía). */
async function leer(ruta: string): Promise<ErrorEnCola[]> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(ruta));
    return Array.isArray(bruto) ? (bruto as ErrorEnCola[]) : [];
  } catch {
    return [];
  }
}

/** Escribe el fichero de la cola. */
async function escribir(ruta: string, filas: ErrorEnCola[]): Promise<void> {
  const carpeta = ruta.replace(/[\\/][^\\/]*$/, "");
  if (carpeta) await Deno.mkdir(carpeta, { recursive: true }).catch(() => {});
  await Deno.writeTextFile(ruta, JSON.stringify(filas, null, 2));
}

/** Crea la cola local de errores. */
export function crearColaErrores(ruta: string): ColaErrores {
  const guardar = async (filas: ErrorEnCola[]): Promise<void> => {
    try {
      await escribir(ruta, filas);
    } catch (e) {
      logError("errores_guardar", e, { ruta });
    }
  };

  return {
    async encolar(e) {
      const filas = await leer(ruta);
      const ierror = (filas.at(-1)?.ierror ?? 0) + 1;
      const fila: ErrorEnCola = {
        ierror,
        titulo: e.titulo,
        descripcion: e.descripcion,
        severidad: e.severidad ?? "media",
        estado: "pendiente",
        ruta: e.ruta ?? null,
        contexto: e.contexto ?? null,
        atendido_por: null,
        ftoma: null,
        avance: [],
        fhcre: new Date().toISOString(),
        apporigin: e.apporigin ?? "whatsapp-bot",
      };
      filas.push(fila);
      await guardar(filas);
      return { ierror };
    },
    async listar(estado) {
      const filas = await leer(ruta);
      const abiertas = estado ? filas.filter((f) => f.estado === estado) : filas.filter((f) => f.estado !== "atendido");
      return abiertas.sort((a, b) => a.ierror - b.ierror);
    },
    async uno(ierror) {
      const filas = await leer(ruta);
      return filas.find((f) => f.ierror === ierror) ?? null;
    },
    async tomar(ierror, agente) {
      const filas = await leer(ruta);
      const f = filas.find((x) => x.ierror === ierror);
      if (!f || f.estado === "atendido") return null;
      f.estado = "en_proceso";
      f.ftoma = new Date().toISOString();
      f.avance.push({ fh: new Date().toISOString(), agente, texto: "Toma" });
      await guardar(filas);
      return f;
    },
    async avance(ierror, agente, texto) {
      const filas = await leer(ruta);
      const f = filas.find((x) => x.ierror === ierror);
      if (!f || f.estado === "atendido") return null;
      f.avance.push({ fh: new Date().toISOString(), agente, texto });
      await guardar(filas);
      return f;
    },
    async atendido(ierror, agente, texto) {
      const filas = await leer(ruta);
      const f = filas.find((x) => x.ierror === ierror);
      if (!f) return null;
      f.estado = "atendido";
      f.atendido_por = agente;
      if (texto) f.avance.push({ fh: new Date().toISOString(), agente, texto });
      await guardar(filas);
      return f;
    },
  };
}
