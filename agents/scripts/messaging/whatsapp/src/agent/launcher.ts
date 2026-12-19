/**
 * LANZADOR DE MODELOS: la única puerta por la que se habla con un modelo.
 *
 * Dos formas, según lo que haya instalado la máquina:
 *   - `dsh-modelo -m <alias> -p <perfil>` (VPS: `/usr/local/bin/dsh-modelo`): elige el modelo por ALIAS y salta
 *     al siguiente de la pila si ese se queda sin cuota (minimax-m3 → qwen). Es la que se usa cuando la
 *     rama o la clasificación necesitan un modelo concreto.
 *   - `dsh --profile <perfil> --json` (PC o modo simple): el perfil ya trae su modelo.
 *
 * En ambos casos el prompt va por stdin, la salida son eventos JSON por línea y el modelo elegido se devuelve
 * con la respuesta (para registrar qué se lanzó). NUNCA se usa DeepSeek: el harness no tiene ese alias y aquí
 * no se escribe a mano.
 */
import { readEnv } from "./dsh-bot.ts";
import { parsearDsh } from "./dsh-bot.ts";
import { reasoningDsh } from "./dsh.ts";
import { log } from "../core/log.ts";
import { logFailure } from "../core/log.ts";
import type { Config } from "../core/schemas.ts";
import type { Usage } from "./dsh.ts";

/** Una petición al lanzador. */
export type Launch = {
  /** Alias (o pila `a,b`) del modelo. */
  modelo: string;
  /** Perfil dsh. */
  perfil: string;
  /** Prompt (va por stdin). */
  prompt: string;
  /** Corte en ms (si no, el de la configuración). */
  timeoutMs?: number;
  /**
   * No reintentar con el perfil de respaldo (lo usa el sondeo: se pregunta al modelo que se va a usar).
   */
  sinRespaldo?: boolean;
  /** La carpeta donde arranca el agente (la RAÍZ de la app); si no, la de la configuración. */
  cwd?: string | null;
};

/** Lo que devuelve el lanzador. */
export type Result = {
  texto: string;
  sesionId: string | null;
  modelo: string;
  perfil: string;
  error: string | null;
  /** El PROVEEDOR que contestó (nunca una llave): `minimax` u `openrouter`. */
  proveedor: string | null;
  /** Los tokens del turno (entrada, salida y caché leída). */
  uso: Usage | null;
  /** EL HILO DE PENSAMIENTO del agente (nativo o escrito entre etiquetas); vacío si no razonó. */
  razonamiento?: string;
  /** El alias que contestó (`minimax-m3`, `qwen`…), si `dsh-modelo` lo dijo. */
  alias?: string | null;
};

/**
 * EL PROVEEDOR DE UN ALIAS: lo que se registra en el log (nunca una llave, nunca un token).
 * Los alias de MiniMax (la pila que empieza por `minimax`) y los de OpenRouter (`qwen`, `nemo`, `nemo2`).
 */
export function proveedorOfAlias(alias: string): string {
  const a = String(alias ?? "").trim();
  if (a.startsWith("minimax")) return "minimax";
  if (a === "qwen" || a === "nemo" || a === "nemo2") return "openrouter";
  return a || "desconocido";
}

/** El alias que contestó: `dsh-modelo` lo dice en su stderr («[dsh-modelo] respondio <alias>»). */
export function aliasOfStderr(stderr: string): string | null {
  const m = /\[dsh-modelo\]\s*respondio\s+(\S+)/.exec(String(stderr ?? ""));
  return m ? m[1] : null;
}

/** El lanzador: pide un texto a un modelo. */
export type Launcher = (op: Launch) => Promise<Result>;

/** El entorno del proceso dsh: el del sistema + el del fichero de claves, sin los secretos de WhatsApp. */
export function dshEnvironment(cfg: Config): Record<string, string> {
  const env: Record<string, string> = { ...Deno.env.toObject(), ...readEnv(cfg.dshEnv) };
  if (!env["MINIMAX_2_API_KEY"] && env["MINIMAX_API_KEY"]) env["MINIMAX_2_API_KEY"] = env["MINIMAX_API_KEY"];
  delete env["MINIMAX_APROBADO"];
  for (const k of ["WA_TOKEN", "WA_APP_SECRET", "WA_ADMIN_TOKEN", "WA_VERIFY_TOKEN", "WA_CRM_TOKEN"]) delete env[k];
  if (cfg.dshModelosDir) env["DSH_MODELOS_DIR"] = cfg.dshModelosDir;
  return env;
}

/** Los argumentos según el lanzador que haya. */
export function argumentosLauncher(cfg: Config, modelo: string, profile: string): string[] {
  if (cfg.dshModeloBin) {
    const previos = cfg.dshModeloArgs.split(/\s+/).filter(Boolean);
    return [...previos, "-m", modelo, "-p", profile, "--", "--permission-mode", "read-only", "--json"];
  }
  return ["--profile", profile, "--json"];
}

