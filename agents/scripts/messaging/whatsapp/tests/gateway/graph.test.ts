/** Envío a Meta: qué se reintenta (5xx, throttling) y qué no (ventana, pago, prueba), y el troceo. */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { createEnviador } from "../../src/gateway/graph.ts";
import { bodyList, bodyText } from "../../src/gateway/graph.ts";
import { decide } from "../../src/gateway/graph.ts";
import { split } from "../../src/gateway/graph.ts";

/** fetch de mentira que contesta en orden las respuestas dadas. */
function fetchFalse(responses: [number, unknown][]) {
  const orders: string[] = [];
  const f = (url: string | URL | Request) => {
    orders.push(String(url));
    const [status, json] = responses.shift() ?? [500, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }));
  };
  return { f: f as typeof fetch, pedidos: orders };
}

Deno.test("graph: decidir reintenta 5xx, red y throttling; no reintenta ventana, pago ni destinatario de prueba", () => {
  assert(decide(null, 500, 1).reintentar);
  assert(decide(null, 0, 1).reintentar);
  assert(decide(130429, 400, 1).reintentar);
  assertEquals(decide(null, 429, 1, 3).esperaMs, 3000);
  for (const c of [131047, 131042, 131030, 368, 190, 100]) assertEquals(decide(c, 400, 1).reintentar, false, String(c));
});

Deno.test("graph: un 500 y luego ok = enviado al segundo intento, con el wamid", async () => {
  const { f, pedidos: orders } = fetchFalse([[500, { error: { code: 1, message: "tmp" } }], [200, { messages: [{ id: "wamid.OK" }] }]]);
  const send = createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3 });
  const r = await send("PH1", bodyText("57300", "hola"));
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
  assertEquals(orders[0], "https://graph.facebook.com/v25.0/PH1/messages");
});

Deno.test("graph: cuenta bloqueada por pago (131042) falla de una, sin reintentos y sin lanzar", async () => {
  const { f, pedidos: orders } = fetchFalse([[400, { error: { code: 131042, message: "Business eligibility payment issue" } }]]);
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0 })("PH1", bodyText("57300", "hola"));
  assertEquals([r.ok, r.codigo, orders.length], [false, 131042, 1]);
  assert(r.error?.startsWith("131042"));
});

Deno.test("graph: el `Retry-After` de Meta se respeta: se reintenta y el mensaje sale", async () => {
  const responses: [number, unknown, Record<string, string>][] = [
    [429, { error: { code: 130429, message: "throttled" } }, { "retry-after": "0" }],
    [200, { messages: [{ id: "wamid.OK" }] }, {}],
  ];
  const f = ((_url: string | URL | Request) => {
    const [status, json, headers] = responses.shift() ?? [500, {}, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers }));
  }) as typeof fetch;
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3 })("PH1", bodyText("57300", "hola"));
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
});

Deno.test("graph: el `Retry-After` de Meta se respeta ENTERO (el tope de la espera no lo recorta)", async () => {
  const esperas: number[] = [];
  const esperaFalse = (ms: number) => {
    esperas.push(ms);
    return Promise.resolve();
  };
  const responses: [number, unknown, Record<string, string>][] = [
    [429, { error: { code: 130429, message: "throttled" } }, { "retry-after": "120" }],
    [200, { messages: [{ id: "wamid.OK" }] }, {}],
  ];
  const f = ((_url: string | URL | Request) => {
    const [status, json, headers] = responses.shift() ?? [500, {}, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers }));
  }) as typeof fetch;
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3, espera: esperaFalse })(
    "PH1",
    bodyText("57300", "hola"),
  );
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
  // Meta pidió 120 s: se esperan 120 s (no 30, que era lo que recortaba el tope del módulo).
  assertEquals(esperas, [120_000]);
});

Deno.test("graph: trocear respeta el máximo y corta por párrafos", () => {
  const t = split(`${"a".repeat(30)}\n\n${"b".repeat(30)}`, 40);
  assertEquals(t, ["a".repeat(30), "b".repeat(30)]);
  assert(split("x".repeat(9000)).every((p) => p.length <= 4000));
});

Deno.test("graph: una lista SIEMPRE lleva el botón que la abre (sin él Meta la rechaza con 131009)", () => {
  type Interactive = { interactive: { action: { button: string; sections: { rows: { id: string; title: string }[] }[] } } };
  const filas = [{ id: "opn:m1:1", titulo: "Opción 1" }];
  const porDefecto = bodyList("57300", "Elige", [{ filas }]) as Interactive;
  assertEquals(porDefecto.interactive.action.button, "Ver opciones");
  assertEquals(porDefecto.interactive.action.sections[0]?.rows[0]?.id, "opn:m1:1");
  assertEquals((bodyList("57300", "Elige", [{ filas }], "Ver el menú completo de hoy") as Interactive).interactive.action.button.length, 20);
});

Deno.test("graph: una opción que no cabe en el título va entera en la descripción de su fila", () => {
  type Rows = { interactive: { action: { sections: { rows: { title: string; description?: string }[] }[] } } };
  const larga = "Quiero recoger el pedido en la sede del centro";
  const cuerpo = bodyList("57300", "Elige", [{ filas: [{ titulo: "Quiero recoger el", descripcion: larga }, { titulo: "Sí" }] }]) as Rows;
  assertEquals(cuerpo.interactive.action.sections[0]?.rows.map((r) => r.description), [larga, undefined]);
});

Deno.test("graph: un rechazo definitivo se intenta UNA vez y así lo dice", async () => {
  const { f, pedidos } = fetchFalse([[400, { error: { code: 131009, message: "Parameter value is not valid" } }]]);
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0 })("PH1", bodyText("57300", "hola"));
  assertEquals([r.ok, r.codigo, r.intentos, pedidos.length], [false, 131009, 1, 1]);
});
