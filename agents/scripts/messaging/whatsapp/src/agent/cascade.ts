/**
 * LA CASCADA DE RESPUESTA: EL MODELO QUE CONTESTA, Y SI FALLA, EL SIGUIENTE.
 *
 * QUÉ HACE (el QUÉ, el del plan §4)
 *   - Pregunta a los objetivos EN ORDEN (MiniMax con el modelo del §5 y después OpenRouter gratis).
 *   - Cambia al siguiente por cuota (429, 402), por error, por 12 s sin respuesta o por un JSON que no
 *     cumple el contrato. En el último caso le devuelve el error al modelo UNA vez antes de cambiar.
 *   - El que falla se enfría (30 s, 2 min, 10 min) con el enfriamiento compartido de `deno-utils/free-ai`.
 *     El que contesta bien vuelve a su sitio.
 *   - Cuando no queda ninguno, AVISA A QUIEN LLAMA (el error lo dice, con el motivo de cada salto).
 *   - Queda registrado qué modelo contestó, cuánto tardó y por qué se saltó cada uno.
 *
 * POR QUÉ UN MÓDULO Y NO UNO POR CONSUMIDOR (el CÓMO): la misma cascada la usa el bot y la usa el CRM; el
 * que llama solo recibe la propuesta (o el aviso de que no hay modelo).
 */
import { z } from "zod";
import { stateFor } from "@jeff-aporta/deno-utils/free-ai/mod.mjs";
import { COOL_LADDER, ZProposal, ZTarget } from "./schemas.ts";
import type { Asker, CascadeConfig, CascadeResult, CoolState, Proposal, Skip, Target, Turn } from "./schemas.ts";
import { AcpFailure, TimeoutFailure } from "./acp.ts";
import { parsearDsh } from "./dsh.ts";

/** El error que dice que no queda ningún modelo: quien llama lo avisa a su vez. */
export class NoTargetFailure extends Error {
  /** Los motivos por los que se saltó cada objetivo. */
  readonly skips: Skip[];

  constructor(skips: Skip[]) {
    super(`no queda ningún modelo disponible (${skips.length} saltados)`);
    this.name = "NoTargetFailure";
    this.skips = skips;
  }
}

/** Por qué falló un modelo (lo decide el código, no el modelo). */
export type FailureKind = "quota" | "timeout" | "format" | "error";

/** EL ESTADO DE ENFRIAMIENTO COMPARTIDO (el de `deno-utils/free-ai`, el de las llaves gratis). */
export function sharedCoolState(path?: string): CoolState {
  const state = path ? stateFor({ path }) : stateFor({});
  if (!isCoolState(state)) throw new Error("el estado compartido no tiene la forma que necesita la cascada");
  return state;
}

/** ¿El estado que da el módulo compartido tiene la forma que la cascada necesita? */
function isCoolState(value: unknown): value is CoolState {
  if (!value || typeof value !== "object") return false;
  if (!("until" in value) || typeof value.until !== "function") return false;
  if (!("step" in value) || typeof value.step !== "function") return false;
  if (!("cool" in value) || typeof value.cool !== "function") return false;
  if (!("heal" in value) || typeof value.heal !== "function") return false;
  if (!("isFree" in value) || typeof value.isFree !== "function") return false;
  return true;
}

/**
 * LA PROPUESTA QUE VIENE DEL MODELO: se lee el JSON del texto (el modelo a veces lo envuelve o escribe su
 * razonamiento antes) y se contrasta con el contrato. Si no cumple, se dice QUÉ campo no cumple.
 */
export function parseProposal(text: string): { ok: true; value: Proposal } | { ok: false; error: string } {
  const limpio = String(text ?? "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();
  const start = limpio.indexOf("{");
  const end = limpio.lastIndexOf("}");
  if (start < 0 || end <= start) return { ok: false, error: "la respuesta no trae un JSON" };
  let raw: unknown;
  try {
    raw = JSON.parse(limpio.slice(start, end + 1));
  } catch {
    return { ok: false, error: "el JSON no se puede leer" };
  }
  const parsed = ZProposal.safeParse(raw);
  if (!parsed.success) {
    const paths = parsed.error.issues.map((issue) => issue.path.join(".")).join(", ");
    return { ok: false, error: `el JSON no cumple el contrato (${paths})` };
  }
  return { ok: true, value: parsed.data };
}

/** CLASIFICA EL FALLO DE UN MODELO (la cuota, el tiempo, el formato o lo que sea). */
export function classifyFailure(error: unknown): FailureKind {
  if (error instanceof TimeoutFailure) return "timeout";
  const text = error instanceof Error ? `${error.message} ${error.name}` : String(error);
  if (/429|402|quota|cuota|credit|insufficient|no credit/i.test(text)) return "quota";
  if (/json|contrato|formato/i.test(text)) return "format";
  return "error";
}

/** El identificador del estado de enfriamiento de un objetivo. */
export function coolId(target: Target): string {
  return `cascada:${target.provider}:${target.model}`;
}

/**
 * ENFRÍA UN OBJETIVO: la escalera del plan (30 s, 2 min, 10 min). El que contesta bien vuelve a su sitio.
 * @returns Cuánto queda enfriado (ms).
 */
export function coolTarget(state: CoolState, target: Target, ladder: number[]): number {
  const id = coolId(target);
  const previous = state.step(id);
  const index = ladder.findIndex((ms) => ms === previous);
  const next = index < 0 ? (ladder[0] ?? 30_000) : (ladder[Math.min(index + 1, ladder.length - 1)] ?? 30_000);
  return state.cool(id, next);
}

/** La pregunta a un modelo de OpenRouter: un proceso propio de `dsh` con el perfil de OpenRouter. */
async function askOpenrouter(
  config: CascadeConfig,
  target: Target,
  input: { conversation: string; prompt: string; history: Turn[] },
): Promise<{ text: string; ms: number }> {
  const started = Date.now();
  const child = new Deno.Command(config.bin, {
    args: ["--profile", config.openrouterProfile, "--json"],
    cwd: config.cwd,
    env: { ...Deno.env.toObject(), ...config.env },
    stdin: "piped",
    stdout: "piped",
    stderr: "null",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(input.prompt));
  await writer.close();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      child.kill("SIGKILL");
    } catch {
      // Ya terminó.
    }
  }, config.timeoutMs);
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let output = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      output += decoder.decode(chunk.value, { stream: true });
    }
  } catch {
    // El proceso murió: la salida que hay sirve.
  }
  clearTimeout(timer);
  if (timedOut) throw new TimeoutFailure(`el modelo ${target.model} no respondió en ${config.timeoutMs} ms`);
  const parsed = parsearDsh(output);
  if (parsed.error) throw new AcpFailure(parsed.error);
  if (!parsed.texto.trim()) throw new AcpFailure(`el modelo ${target.model} no devolvió texto`);
  return { text: parsed.texto, ms: Date.now() - started };
}

