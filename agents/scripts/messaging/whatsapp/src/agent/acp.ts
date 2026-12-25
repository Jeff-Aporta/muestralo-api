/**
 * EL CLIENTE ACP: UN PROCESO `dsh --profile dsh-acp` COMPARTIDO, con una sesión por conversación.
 *
 * QUÉ HACE (el QUÉ)
 *   - Levanta UN proceso de dsh y lo mantiene vivo (no uno por conversación).
 *   - Cada conversación tiene SU sesión (`session/new`), que se cierra a los 10 minutos sin movimiento.
 *   - El modelo se elige con `session/set_config_option` (el perfil solo trae el suyo).
 *   - Si el proceso muere a mitad de un turno, se levanta otro y el turno se repite con el historial: la
 *     petición no se pierde.
 *   - El cliente NO da herramientas: si el servidor pide algo, se responde que no (el agente solo lee).
 *
 * POR QUÉ ESTA FORMA (el CÓMO)
 *   - El protocolo ACP es JSON-RPC 2.0 por la entrada y la salida estándar del proceso.
 *   - El texto del modelo llega en trozos (`session/update`); se acumulan por sesión, y solo se atribuyen a
 *     un turno cuando el servidor dice a qué sesión pertenecen. Si el servidor no lo dice, los turnos se
 *     hacen de uno en uno: dos conversaciones nunca se mezclan.
 */
import { ZAcpConfig, ZNewSession, ZRpcMessage, ZSessionUpdate } from "./schemas.ts";
import type { AcpAnswer, AcpClient, AcpConfig, SessionOption, Turn } from "./schemas.ts";

/** El error que dice que el proceso `dsh` murió (la petición se repite en un proceso nuevo). */
export class ProcessDeadFailure extends Error {
  constructor(message = "el proceso dsh murió") {
    super(message);
    this.name = "ProcessDeadFailure";
  }
}

/** El error que dice que el modelo no respondió a tiempo. */
export class TimeoutFailure extends Error {
  constructor(message = "el modelo no respondió a tiempo") {
    super(message);
    this.name = "TimeoutFailure";
  }
}

/** El error que dice que el harness no entendió la petición (o que el modelo no dijo nada). */
export class AcpFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AcpFailure";
  }
}

/** Una petición JSON-RPC que espera su respuesta. */
type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

/** El texto que va llegando de un turno. */
type TurnBuffer = {
  sessionId: string;
  text: string;
};

/** El proceso de dsh y todo lo que cuelga de él. */
type Proc = {
  child: Deno.ChildProcess;
  writer: WritableStreamDefaultWriter<Uint8Array>;
  alive: boolean;
  nextId: number;
  pending: Map<number, Pending>;
  buffers: Map<string, TurnBuffer>;
  /** Si el servidor manda el id de sesión en las actualizaciones (si no, los turnos van de uno en uno). */
  tagged: boolean;
  /** El final de la salida de error (para decir por qué no arrancó). */
  stderr: string;
};

/** La sesión de una conversación. */
type Session = {
  sessionId: string;
  model: string | null;
  lastSeen: number;
  /** Las opciones de configuración que trajo `session/new` (para elegir el modelo sin preguntar otra vez). */
  options: SessionOption[];
};

/** Lo que hay dentro del cliente. */
type Inner = {
  config: AcpConfig;
  proc: Proc | null;
  sessions: Map<string, Session>;
  /** La cola de turnos (se usa mientras el servidor no diga a qué sesión pertenece cada trozo). */
  queue: Promise<unknown>;
};

/** Los bytes de un texto. */
const encoder = new TextEncoder();

