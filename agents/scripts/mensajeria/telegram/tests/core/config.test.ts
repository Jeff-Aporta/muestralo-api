/**
 * PRUEBAS DE LA CONFIGURACIÓN (lo que garantiza: el flag apagado y ningún secreto en el resumen).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { cargarConfig, listaNumeros, nodoActual, resumenConfig } from "../../src/core/config.ts";

Deno.test("el flag del registro general NACE APAGADO", () => {
  const cfg = cargarConfig("/opt/muestralo-tg", {});
  assertFalse(cfg.registroActivo, "el flag del registro general no puede nacer encendido");
  assertEquals(cfg.registroDb, "");
});

Deno.test("sin token, el bot lo dice (no se queda mudo en silencio)", () => {
  const cfg = cargarConfig("/opt/muestralo-tg", {});
  assertEquals(cfg.token, "");
  const resumen = resumenConfig(cfg);
  assertEquals(resumen.token, "PENDIENTE");
});

Deno.test("el resumen NUNCA enseña el token: solo su longitud", () => {
  const cfg = cargarConfig("/opt/muestralo-tg", { TELEGRAM_TOKEN: "1234567890:abcdefghijklmnop" });
  const resumen = JSON.stringify(resumenConfig(cfg));
  assert(!resumen.includes("1234567890"), `el resumen enseña el token: ${resumen}`);
  assert(resumen.includes("configurado"));
});

Deno.test("el nodo sale del entorno", () => {
  assertEquals(nodoActual({ TELEGRAM_NODO: "pc" }), "pc");
  assertEquals(nodoActual({ TELEGRAM_NODO: "vps" }), "vps");
  assertEquals(nodoActual({ TELEGRAM_MAQUINA: "VPS" }), "vps");
});

Deno.test("la lista de canales son números, sin basura", () => {
  assertEquals(listaNumeros(""), []);
  assertEquals(listaNumeros("-100123, -100456 , ,abc"), [-100123, -100456]);
});

Deno.test("el modo privado se respeta (el bot local solo habla con el autor)", () => {
  assertEquals(cargarConfig("/x", { TELEGRAM_MODO: "privado" }).modo, "privado");
  assertEquals(cargarConfig("/x", { TELEGRAM_MODO: "completo" }).modo, "completo");
  // Un modo raro no rompe nada: se queda en completo (el modo de siempre).
  assertEquals(cargarConfig("/x", { TELEGRAM_MODO: "raro" }).modo, "completo");
});