/** La pregunta por defecto: MiniMax por el proceso ACP compartido y OpenRouter en un proceso propio. */
export function defaultAsker(config: CascadeConfig): Asker {
  return async (target, input) => {
    if (target.provider === "minimax") {
      const answer = await config.client.ask(input.conversation, {
        model: target.model,
        prompt: input.prompt,
        history: input.history,
      });
      return { text: answer.text, ms: answer.ms };
    }
    return await askOpenrouter(config, target, input);
  };
}

/** La cascada: pregunta, valida, enfría y salta. */
export type Cascade = {
  /** Le pide una propuesta al primer modelo que pueda. */
  respond: (conversation: string, input: { prompt: string; history: Turn[] }) => Promise<CascadeResult>;
  /** Los objetivos, en orden. */
  targets: Target[];
};

/**
 * LA CASCADA DE RESPUESTA.
 * @param config Los objetivos, el estado de enfriamiento y el corte de la respuesta.
 * @returns La cascada (y el `respond` de quien la usa).
 */
export function createCascade(config: CascadeConfig, asker?: Asker): Cascade {
  const ask = asker ?? defaultAsker(config);
  const targets = config.targets.map((target) => ZTarget.parse(target));
  return {
    targets,
    async respond(conversation: string, input: { prompt: string; history: Turn[] }): Promise<CascadeResult> {
      const skips: Skip[] = [];
      for (const target of targets) {
        const id = coolId(target);
        if (!config.state.isFree(id)) {
          const until = config.state.until(id);
          skips.push({ id: target.id, reason: `enfriado hasta ${new Date(until).toISOString()}`, ms: 0 });
          continue;
        }
        const started = Date.now();
        try {
          const answer = await ask(target, { conversation, prompt: input.prompt, history: input.history });
          const parsed = parseProposal(answer.text);
          if (!parsed.ok) {
            // EL ERROR SE LE DEVUELVE AL MODELO UNA VEZ ANTES DE CAMBIAR.
            const retry = await ask(target, {
              conversation,
              prompt: `${input.prompt}\n\n[Tu respuesta anterior no sirve: ${parsed.error}. Responde SOLO con el JSON pedido.]`,
              history: input.history,
            });
            const second = parseProposal(retry.text);
            if (!second.ok) throw new AcpFailure(`el JSON no cumple el contrato (${second.error})`);
            config.state.heal(id);
            return { proposal: second.value, target, ms: Date.now() - started, skips };
          }
          config.state.heal(id);
          return { proposal: parsed.value, target, ms: Date.now() - started, skips };
        } catch (error) {
          const kind = classifyFailure(error);
          const until = coolTarget(config.state, target, config.ladder);
          const reason = kind === "quota" ? "sin cuota" : kind === "timeout" ? "sin respuesta a tiempo" : kind === "format" ? "respuesta inválida" : "error";
          skips.push({ id: target.id, reason: `${reason} (enfriado ${until} ms)`, ms: Date.now() - started });
        }
      }
      throw new NoTargetFailure(skips);
    },
  };
}

/** La escalera de enfriamiento del plan: 30 s, 2 min, 10 min. */
export const DEFAULT_LADDER = [...COOL_LADDER];

/** EL FICHERO DE LOS MODELOS APROBADOS (lo escribe el script de la prueba de entrada). */
const ZApprovedFile = z.object({
  generatedAt: z.string(),
  models: z.array(z.object({
    provider: z.string(),
    model: z.string(),
    passes: z.number(),
    conversations: z.number(),
    turns: z.number(),
    ms: z.number(),
    faults: z.array(z.string()),
  })),
});

/**
 * LOS OBJETIVOS DE OPENROUTER QUE PASARON LA PRUEBA DE ENTRADA (los del fichero).
 * @param path El fichero de los modelos aprobados.
 * @returns Los objetivos (si el fichero no está o no se puede leer, ninguno).
 */
export function approvedTargets(path: string): Target[] {
  let raw: unknown;
  try {
    raw = JSON.parse(Deno.readTextFileSync(path));
  } catch {
    return [];
  }
  const parsed = ZApprovedFile.safeParse(raw);
  if (!parsed.success) return [];
  const out: Target[] = [];
  for (const model of parsed.data.models) {
    if (model.provider !== "openrouter") continue;
    out.push(ZTarget.parse({ id: `${model.provider}:${model.model}`, provider: model.provider, model: model.model }));
  }
  return out;
}