/** Quita lo que no importa para comparar nombres de modelos. */
function normalize(value: string): string {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Los valores que ofrece una opción de configuración (puede venir anidada). */
function valuesOf(option: SessionOption): string[] {
  const out: string[] = [];
  for (const item of option.options ?? []) {
    if (item.options?.length) {
      for (const inner of item.options) out.push(inner.value);
      continue;
    }
    out.push(item.value);
  }
  return out;
}

/**
 * EL VALOR QUE SE PIDE PARA UN MODELO: primero el que coincide EXACTO (sin el prefijo del proveedor),
 * después el que lo contiene (el más corto). Así `M2.7` no cae en `M2.7-highspeed`.
 */
function pickValue(values: string[], wanted: string): string | null {
  const goal = normalize(wanted);
  if (!goal) return null;
  const exact = values.find((value) => {
    const bare = normalize(value).replace(/^minimax/, "");
    return bare === goal || normalize(value) === goal;
  });
  if (exact) return exact;
  const contains = values.filter((value) => normalize(value).includes(goal)).sort((a, b) => a.length - b.length);
  return contains[0] ?? null;
}

/** LA OPCIÓN DE CONFIGURACIÓN QUE ES EL MODELO (la que dice la categoría o el nombre). */
function modelOption(options: SessionOption[]): SessionOption | null {
  return options.find((option) => option.category === "model" || /model/i.test(option.id)) ?? null;
}

/** LA OPCIÓN DE CONFIGURACIÓN QUE ES EL EFFORT (si el harness la ofrece). */
function effortOption(options: SessionOption[]): SessionOption | null {
  return options.find((option) => option.category === "effort" || /effort|reason|razon/i.test(option.id)) ?? null;
}

/** Escribe una línea JSON-RPC en la entrada del proceso. */
async function write(proc: Proc, message: Record<string, unknown>): Promise<void> {
  await proc.writer.write(encoder.encode(`${JSON.stringify(message)}\n`));
}

/** Manda una petición JSON-RPC y espera su respuesta. */
function rpc(proc: Proc, method: string, params: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  return new Promise<unknown>((resolve, reject) => {
    if (!proc.alive) {
      reject(new ProcessDeadFailure());
      return;
    }
    const id = proc.nextId + 1;
    proc.nextId = id;
    const timer = setTimeout(() => {
      proc.pending.delete(id);
      reject(new TimeoutFailure(`${method} no respondió en ${timeoutMs} ms`));
    }, timeoutMs);
    proc.pending.set(id, { resolve, reject, timer });
    write(proc, { jsonrpc: "2.0", id, method, params }).catch(() => {
      const pending = proc.pending.get(id);
      if (!pending) return;
      proc.pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new ProcessDeadFailure());
    });
  });
}

/** Atiende una línea que llega del servidor. */
function dispatch(proc: Proc, line: string): void {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return;
  }
  const parsed = ZRpcMessage.safeParse(raw);
  if (!parsed.success) return;
  const message = parsed.data;
  if (message.method === "session/update") {
    applyUpdate(proc, message.params);
    return;
  }
  if (message.id !== undefined && message.method !== undefined) {
    // EL SERVIDOR PIDE ALGO (leer un fichero, una herramienta): este cliente NO da herramientas.
    write(proc, { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "sin herramientas" } }).catch(() => {});
    return;
  }
  if (message.id === undefined) return;
  const id = Number(message.id);
  const pending = proc.pending.get(id);
  if (!pending) return;
  proc.pending.delete(id);
  clearTimeout(pending.timer);
  if (message.error) {
    pending.reject(new AcpFailure(`${message.error.code} ${message.error.message}`));
    return;
  }
  pending.resolve(message.result);
}

/** Suma el texto de una actualización a su turno. */
function applyUpdate(proc: Proc, params: Record<string, unknown> | undefined): void {
  const parsed = ZSessionUpdate.safeParse(params);
  if (!parsed.success) return;
  const update = parsed.data;
  const chunk = update.update.content?.text ?? "";
  if (!chunk) return;
  let buffer: TurnBuffer | undefined;
  if (update.sessionId) {
    proc.tagged = true;
    buffer = proc.buffers.get(update.sessionId);
    if (!buffer) {
      buffer = { sessionId: update.sessionId, text: "" };
      proc.buffers.set(update.sessionId, buffer);
    }
  } else {
    // El servidor no dice de qué sesión es el trozo: solo se puede atribuir si hay un turno.
    const buffers = [...proc.buffers.values()];
    if (buffers.length === 1) buffer = buffers[0];
  }
  if (!buffer) return;
  buffer.text += chunk;
}

/** Lee la salida del proceso y la despieza. */
async function readOutput(proc: Proc): Promise<void> {
  const reader = proc.child.stdout.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      let cut = buffer.indexOf("\n");
      while (cut >= 0) {
        const line = buffer.slice(0, cut).trim();
        buffer = buffer.slice(cut + 1);
        if (line) dispatch(proc, line);
        cut = buffer.indexOf("\n");
      }
    }
  } catch {
    // El proceso murió: lo cuenta `watchDeath`.
  }
}

