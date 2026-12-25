/**
 * LA CASCADA DE RESPUESTA (el QUÉ): qué pasa cuando un modelo falla, cuándo se enfría y qué se le
 * devuelve a quien llama.
 *
 * LAS PRUEBAS NO TOCAN LA RED NI LA CUOTA: el `dsh` es de mentira (`tests/fixtures/acp/fake-dsh.ts`).
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { createAcpClient } from "../../src/agent/acp.ts";
import { createCascade, coolId, coolTarget, NoTargetFailure, parseProposal, sharedCoolState } from "../../src/agent/cascade.ts";
import { COOL_LADDER, MINIMAX_MODEL_ORDER, ZAcpConfig } from "../../src/agent/schemas.ts";
import type { CascadeConfig, Target } from "../../src/agent/schemas.ts";

/** El DSH DE MENTIRA (el proceso que habla ACP sin red). */
const FAKE = new URL("../fixtures/acp/fake-dsh.ts", import.meta.url).pathname;

/** El modelo que va primero (el del plan, §5). */
const FIRST: Target = { id: "minimax:M2.7-highspeed", provider: "minimax", model: "M2.7-highspeed" };
/** El que va después. */
const SECOND: Target = { id: "minimax:M3.1-Flash low", provider: "minimax", model: "M3.1-Flash low" };

/** Un dsh de mentira con su registro. */
async function fakeDsh(env: Record<string, string>): Promise<{ logPath: string; events: () => Record<string, unknown>[] }> {
  const dir = await Deno.makeTempDir({ prefix: "cascada-fake-" });
  const logPath = `${dir}/eventos.jsonl`;
  await Deno.writeTextFile(logPath, "");
  return {
    logPath,
    events: () => {
      const raw = Deno.readTextFileSync(logPath).trim();
      if (!raw) return [];
      return raw.split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
    },
  };
}

/** La cascada de una prueba, con el dsh de mentira. */
function cascadeFor(
  logPath: string,
  targets: Target[],
  extra: Partial<CascadeConfig> = {},
): { client: ReturnType<typeof createAcpClient>; cascade: ReturnType<typeof createCascade> } {
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: logPath },
    timeoutMs: 12000,
    sessionIdleMs: 600000,
  });
  const config: CascadeConfig = {
    client,
    targets,
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
    ...extra,
  };
  return { client, cascade: createCascade(config) };
}

Deno.test("cascada: un 429 del primer modelo pasa al siguiente y queda registrado por qué", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_FALLS: "MiniMax-M2.7-highspeed=quota" },
  });
  const cascade = createCascade({
    client,
    targets: [FIRST, SECOND],
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  });
  const result = await cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  assertEquals(result.target.id, SECOND.id);
  assertEquals(result.skips.length, 1);
  assert(result.skips[0].reason.includes("cuota"));
  assert(result.proposal.text.includes("c1"));
  const prompts = fake.events().filter((event) => event["event"] === "prompt");
  assertEquals(prompts.length, 2);
  assertEquals(prompts[0]["model"], "MiniMax-M2.7-highspeed");
  assertEquals(prompts[1]["model"], "MiniMax-M3.1-Flash");
  client.close();
});

Deno.test("cascada: el corte por tiempo pasa al siguiente modelo", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_FALLS: "MiniMax-M2.7-highspeed=hang" },
  });
  const cascade = createCascade({
    client,
    targets: [FIRST, SECOND],
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  });
  const started = Date.now();
  const result = await cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  assertEquals(result.target.id, SECOND.id);
  assert(result.skips[0].reason.includes("sin respuesta a tiempo"));
  assert(Date.now() - started >= 12000);
  client.close();
});

Deno.test("cascada: un JSON que no cumple se le devuelve al modelo una vez y, si no lo arregla, se cambia", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_FALLS: "MiniMax-M2.7-highspeed=invalid" },
  });
  const cascade = createCascade({
    client,
    targets: [FIRST, SECOND],
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  });
  const result = await cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  assertEquals(result.target.id, SECOND.id);
  assert(result.skips[0].reason.includes("respuesta inválida"));
  const prompts = fake.events().filter((event) => event["event"] === "prompt");
  assertEquals(prompts.length, 3);
  assert(String(prompts[1]["prompt"]).includes("no sirve"));
  client.close();
});

Deno.test("cascada: el modelo frío no se vuelve a llamar antes de tiempo", async () => {
  const fake = await fakeDsh({});
  const state = sharedCoolState();
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_FALLS: "MiniMax-M2.7-highspeed=quota" },
  });
  const config: CascadeConfig = {
    client,
    targets: [FIRST, SECOND],
    state,
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  };
  const first = createCascade(config);
  await first.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  const callsBefore = fake.events().filter((event) => event["event"] === "prompt").length;
  const second = createCascade(config);
  const result = await second.respond("c2", { prompt: "CONV:c2 hola", history: [] });
  assertEquals(result.target.id, SECOND.id);
  assert(result.skips[0].reason.includes("enfriado"));
  const callsAfter = fake.events().filter((event) => event["event"] === "prompt").length;
  assertEquals(callsAfter - callsBefore, 1);
  const last = fake.events().filter((event) => event["event"] === "prompt").at(-1);
  assertEquals(last?.["model"], "MiniMax-M3.1-Flash");
  client.close();
});

