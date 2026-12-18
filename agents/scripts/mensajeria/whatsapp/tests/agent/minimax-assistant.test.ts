/**
 * EL ASISTENTE CON MINIMAX M3: el modelo (MiniMax primero, Qwen de respaldo), el prompt mínimo (estilo al
 * principio, historial corto) y lo que se registra (el proveedor que contestó y los tokens; nunca una llave).
 *
 * Son pruebas del QUÉ (qué modelo, qué pila, qué lleva el prompt y qué se registra), no del CÓMO.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { armarPrompt, ESTILO_RESPUESTA, VENTANA_HISTORIAL } from "../../src/agent/dsh-bot.ts";
import { parsearDsh } from "../../src/agent/dsh.ts";
import { aliasDeStderr, proveedorDeAlias } from "../../src/agent/launcher.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";

Deno.test("asistente: la pila es MiniMax M3 primero y Qwen de OpenRouter de respaldo", () => {
  const registro = leerRegistro("");
  assertEquals(registro.charla.modelo, "minimax-m3");
  assertEquals(registro.charla.pila, "minimax-m3,nemo,nemo2,qwen");
  assertEquals(registro.clasificacion.pila, "minimax-m3,nemo,nemo2,qwen");
  // Las ramas heredan la pila de la charla: también caen a Qwen si no hay cuota.
  const conRama = leerRegistro(
    "charla:\n  modelo: minimax-m3\n  pila: minimax-m3,qwen\nramas:\n  - id: pago\n    titulo: Pago\n    descripcion: x\n    accion: crear_pago\n",
  );
  assertEquals(conRama.ramas[0].pila, "minimax-m3,qwen");
  // Una rama con pila propia manda.
  const propia = leerRegistro(
    "charla:\n  modelo: minimax-m3\n  pila: minimax-m3,qwen\nramas:\n  - id: codigo\n    titulo: Codigo\n    descripcion: x\n    modelo: minimax\n    pila: minimax\n    accion: rechazar_codigo\n",
  );
  assertEquals(propia.ramas[0].pila, "minimax");
});

Deno.test("asistente: el prompt lleva el estilo al principio (prefijo estable) y el historial corto", () => {
  const turnos = [
    { role: "user" as const, content: "hola" },
    { role: "assistant" as const, content: "¿qué tal?" },
    { role: "user" as const, content: "¿precio?" },
  ];
  const p = armarPrompt("# Contrato X", turnos);
  // El estilo va en el prefijo estable (después del contrato), para que el proveedor lo cachee.
  assert(p.indexOf(ESTILO_RESPUESTA) < p.indexOf("## Canal: WhatsApp"));
  assert(p.includes("## Cómo respondes"));
  // El historial es una ventana: con más turnos de los que caben, se cortan los viejos.
  const largos = Array.from({ length: VENTANA_HISTORIAL + 3 }, (_, i) => ({
    role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `mensaje viejo ${i}`,
  }));
  const conVentana = armarPrompt("# Contrato X", [...largos, { role: "user", content: "el ultimo" }]);
  assert(conVentana.includes("el ultimo"));
  assert(!conVentana.includes("mensaje viejo 0"));
  assert(conVentana.includes(`los ultimos ${VENTANA_HISTORIAL} turnos`));
});

Deno.test("asistente: del turno se leen los tokens (entrada, salida y caché)", () => {
  const salida = [
    '{"type":"status","phase":"step_end","turn":1,"step":1,"usage":{"inputTokens":2624,"outputTokens":37,"totalTokens":2661,"cacheReadTokens":128}}',
    '{"type":"final","text":"Hola","reason":{"kind":"completed"}}',
  ].join("\n");
  const r = parsearDsh(salida);
  assertEquals(r.texto, "Hola");
  assertEquals(r.uso, { entrada: 2624, salida: 37, cache: 128 });
});

Deno.test("asistente: el proveedor que contestó se lee del lanzador (nunca una llave)", () => {
  assertEquals(proveedorDeAlias("minimax-m3"), "minimax");
  assertEquals(proveedorDeAlias("minimax"), "minimax");
  assertEquals(proveedorDeAlias("qwen"), "openrouter");
  assertEquals(aliasDeStderr("[dsh-modelo] respondio minimax-m3"), "minimax-m3");
  assertEquals(aliasDeStderr("ruido"), null);
});