/** Corre dsh una vez (con el modelo que toque) y devuelve su salida parseada. */
export async function correr(cfg: Config, op: Launch): Promise<Result> {
  const env = dshEnvironment(cfg);
  // El modelo (o pila) también por entorno: el envoltorio público del VPS (dsh-wa-public) no recibe `-m`.
  env["WA_MODELO"] = op.modelo;
  const args = argumentosLauncher(cfg, op.modelo, op.perfil);
  const bin = cfg.dshModeloBin || cfg.dshBin;
  const cwd = op.cwd || cfg.dshCwd;
  await Deno.mkdir(cwd, { recursive: true }).catch(() => {});
  const child = new Deno.Command(bin, { args, cwd, env, clearEnv: true, stdin: "piped", stdout: "piped", stderr: "piped" }).spawn();
  const reloj = setTimeout(() => {
    try {
      child.kill("SIGKILL");
    } catch { /* ya terminó */ }
  }, op.timeoutMs ?? cfg.dshTimeoutMs);
  const w = child.stdin.getWriter();
  await w.write(new TextEncoder().encode(op.prompt));
  await w.close();
  const out = await child.output();
  clearTimeout(reloj);
  const err = new TextDecoder().decode(out.stderr).trim();
  const stdout = new TextDecoder().decode(out.stdout);
  const r = parsearDsh(stdout);
  // QUIÉN CONTESTÓ: el lanzador del VPS (`dsh-modelo`) dice en su stderr qué alias respondió. Sin eso no se
  // sabe si fue MiniMax o el respaldo de OpenRouter (y no se puede auditar el ahorro).
  const alias = aliasOfStderr(err);
  if (r.texto.trim()) {
    return {
      texto: r.texto.trim(),
      sesionId: r.sesionId,
      modelo: op.modelo,
      perfil: op.perfil,
      error: null,
      proveedor: alias ? proveedorOfAlias(alias) : null,
      uso: r.uso,
      razonamiento: reasoningDsh(stdout),
      alias,
    };
  }
  throw new Error(`dsh ${op.perfil} (${op.modelo}) sin respuesta (code=${out.code}): ${r.error ?? err.slice(-300) ?? "vacío"}`);
}

/**
 * El sondeo BARATO: un turno mínimo ("ok") al modelo y perfil que se van a usar.
 * Si el modelo contesta, hay cuota; si no (429/402/sin credits), no la hay.
 * No reintenta con el perfil de respaldo: aquí se pregunta al modelo que se va a usar.
 */
export async function sondearModelo(cfg: Config, alias: string, profile: string): Promise<boolean> {
  try {
    const r = await correr(cfg, { modelo: alias, perfil: profile, prompt: "Responde solo: ok", timeoutMs: 25_000, sinRespaldo: true });
    return Boolean(r.texto.trim());
  } catch (e) {
    logFailure("modelo_sondeo_error", e, { modelo: alias, perfil: profile });
    return false;
  }
}

/**
 * El lanzador de verdad: usa el modelo pedido y, si ese falla, prueba con el perfil de respaldo.
 * Se registra qué se lanzó (modelo, perfil, purpose) para poder auditarlo después.
 */
export function createLauncher(cfg: Config): Launcher {
  return async (op: Launch): Promise<Result> => {
    try {
      const r = await correr(cfg, op);
      // QUÉ PROVEEDOR CONTESTÓ (y cuánto consumió): sin llaves, sin tokens de autenticación.
      log("modelo_lanzado", {
        modelo: op.modelo,
        proveedor: r.proveedor,
        perfil: op.perfil,
        chars: r.texto.length,
        tokens: r.uso ? { entrada: r.uso.entrada, salida: r.uso.salida, cache: r.uso.cache } : null,
      });
      return r;
    } catch (e) {
      logFailure("modelo_error", e, { modelo: op.modelo, perfil: op.perfil });
      // Con `sinRespaldo` NO se reintenta con el perfil de respaldo.
      if (!op.sinRespaldo && cfg.dshPerfilRespaldo && cfg.dshPerfilRespaldo !== op.perfil) {
        const r = await correr(cfg, { ...op, perfil: cfg.dshPerfilRespaldo });
        log("modelo_lanzado", {
          modelo: op.modelo,
          proveedor: r.proveedor,
          perfil: cfg.dshPerfilRespaldo,
          chars: r.texto.length,
          respaldo: true,
          tokens: r.uso ? { entrada: r.uso.entrada, salida: r.uso.salida, cache: r.uso.cache } : null,
        });
        return r;
      }
      throw e;
    }
  };
}
