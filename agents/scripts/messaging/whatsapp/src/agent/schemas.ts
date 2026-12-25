/**
 * LOS TIPOS DE LA CASCADA DE RESPUESTA (el módulo `src/agent/`).
 *
 * QUÉ SON: la forma de lo que viaja entre el proceso `dsh` y la cascada: el turno de la conversación, la
 * propuesta que devuelve el modelo, el objetivo de la cascada (un modelo de un proveedor) y por qué se saltó
 * cada uno.
 *
 * DÓNDE VIVEN LOS TIPOS: aquí (regla del repo: los tipos solo en `schemas.ts`, junto a su lógica).
 */
import { z } from "zod";

/** Un turno de la conversación (lo que se le pasa al modelo como historial). */
export const ZTurn = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string(),
});
export type Turn = z.infer<typeof ZTurn>;

/** La propuesta que devuelve el modelo (el QUÉ de la respuesta, ya validado). */
export const ZProposal = z.object({
  text: z.string().min(1),
  options: z.array(z.string().min(1).max(20)).max(4).default([]),
  reason: z.string().default(""),
});
export type Proposal = z.infer<typeof ZProposal>;

/** Un objetivo de la cascada: un modelo concreto de un proveedor. */
export const ZTarget = z.object({
  id: z.string(),
  provider: z.enum(["minimax", "openrouter"]),
  model: z.string(),
});
export type Target = z.infer<typeof ZTarget>;

/** Por qué se saltó un objetivo (queda registrado: el plan lo pide). */
export const ZSkip = z.object({
  id: z.string(),
  reason: z.string(),
  ms: z.number(),
});
export type Skip = z.infer<typeof ZSkip>;

/** Lo que devuelve la cascada cuando un modelo contesta. */
export const ZCascadeResult = z.object({
  proposal: ZProposal,
  target: ZTarget,
  ms: z.number(),
  skips: z.array(ZSkip),
});
export type CascadeResult = z.infer<typeof ZCascadeResult>;

/** La configuración del cliente ACP (el proceso `dsh` compartido). */
export const ZAcpConfig = z.object({
  /** El binario que se lanza (`dsh`). */
  bin: z.string().default("dsh"),
  /** El perfil de dsh que habla ACP. */
  profile: z.string().default("dsh-acp"),
  /** Los argumentos del proceso (si no, `--profile <profile>`). */
  args: z.array(z.string()).optional(),
  /** La carpeta donde arranca el proceso. */
  cwd: z.string().default("."),
  /** El entorno del proceso (los secretos van aquí, nunca en el código). */
  env: z.record(z.string(), z.string()).default({}),
  /** El corte de la respuesta del modelo (12 s, el del plan). */
  timeoutMs: z.number().int().positive().default(12000),
  /** El corte de arranque (abrir el proceso y la sesión cuesta segundos). */
  initTimeoutMs: z.number().int().positive().default(60000),
  /** Cuánto vive una sesión sin movimiento (10 min, el del plan). */
  sessionIdleMs: z.number().int().positive().default(600000),
  /** Cuántos intentos se le dan al proceso cuando muere a mitad de un turno. */
  restartsMax: z.number().int().min(0).default(2),
  /**
   * El binario que elige la llave de MiniMax (`minimax-elegir`). Vacío = sin llave (el proceso
   * arrancará igual, pero el proveedor no podrá llamar).
   */
  minimaxElegir: z.string().nullable().default(null),
});
export type AcpConfig = z.infer<typeof ZAcpConfig>;

/** Lo que devuelve el cliente ACP. */
export type AcpAnswer = {
  /** El texto que respondió el modelo. */
  text: string;
  /** El modelo que se le pidió. */
  model: string;
  /** La sesión donde se respondió. */
  sessionId: string;
  /** Cuánto tardó. */
  ms: number;
};