Deno.test("cascada: el que contesta bien vuelve a su sitio y el que falla se enfría por la escalera", async () => {
  const state = sharedCoolState();
  const id = coolId(FIRST);
  assertEquals(state.until(id), 0);
  const first = coolTarget(state, FIRST, [...COOL_LADDER]);
  assertEquals(first, 30000);
  assert(state.until(id) > Date.now());
  const second = coolTarget(state, FIRST, [...COOL_LADDER]);
  assertEquals(second, 120000);
  const third = coolTarget(state, FIRST, [...COOL_LADDER]);
  assertEquals(third, 600000);
  state.heal(id);
  assertEquals(state.until(id), 0);
  assertEquals(coolTarget(state, FIRST, [...COOL_LADDER]), 30000);
});

Deno.test("cascada: dos conversaciones a la vez no se mezclan", async () => {
  const fake = await fakeDsh({});
  const { client, cascade } = cascadeFor(fake.logPath, [FIRST]);
  const [one, other] = await Promise.all([
    cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] }),
    cascade.respond("c2", { prompt: "CONV:c2 hola", history: [] }),
  ]);
  assert(one.proposal.text.includes("c1"));
  assert(!one.proposal.text.includes("c2"));
  assert(other.proposal.text.includes("c2"));
  assert(!other.proposal.text.includes("c1"));
  const prompts = fake.events().filter((event) => event["event"] === "prompt");
  assertEquals(prompts.length, 2);
  assert(prompts[0]["sessionId"] !== prompts[1]["sessionId"]);
  client.close();
});

Deno.test("cascada: matar el proceso a mitad de un turno no pierde la petición", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_DIE: "1" },
    restartsMax: 2,
  });
  const cascade = createCascade({
    client,
    targets: [FIRST],
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  });
  const result = await cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  assert(result.proposal.text.includes("c1"));
  const events = fake.events();
  assert(events.some((event) => event["event"] === "die"));
  assertEquals(events.filter((event) => event["event"] === "initialize").length, 2);
  client.close();
});

Deno.test("cascada: la sesión se cierra sin movimiento y se retoma con el historial", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath },
    sessionIdleMs: 50,
  });
  const first = await client.ask("c1", { model: "M2.5", prompt: "CONV:c1 hola", history: [] });
  assert(first.text.includes("c1"));
  await new Promise((resolve) => setTimeout(resolve, 120));
  const second = await client.ask("c1", { model: "M2.5", prompt: "CONV:c1 otra vez", history: [{ role: "user", text: "hola" }] });
  assert(second.text.includes("c1"));
  const events = fake.events();
  assertEquals(events.filter((event) => event["event"] === "session/new").length, 2);
  const prompts = events.filter((event) => event["event"] === "prompt");
  assert(String(prompts[1]["prompt"]).includes("Cliente: hola"));
  client.close();
});

Deno.test("cascada: cuando no queda ninguno, avisa a quien llama", async () => {
  const fake = await fakeDsh({});
  const client = createAcpClient({
    bin: "deno",
    args: ["run", "-A", FAKE],
    cwd: Deno.cwd(),
    env: { FAKE_LOG: fake.logPath, FAKE_FALLS: "MiniMax-M2.7-highspeed=quota,MiniMax-M3.1-Flash=quota" },
  });
  const cascade = createCascade({
    client,
    targets: [FIRST, SECOND],
    state: sharedCoolState(),
    ladder: [...COOL_LADDER],
    timeoutMs: 12000,
    bin: "deno",
    openrouterProfile: "dsh-openrouter",
    cwd: Deno.cwd(),
    env: {},
  });
  const failure = await assertRejects(() => cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] }), NoTargetFailure);
  assert(failure instanceof NoTargetFailure);
  assertEquals(failure.skips.length, 2);
  assert(failure.message.includes("no queda ningún modelo"));
  client.close();
});

Deno.test("cascada: el modelo se elige con session/set_config_option (y el effort también)", async () => {
  const fake = await fakeDsh({});
  const { client, cascade } = cascadeFor(fake.logPath, [SECOND]);
  await cascade.respond("c1", { prompt: "CONV:c1 hola", history: [] });
  const chosen = fake.events().filter((event) => event["event"] === "set_config_option");
  assert(chosen.some((event) => event["value"] === "MiniMax-M3.1-Flash"));
  assert(chosen.some((event) => event["value"] === "low"));
  client.close();
});

Deno.test("cascada: los valores del plan (12 s de corte, 10 min de sesión, 30 s, 2 min y 10 min de enfriamiento)", () => {
  const config = ZAcpConfig.parse({});
  assertEquals(config.timeoutMs, 12000);
  assertEquals(config.sessionIdleMs, 600000);
  assertEquals([...COOL_LADDER], [30000, 120000, 600000]);
  assertEquals([...MINIMAX_MODEL_ORDER], ["M2.7-highspeed", "M3.1-Flash low", "M2.5", "M2.7"]);
});

Deno.test("cascada: la propuesta se lee del texto del modelo y se dice qué campo no cumple", () => {
  const good = parseProposal('<think>pienso</think>{"text":"hola","options":["uno"],"reason":"porque"}');
  assert(good.ok);
  assert(good.ok ? good.value.text : "");
  const bad = parseProposal("esto no es un JSON");
  assert(!bad.ok);
  assert(bad.ok ? "" : bad.error.includes("JSON"));
  const invalid = parseProposal('{"text":"hola","options":["una opción que es muy larga"],"reason":""}');
  assert(!invalid.ok);
});