/** Lee la salida de error (se guarda el final: sirve para decir por qué no arrancó). */
async function readErrors(proc: Proc): Promise<void> {
  const reader = proc.child.stderr.getReader();
  const decoder = new TextDecoder();
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      const text = decoder.decode(chunk.value, { stream: true });
      proc.stderr = `${proc.stderr}${text}`.slice(-2000);
    }
  } catch {
    // El proceso murió: lo cuenta `watchDeath`.
  }
}

/** Avisa cuando el proceso muere: todas las peticiones en vuelo se caen. */
async function watchDeath(proc: Proc): Promise<void> {
  try {
    await proc.child.status;
  } catch {
    // Sin estado: se trata como muerto.
  }
  proc.alive = false;
  for (const pending of proc.pending.values()) {
    clearTimeout(pending.timer);
    pending.reject(new ProcessDeadFailure());
  }
  proc.pending.clear();
}

/** La llave de MiniMax que elige `minimax-elegir` (el guion la imprime; aquí no se registra). */
async function minimaxKey(bin: string): Promise<string | null> {
  try {
    const command = new Deno.Command(bin, { stdout: "piped", stderr: "null" });
    const output = await command.output();
    const key = new TextDecoder().decode(output.stdout).trim();
    return key ? key : null;
  } catch {
    return null;
  }
}

/** Levanta el proceso y lo deja listo (con `initialize`). */
async function boot(inner: Inner): Promise<Proc> {
  const config = inner.config;
  const env: Record<string, string> = { ...Deno.env.toObject(), ...config.env };
  if (config.minimaxElegir) {
    const key = await minimaxKey(config.minimaxElegir);
    if (key) {
      env["MINIMAX_API_KEY"] = key;
      env["MINIMAX_2_API_KEY"] = key;
    }
  }
  const child = new Deno.Command(config.bin, {
    args: config.args ?? ["--profile", config.profile],
    cwd: config.cwd,
    env,
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
  }).spawn();
  const proc: Proc = {
    child,
    writer: child.stdin.getWriter(),
    alive: true,
    nextId: 0,
    pending: new Map(),
    buffers: new Map(),
    tagged: false,
    stderr: "",
  };
  inner.proc = proc;
  readOutput(proc);
  readErrors(proc);
  watchDeath(proc);
  await rpc(proc, "initialize", { protocolVersion: 1, clientCapabilities: {} }, config.initTimeoutMs);
  return proc;
}

/** El proceso vivo (lo levanta si no lo hay). */
async function ensureProc(inner: Inner): Promise<Proc> {
  if (inner.proc && inner.proc.alive) return inner.proc;
  inner.sessions.clear();
  return await boot(inner);
}

/** La sesión de una conversación (la abre si no hay, o si venció su tiempo de vida). */
async function ensureSession(inner: Inner, conversation: string, model: string): Promise<Session> {
  const config = inner.config;
  const now = Date.now();
  const current = inner.sessions.get(conversation);
  if (current && now - current.lastSeen < config.sessionIdleMs) {
    current.lastSeen = now;
    if (current.model !== model) {
      await setModel(inner, current, model);
    }
    return current;
  }
  const proc = await ensureProc(inner);
  const created = await rpc(proc, "session/new", { cwd: config.cwd, mcpServers: [] }, config.initTimeoutMs);
  const parsed = ZNewSession.safeParse(created);
  if (!parsed.success) throw new AcpFailure("session/new no devolvió una sesión");
  const session: Session = {
    sessionId: parsed.data.sessionId,
    model: null,
    lastSeen: now,
    options: parsed.data.configOptions,
  };
  inner.sessions.set(conversation, session);
  await setModel(inner, session, model);
  return session;
}