/** El cliente ACP: un proceso compartido, una sesión por conversación. */
export type AcpClient = {
  /** Le pregunta a un modelo dentro de la sesión de una conversación. */
  ask: (
    conversation: string,
    op: { model: string; prompt: string; history: Turn[] },
  ) => Promise<AcpAnswer>;
  /** Cierra el proceso. */
  close: () => void;
};

/** El estado de enfriamiento (el del módulo compartido `deno-utils/free-ai`). */
export type CoolState = {
  /** Hasta cuándo está enfriado un id (0 si nunca). */
  until: (id: string) => number;
  /** El último paso de enfriamiento aplicado a un id (0 si nunca). */
  step: (id: string) => number;
  /** Enfría un id (ms) o da el siguiente paso de su escalera. */
  cool: (id: string, ms?: number) => number;
  /** Sana un id (el que contesta bien vuelve a su sitio). */
  heal: (id: string) => void;
  /** ¿Está libre un id? */
  isFree: (id: string) => boolean;
};

/** La configuración de la cascada. */
export type CascadeConfig = {
  /** El cliente ACP (el proceso compartido de MiniMax). */
  client: AcpClient;
  /** Los objetivos, EN ORDEN (el primero es el que se prueba). */
  targets: Target[];
  /** El estado de enfriamiento (el compartido). */
  state: CoolState;
  /** La escalera de enfriamiento: 30 s, 2 min, 10 min (la del plan). */
  ladder: number[];
  /** El corte de la respuesta de un modelo (12 s, el del plan). */
  timeoutMs: number;
  /** El binario de dsh (para el paso de OpenRouter, que va en un proceso propio). */
  bin: string;
  /** El perfil de OpenRouter (`dsh-openrouter`). */
  openrouterProfile: string;
  /** La carpeta donde arranca ese proceso. */
  cwd: string;
  /** El entorno de ese proceso. */
  env: Record<string, string>;
};

/** El que le pregunta a un modelo (el camino depende del proveedor). */
export type Asker = (
  target: Target,
  input: { conversation: string; prompt: string; history: Turn[] },
) => Promise<{ text: string; ms: number }>;

/** Una opción de configuración de la sesión (el modelo, el effort…). */
export const ZSessionOption = z.object({
  id: z.string(),
  category: z.string().optional(),
  currentValue: z.string().optional(),
  options: z.array(z.object({
    value: z.string(),
    name: z.string().optional(),
    options: z.array(z.object({ value: z.string(), name: z.string().optional() })).optional(),
  })).optional(),
});
export type SessionOption = z.infer<typeof ZSessionOption>;

/** Lo que devuelve `session/new`. */
export const ZNewSession = z.object({
  sessionId: z.string(),
  configOptions: z.array(ZSessionOption).default([]),
});
export type NewSession = z.infer<typeof ZNewSession>;

/** Una actualización de la sesión (el texto del modelo, en trozos). */
export const ZSessionUpdate = z.object({
  sessionId: z.string().optional(),
  update: z.object({
    sessionUpdate: z.string(),
    content: z.object({ text: z.string().optional() }).optional(),
  }),
});
export type SessionUpdate = z.infer<typeof ZSessionUpdate>;

/** Una respuesta JSON-RPC (la que sea: resultado o error). */
export const ZRpcMessage = z.object({
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
});
export type RpcMessage = z.infer<typeof ZRpcMessage>;

/**
 * LOS MODELOS DE MINIMAX EN EL ORDEN DE LA CASCADA (el del plan, §5): el que mejor medió va primero.
 * El effort va en el nombre (`M3.1-Flash low`): MiniMax no lo apaga (su mínimo es `low`).
 */
export const MINIMAX_MODEL_ORDER = ["M2.7-highspeed", "M3.1-Flash low", "M2.5", "M2.7"] as const;

/** La escalera de enfriamiento de un modelo que falla (el del plan): 30 s, 2 min, 10 min. */
export const COOL_LADDER = [30_000, 120_000, 600_000] as const;
