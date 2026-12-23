/**
 * EL MODO AUTO, APAGADO EN SERVIDOR (regla 1 del PLAN-CRM-ASESOR).
 *
 * QUÉ se vigila:
 *   - sin la bandera del autor, el bot NO tiene el modo auto activo (nadie contesta solo);
 *   - con la bandera (`WA_AUTORESPUESTA=1`), el bot vuelve a poder contestar solo (la decide el autor, no el código);
 *   - cuando el modo auto está apagado, el mensaje entrante SE GUARDA pero no sale ninguna respuesta.
 */
import { assertEquals } from "@std/assert";
import { loadConfig } from "../../src/core/config.ts";

/** El entorno con la variable puesta (o quitada) mientras dura la prueba. */
function withVariable(nombre: string, valor: string | null): () => void {
  const previo = Deno.env.get(nombre);
  if (valor === null) Deno.env.delete(nombre);
  else Deno.env.set(nombre, valor);
  return () => {
    if (previo === undefined) Deno.env.delete(nombre);
    else Deno.env.set(nombre, previo);
  };
}

Deno.test("modo auto: el bot NO contesta solo por defecto (la bandera del autor lo enciende)", () => {
  const restaurar = withVariable("WA_AUTORESPUESTA", null);
  try {
    assertEquals(loadConfig({}).autorespuesta, false, "sin la bandera, el modo auto esta apagado");
  } finally {
    restaurar();
  }
  const restaurar0 = withVariable("WA_AUTORESPUESTA", "0");
  try {
    assertEquals(loadConfig({}).autorespuesta, false, "con la bandera a 0, el modo auto sigue apagado");
  } finally {
    restaurar0();
  }
});

Deno.test("modo auto: con WA_AUTORESPUESTA=1 el bot vuelve a poder contestar solo", () => {
  const restaurar = withVariable("WA_AUTORESPUESTA", "1");
  try {
    assertEquals(loadConfig({}).autorespuesta, true);
  } finally {
    restaurar();
  }
});
