/** Envío a Meta: qué se reintenta (5xx, throttling) y qué no (ventana, pago, prueba), y el troceo. */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { crearEnviador } from "../../src/gateway/graph.ts";
import { cuerpoTexto } from "../../src/gateway/graph.ts";
import { decidir } from "../../src/gateway/graph.ts";
import { trocear } from "../../src/gateway/graph.ts";

/** fetch de mentira que contesta en orden las respuestas dadas. */
function fetchFalso(respuestas: [number, unknown][]) {
  const pedidos: string[] = [];
  const f = (url: string | URL | Request) => {
    pedidos.push(String(url));
    const [status, json] = respuestas.shift() ?? [500, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }));
  };
  return { f: f as typeof fetch, pedidos };
}

Deno.test("graph: decidir reintenta 5xx, red y throttling; no reintenta ventana, pago ni destinatario de prueba", () => {
  assert(decidir(null, 500, 1).reintentar);
  assert(decidir(null, 0, 1).reintentar);
  assert(decidir(130429, 400, 1).reintentar);
  assertEquals(decidir(null, 429, 1, 3).esperaMs, 3000);
  for (const c of [131047, 131042, 131030, 368, 190, 100]) assertEquals(decidir(c, 400, 1).reintentar, false, String(c));
});

Deno.test("graph: un 500 y luego ok = enviado al segundo intento, con el wamid", async () => {
  const { f, pedidos } = fetchFalso([[500, { error: { code: 1, message: "tmp" } }], [200, { messages: [{ id: "wamid.OK" }] }]]);
  const enviar = crearEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3 });
  const r = await enviar("PH1", cuerpoTexto("57300", "hola"));
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
  assertEquals(pedidos[0], "https://graph.facebook.com/v25.0/PH1/messages");
});

Deno.test("graph: cuenta bloqueada por pago (131042) falla de una, sin reintentos y sin lanzar", async () => {
  const { f, pedidos } = fetchFalso([[400, { error: { code: 131042, message: "Business eligibility payment issue" } }]]);
  const r = await crearEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0 })("PH1", cuerpoTexto("57300", "hola"));
  assertEquals([r.ok, r.codigo, pedidos.length], [false, 131042, 1]);
  assert(r.error?.startsWith("131042"));
});

Deno.test("graph: el `Retry-After` de Meta se respeta: se reintenta y el mensaje sale", async () => {
  const respuestas: [number, unknown, Record<string, string>][] = [
    [429, { error: { code: 130429, message: "throttled" } }, { "retry-after": "0" }],
    [200, { messages: [{ id: "wamid.OK" }] }, {}],
  ];
  const f = ((_url: string | URL | Request) => {
    const [status, json, headers] = respuestas.shift() ?? [500, {}, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers }));
  }) as typeof fetch;
  const r = await crearEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3 })("PH1", cuerpoTexto("57300", "hola"));
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
});

Deno.test("graph: el `Retry-After` de Meta se respeta ENTERO (el tope de la espera no lo recorta)", async () => {
  const esperas: number[] = [];
  const esperaFalsa = (ms: number) => {
    esperas.push(ms);
    return Promise.resolve();
  };
  const respuestas: [number, unknown, Record<string, string>][] = [
    [429, { error: { code: 130429, message: "throttled" } }, { "retry-after": "120" }],
    [200, { messages: [{ id: "wamid.OK" }] }, {}],
  ];
  const f = ((_url: string | URL | Request) => {
    const [status, json, headers] = respuestas.shift() ?? [500, {}, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers }));
  }) as typeof fetch;
  const r = await crearEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3, espera: esperaFalsa })(
    "PH1",
    cuerpoTexto("57300", "hola"),
  );
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
  // Meta pidió 120 s: se esperan 120 s (no 30, que era lo que recortaba el tope del módulo).
  assertEquals(esperas, [120_000]);
});

Deno.test("graph: trocear respeta el máximo y corta por párrafos", () => {
  const t = trocear(`${"a".repeat(30)}\n\n${"b".repeat(30)}`, 40);
  assertEquals(t, ["a".repeat(30), "b".repeat(30)]);
  assert(trocear("x".repeat(9000)).every((p) => p.length <= 4000));
});
