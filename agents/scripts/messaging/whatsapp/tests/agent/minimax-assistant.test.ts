/**
 * EL ASISTENTE: el modelo (en modo económico: lo gratis primero, MiniMax M3 de respaldo), el prompt mínimo (estilo al
 * principio, historial corto) y lo que se registra (el proveedor que contestó y los tokens; nunca una llave).
 *
 * Son pruebas del QUÉ (qué modelo, qué pila, qué lleva el prompt y qué se registra), no del CÓMO.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { assemblePrompt, ESTILO_RESPONSE, WINDOW_HISTORY } from "../../src/agent/dsh-bot.ts";
import { parsearDsh } from "../../src/agent/dsh.ts";
import { aliasOfStderr, proveedorOfAlias } from "../../src/agent/launcher.ts";
import { readRegistry } from "../../src/gateway/branches.ts";

Deno.test("asistente: va en modo económico, también lo que dice la configuración", () => {
  const registry = readRegistry("");
  assertEquals(registry.charla.modelo, "eco");
  assertEquals(registry.charla.pila, "eco");
  const real = readRegistry(Deno.readTextFileSync(new URL("../../config/branches.yml", import.meta.url)));
  assertEquals([real.charla.pila, real.clasificacion.pila], ["eco", "eco"]);
  assertEquals(registry.clasificacion.pila, "eco");
  // Las ramas heredan la pila de la charla.
  const withBranch = readRegistry(
    "charla:\n  modelo: eco\n  pila: eco,otro\nramas:\n  - id: pago\n    titulo: Pago\n    descripcion: x\n    accion: crear_pago\n",
  );
  assertEquals(withBranch.ramas[0].pila, "eco,otro");
  // Una rama con pila propia manda.
  const propia = readRegistry(
    "charla:\n  modelo: eco\n  pila: eco,otro\nramas:\n  - id: codigo\n    titulo: Codigo\n    descripcion: x\n    modelo: minimax\n    pila: minimax\n    accion: rechazar_codigo\n",
  );
  assertEquals(propia.ramas[0].pila, "minimax");
});

Deno.test("asistente: el prompt lleva el estilo al principio (prefijo estable) y el historial corto", () => {
  const turns = [
    { role: "user" as const, content: "hola" },
    { role: "assistant" as const, content: "¿qué tal?" },
    { role: "user" as const, content: "¿precio?" },
  ];
  const p = assemblePrompt("# Contrato X", turns);
  // El estilo va en el prefijo estable (después del contrato), para que el proveedor lo cachee.
  assert(p.indexOf(ESTILO_RESPONSE) < p.indexOf("## Canal: WhatsApp"));
  assert(p.includes("## Cómo respondes"));
  // El historial es una ventana: con más turnos de los que caben, se cortan los viejos.
  const long = Array.from({ length: WINDOW_HISTORY + 3 }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `mensaje viejo ${i}`,
  }));
  const withWindow = assemblePrompt("# Contrato X", [...long, { role: "user", content: "el ultimo" }]);
  assert(withWindow.includes("el ultimo"));
  assert(!withWindow.includes("mensaje viejo 0"));
  assert(withWindow.includes(`los ultimos ${WINDOW_HISTORY} turnos`));
});

Deno.test("asistente: del turno se leen los tokens (entrada, salida y caché)", () => {
  const output = [
    '{"type":"status","phase":"step_end","turn":1,"step":1,"usage":{"inputTokens":2624,"outputTokens":37,"totalTokens":2661,"cacheReadTokens":128}}',
    '{"type":"final","text":"Hola","reason":{"kind":"completed"}}',
  ].join("\n");
  const r = parsearDsh(output);
  assertEquals(r.texto, "Hola");
  assertEquals(r.uso, { entrada: 2624, salida: 37, cache: 128 });
});

Deno.test("asistente: el proveedor que contestó se lee del lanzador (nunca una llave)", () => {
  assertEquals(proveedorOfAlias("minimax-m3"), "minimax");
  assertEquals(proveedorOfAlias("minimax"), "minimax");
  assertEquals(proveedorOfAlias("nvidia/nemotron-3.5-super-vl:free"), "openrouter");
  assertEquals(aliasOfStderr("[dsheco] respondio nvidia/x:free sk-o…abcd en 2.1 s"), "nvidia/x:free");
  assertEquals(aliasOfStderr("[dsh-modelo] respondio minimax-m3"), "minimax-m3");
  assertEquals(aliasOfStderr("ruido"), null);
});
