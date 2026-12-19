/**
 * PRUEBAS DE LA CONFIGURACIÓN (lo que garantiza: el flag apagado y ningún secreto en el resumen).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { loadConfig, listNumbers, nodoCurrent, summaryConfig } from "../../src/core/config.ts";

Deno.test("el flag del registro general NACE APAGADO", () => {
  const cfg = loadConfig("/opt/muestralo-tg", {});
  assertFalse(cfg.registroActivo, "el flag del registro general no puede nacer encendido");
  assertEquals(cfg.registroDb, "");
});

Deno.test("sin token, el bot lo dice (no se queda mudo en silencio)", () => {
  const cfg = loadConfig("/opt/muestralo-tg", {});
  assertEquals(cfg.token, "");
  const summary = summaryConfig(cfg);
  assertEquals(summary.token, "PENDIENTE");
});

Deno.test("el resumen NUNCA enseña el token: solo su longitud", () => {
  const cfg = loadConfig("/opt/muestralo-tg", { TELEGRAM_TOKEN: "1234567890:abcdefghijklmnop" });
  const summary = JSON.stringify(summaryConfig(cfg));
  assert(!summary.includes("1234567890"), `el resumen enseña el token: ${summary}`);
  assert(summary.includes("configurado"));
});

Deno.test("el nodo sale del entorno", () => {
  assertEquals(nodoCurrent({ TELEGRAM_NODO: "pc" }), "pc");
  assertEquals(nodoCurrent({ TELEGRAM_NODO: "vps" }), "vps");
  assertEquals(nodoCurrent({ TELEGRAM_MAQUINA: "VPS" }), "vps");
});

Deno.test("la lista de canales son números, sin basura", () => {
  assertEquals(listNumbers(""), []);
  assertEquals(listNumbers("-100123, -100456 , ,abc"), [-100123, -100456]);
});

Deno.test("el modo privado se respeta (el bot local solo habla con el autor)", () => {
  assertEquals(loadConfig("/x", { TELEGRAM_MODO: "privado" }).modo, "privado");
  assertEquals(loadConfig("/x", { TELEGRAM_MODO: "completo" }).modo, "completo");
  // Un modo raro no rompe nada: se queda en completo (el modo de siempre).
  assertEquals(loadConfig("/x", { TELEGRAM_MODO: "raro" }).modo, "completo");
});
