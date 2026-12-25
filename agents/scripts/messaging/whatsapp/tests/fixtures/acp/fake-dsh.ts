/**
 * EL DSH DE MENTIRA: un proceso que habla ACP como el de verdad, pero sin red, sin cuota y sin secretos.
 *
 * QUÉ HACE (para las pruebas de la cascada)
 *   - Habla JSON-RPC 2.0 por la entrada y la salida estándar, igual que el harness.
 *   - `session/new` devuelve los modelos que el perfil ofrece (para que el cliente elija con
 *     `session/set_config_option`).
 *   - `session/prompt` responde con el texto que manda la variable `FAKE_FALLS`, o con una respuesta buena.
 *
 * CÓMO SE MANDA EL COMPORTAMIENTO (variables de entorno)
 *   - `FAKE_LOG`: fichero donde se apunta lo que pasa (una línea JSON por evento).
 *   - `FAKE_FALLS`: `modelo=fallo` separados por comas. El fallo puede ser `quota` (429), `error` (500),
 *     `invalid` (responde un texto que no es JSON) o `hang` (no responde nunca).
 *   - `FAKE_DIE`: si vale `1`, el proceso se muere en el primer turno (a mitad de la respuesta).
 */
import { z } from "zod";

/** Lo que llega del cliente (una línea JSON-RPC). */
const ZRequest = z.object({
  id: z.union([z.number(), z.string()]),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
});

/** Un modelo y lo que hay que hacer con él. */
const ZFall = z.object({
  model: z.string(),
  fall: z.enum(["quota", "error", "invalid", "hang"]),
});

/** Los fallos que manda el entorno (`modelo=fallo,modelo=fallo`). */
function readFalls(): Map<string, string> {
  const out = new Map<string, string>();
  for (const piece of String(Deno.env.get("FAKE_FALLS") ?? "").split(",")) {
    const [model, fall] = piece.split("=").map((x) => (x ?? "").trim());
    if (model && fall) out.set(model, fall);
  }
  return out;
}

/** Apunta un evento en el fichero de registro (si hay). */
function log(event: Record<string, unknown>): void {
  const path = Deno.env.get("FAKE_LOG");
  if (!path) return;
  Deno.writeTextFileSync(path, `${JSON.stringify(event)}\n`, { append: true });
}

/** La marca de la conversación que el test pone en el prompt (`CONV:c1`). */
function markerOf(prompt: string): string {
  const found = /CONV:([\w-]+)/.exec(prompt);
  return found?.[1] ?? "sin-marca";
}

const falls = readFalls();
const sessions = new Map<string, string>();
let counter = 0;
/** Si el proceso ya se mató una vez (en este registro), no se vuelve a matar: el cliente lo levanta otro. */
let died = logHasDie();

/** ¿Ya se mató el proceso antes (en este registro)? */
function logHasDie(): boolean {
  const path = Deno.env.get("FAKE_LOG");
  if (!path) return false;
  try {
    return Deno.readTextFileSync(path).includes('"event":"die"');
  } catch {
    return false;
  }
}

/** Los modelos que el perfil ofrece (el cliente elige uno con `session/set_config_option`). */
const MODEL_OPTIONS = [
  { value: "MiniMax-M2.7-highspeed" },
  { value: "MiniMax-M3.1-Flash" },
  { value: "MiniMax-M2.5" },
  { value: "MiniMax-M2.7" },
];

/** Los efforts que el perfil ofrece. */
const EFFORT_OPTIONS = [{ value: "low" }, { value: "medium" }];

/** Escribe un mensaje JSON-RPC. */
async function send(message: Record<string, unknown>): Promise<void> {
  const encoder = new TextEncoder();
  await Deno.stdout.write(encoder.encode(`${JSON.stringify(message)}\n`));
}

/** Responde a una petición. */
async function reply(id: number | string, result: unknown): Promise<void> {
  await send({ jsonrpc: "2.0", id, result });
}

/** Responde con un error. */
async function fail(id: number | string, code: number, message: string): Promise<void> {
  await send({ jsonrpc: "2.0", id, error: { code, message } });
}

/** Atiende una petición del cliente. */
async function handle(request: z.infer<typeof ZRequest>): Promise<void> {
  const { id, method, params } = request;
  if (method === "initialize") {
    log({ event: "initialize" });
    await reply(id, { protocolVersion: 1, capabilities: {} });
    return;
  }
  if (method === "session/new") {
    counter += 1;
    const sessionId = `s-${counter}`;
    sessions.set(sessionId, "MiniMax-M2.7-highspeed");
    log({ event: "session/new", sessionId });
    await reply(id, {
      sessionId,
      configOptions: [
        { id: "model", category: "model", currentValue: "MiniMax-M2.7-highspeed", options: MODEL_OPTIONS },
        { id: "effort", category: "effort", currentValue: "medium", options: EFFORT_OPTIONS },
      ],
    });
    return;
  }
  if (method === "session/set_config_option") {
    const sessionId = String(params?.["sessionId"] ?? "");
    const value = String(params?.["value"] ?? "");
    // SOLO la opción del modelo cambia el modelo de la sesión (el effort es otra cosa).
    if (String(params?.["configId"] ?? "") === "model") sessions.set(sessionId, value);
    log({ event: "set_config_option", sessionId, value });
    await reply(id, { configOptions: [] });
    return;
  }
  if (method === "session/prompt") {
    const sessionId = String(params?.["sessionId"] ?? "");
    const blocks = (params?.["prompt"] ?? []) as { text?: string }[];
    const prompt = blocks.map((block) => block.text ?? "").join("\n");
    const model = sessions.get(sessionId) ?? "desconocido";
    log({ event: "prompt", sessionId, model, prompt });
    if (Deno.env.get("FAKE_DIE") === "1" && !died) {
      died = true;
      log({ event: "die", sessionId, model });
      Deno.exit(1);
    }
    const fall = falls.get(model);
    if (fall === "hang") return;
    if (fall === "quota") {
      await fail(id, -32000, "429 quota exhausted");
      return;
    }
    if (fall === "error") {
      await fail(id, -32000, "500 internal error");
      return;
    }
    if (fall === "invalid") {
      await send({
        jsonrpc: "2.0",
        method: "session/update",
        params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { text: "esto no es un JSON" } } },
      });
      await reply(id, { stopReason: "end_turn" });
      return;
    }
    const marker = markerOf(prompt);
    await send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { text: JSON.stringify({ text: `respuesta de ${marker}`, options: ["ok"], reason: "prueba" }) },
        },
      },
    });
    await reply(id, { stopReason: "end_turn" });
    return;
  }
  await fail(id, -32601, "no");
}

/** Lee la entrada del cliente (una línea por petición). */
async function readLoop(): Promise<void> {
  const decoder = new TextDecoder();
  let buffer = "";
  const reader = Deno.stdin.readable.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let cut = buffer.indexOf("\n");
    while (cut >= 0) {
      const line = buffer.slice(0, cut).trim();
      buffer = buffer.slice(cut + 1);
      if (line) {
        const parsed = ZRequest.safeParse(JSON.parse(line));
        if (parsed.success) await handle(parsed.data);
      }
      cut = buffer.indexOf("\n");
    }
  }
}

await readLoop();