/** Elige el modelo de la sesión con `session/set_config_option` (y el effort, si lo hay). */
async function setModel(inner: Inner, session: Session, model: string): Promise<void> {
  const proc = await ensureProc(inner);
  const parts = model.split(/\s+/);
  const modelName = parts[0] ?? model;
  const effort = parts.slice(1).join(" ");
  const option = modelOption(session.options);
  if (!option) throw new AcpFailure(`el perfil ${inner.config.profile} no deja elegir el modelo`);
  const values = valuesOf(option);
  const value = pickValue(values, modelName);
  if (!value) throw new AcpFailure(`el perfil ${inner.config.profile} no tiene el modelo ${model}`);
  if (option.currentValue !== value) {
    await rpc(proc, "session/set_config_option", { sessionId: session.sessionId, configId: option.id, value }, inner.config.initTimeoutMs);
  }
  if (effort) {
    const effortConfig = effortOption(session.options);
    if (effortConfig) {
      const effortValue = pickValue(valuesOf(effortConfig), effort);
      if (effortValue && effortConfig.currentValue !== effortValue) {
        await rpc(proc, "session/set_config_option", { sessionId: session.sessionId, configId: effortConfig.id, value: effortValue }, inner.config.initTimeoutMs);
      }
    }
  }
  session.model = model;
}

/** El texto del historial (lo que se le pasa al modelo para que retome la conversación). */
function historyText(history: Turn[]): string {
  return history.map((turn) => `${turn.role === "user" ? "Cliente" : "Asesor"}: ${turn.text}`).join("\n");
}

/**
 * EL CLIENTE ACP: un proceso compartido, una sesión por conversación.
 * @param options La configuración (el binario, el perfil, los cortes…).
 * @returns El cliente.
 */
export function createAcpClient(options?: Partial<AcpConfig>): AcpClient {
  const config = ZAcpConfig.parse(options ?? {});
  const inner: Inner = {
    config,
    proc: null,
    sessions: new Map(),
    queue: Promise.resolve(),
  };

  /** Un turno: el prompt a la sesión y el texto que volvió. */
  async function turn(
    innerState: Inner,
    conversation: string,
    op: { model: string; prompt: string; history: Turn[] },
  ): Promise<AcpAnswer> {
    const started = Date.now();
    const session = await ensureSession(innerState, conversation, op.model);
    const proc = await ensureProc(innerState);
    const buffer: TurnBuffer = { sessionId: session.sessionId, text: "" };
    proc.buffers.set(session.sessionId, buffer);
    const blocks: { type: string; text: string }[] = [];
    if (op.history.length) blocks.push({ type: "text", text: historyText(op.history) });
    blocks.push({ type: "text", text: op.prompt });
    try {
      await rpc(proc, "session/prompt", { sessionId: session.sessionId, prompt: blocks }, innerState.config.timeoutMs);
    } finally {
      proc.buffers.delete(session.sessionId);
    }
    return { text: buffer.text, model: op.model, sessionId: session.sessionId, ms: Date.now() - started };
  }

  /** Un turno, con la regla de no mezclar: si el servidor no dice de qué sesión es cada trozo, de uno en uno. */
  async function safeTurn(
    innerState: Inner,
    conversation: string,
    op: { model: string; prompt: string; history: Turn[] },
  ): Promise<AcpAnswer> {
    const proc = innerState.proc;
    if (proc && proc.tagged) return await turn(innerState, conversation, op);
    const result = innerState.queue.then(() => turn(innerState, conversation, op));
    innerState.queue = result.then(() => undefined, () => undefined);
    return result;
  }

  return {
    async ask(conversation: string, op: { model: string; prompt: string; history: Turn[] }): Promise<AcpAnswer> {
      let attempt = 0;
      while (true) {
        try {
          const answer = await safeTurn(inner, conversation, op);
          if (!answer.text.trim()) throw new AcpFailure(`el modelo ${op.model} no devolvió texto`);
          return answer;
        } catch (error) {
          if (error instanceof ProcessDeadFailure && attempt < config.restartsMax) {
            // EL PROCESO MURIO A MITAD DEL TURNO: se levanta otro y el turno se repite con el historial.
            attempt += 1;
            inner.proc = null;
            inner.sessions.clear();
            continue;
          }
          throw error;
        }
      }
    },
    close(): void {
      const proc = inner.proc;
      if (!proc) return;
      proc.alive = false;
      try {
        proc.child.kill("SIGKILL");
      } catch {
        // Ya estaba muerto.
      }
      inner.proc = null;
      inner.sessions.clear();
    },
  };
}
