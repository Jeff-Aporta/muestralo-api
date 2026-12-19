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
import { logFailure } from "./log.ts";

/** Estados de un error (los de DER: `recibiendo`, `pendiente`, `en_proceso`, `atendido`). */
export type StateError = "pendiente" | "en_proceso" | "atendido";

/** Una línea de la bitácora de quien atiende. */
export type LineProgress = { fh: string; agente: string; texto: string };

/** Un error en la cola (mismo esquema que la fila de DER). */
export type ErrorEnQueue = {
  ierror: number;
  titulo: string;
  descripcion: string;
  severidad: "baja" | "media" | "alta";
  estado: StateError;
  ruta: string | null;
  contexto: Record<string, unknown> | null;
  atendido_por: string | null;
  ftoma: string | null;
  avance: LineProgress[];
  fhcre: string;
  apporigin: string;
};

/** La cola de errores. */
export type QueueErrors = {
  /** Mete un error y devuelve su id (`ierror`). */
  encolar: (e: { titulo: string; descripcion: string; severidad?: "baja" | "media" | "alta"; ruta?: string | null; contexto?: Record<string, unknown> | null; apporigin?: string }) => Promise<{ ierror: number }>;
  /** Los errores (abiertos primero, por id). */
  listar: (state?: StateError) => Promise<ErrorEnQueue[]>;
  /** Uno por id. */
  uno: (ierror: number) => Promise<ErrorEnQueue | null>;
  /** Lo toma un agente. */
  tomar: (ierror: number, agent: string) => Promise<ErrorEnQueue | null>;
  /** Anota un avance. */
  avance: (ierror: number, agent: string, text: string) => Promise<ErrorEnQueue | null>;
  /** Lo da por atendido. */
  atendido: (ierror: number, agent: string, text?: string) => Promise<ErrorEnQueue | null>;
};

/** Lee el fichero de la cola (si no está, lista vacía). */
async function read(route: string): Promise<ErrorEnQueue[]> {
  try {
    const bruto = JSON.parse(await Deno.readTextFile(route));
    return Array.isArray(bruto) ? (bruto as ErrorEnQueue[]) : [];
  } catch {
    return [];
  }
}

/** Escribe el fichero de la cola. */
async function write(route: string, rows: ErrorEnQueue[]): Promise<void> {
  const folder = route.replace(/[\\/][^\\/]*$/, "");
  if (folder) await Deno.mkdir(folder, { recursive: true }).catch(() => {});
  await Deno.writeTextFile(route, JSON.stringify(rows, null, 2));
}

/** Crea la cola local de errores. */
export function createQueueErrors(route: string): QueueErrors {
  const save = async (rows: ErrorEnQueue[]): Promise<void> => {
    try {
      await write(route, rows);
    } catch (e) {
      logFailure("errores_guardar", e, { ruta: route });
    }
  };

  return {
    async encolar(e) {
      const rows = await read(route);
      const ierror = (rows.at(-1)?.ierror ?? 0) + 1;
      const row: ErrorEnQueue = {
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
      rows.push(row);
      await save(rows);
      return { ierror };
    },
    async listar(state) {
      const rows = await read(route);
      const abiertas = state ? rows.filter((f) => f.estado === state) : rows.filter((f) => f.estado !== "atendido");
      return abiertas.sort((a, b) => a.ierror - b.ierror);
    },
    async uno(ierror) {
      const rows = await read(route);
      return rows.find((f) => f.ierror === ierror) ?? null;
    },
    async tomar(ierror, agent) {
      const rows = await read(route);
      const f = rows.find((x) => x.ierror === ierror);
      if (!f || f.estado === "atendido") return null;
      f.estado = "en_proceso";
      f.ftoma = new Date().toISOString();
      f.avance.push({ fh: new Date().toISOString(), agente: agent, texto: "Toma" });
      await save(rows);
      return f;
    },
    async avance(ierror, agent, text) {
      const rows = await read(route);
      const f = rows.find((x) => x.ierror === ierror);
      if (!f || f.estado === "atendido") return null;
      f.avance.push({ fh: new Date().toISOString(), agente: agent, texto: text });
      await save(rows);
      return f;
    },
    async atendido(ierror, agent, text) {
      const rows = await read(route);
      const f = rows.find((x) => x.ierror === ierror);
      if (!f) return null;
      f.estado = "atendido";
      f.atendido_por = agent;
      if (text) f.avance.push({ fh: new Date().toISOString(), agente: agent, texto: text });
      await save(rows);
      return f;
    },
  };
}
