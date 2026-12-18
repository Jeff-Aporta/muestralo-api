/**
 * LA PERSONALIDAD DEL ASISTENTE: sale de `agents/assistant-cli/` (NO del código).
 *
 * Lo que se comprueba aquí (el QUÉ, no el CÓMO):
 *   - los ficheros de personalidad existen y se leen;
 *   - el prompt de cada turno lleva el tono, las reglas del canal, la seguridad, la calma y el idioma del `.md`;
 *   - el código NO lleva la personalidad escrita (si la escribiera, cambiarla exigiría desplegar);
 *   - cada rama del registro tiene su lineamiento en el `.md` del canal.
 *
 * Lo que NO se comprueba aquí (vive en el repo de cada app): que el `app.yml` y el `contrato.md` de la app digan
 * lo mismo que el tono. Aquí no hay apps: cada app tiene las suyas en su repo.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { assertStringIncludes } from "@std/assert";
import { armarPrompt } from "../../src/agent/dsh-bot.ts";
import { ESTILO_RESPUESTA } from "../../src/agent/dsh-bot.ts";
import { REGLA_CALMA } from "../../src/agent/dsh-bot.ts";
import { REGLA_IDIOMA } from "../../src/agent/dsh-bot.ts";
import { REGLA_SEGURIDAD } from "../../src/agent/dsh-bot.ts";
import { REGLAS_CANAL } from "../../src/agent/dsh-bot.ts";
import { TONO } from "../../src/agent/dsh-bot.ts";
import { POLITICA_CANAL } from "../../src/agent/policy.ts";
import { RESPUESTA_DE_DERIVACION } from "../../src/agent/policy.ts";
import { cargarPersonalidad } from "../../src/agent/personality.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";
import { fromFileUrl } from "@std/path";

const P = cargarPersonalidad();
const TURNOS = [{ role: "user" as const, content: "hola" }];

Deno.test("personalidad: los ficheros de `agents/assistant-cli/` se leen", () => {
  assertStringIncludes(P.comun, "asistente");
  assertStringIncludes(P.canal, "WhatsApp");
  assert(P.seccionesComun.size >= 5, "el fichero común tiene sus secciones");
  assert(P.seccionesCanal.size >= 5, "el fichero del canal tiene sus secciones");
});

Deno.test("personalidad: el prompt de cada turno lleva el tono, las reglas, la seguridad, la calma y el idioma", () => {
  const p = armarPrompt("# Contrato", TURNOS);
  assertStringIncludes(p, TONO);
  assertStringIncludes(p, REGLAS_CANAL);
  assertStringIncludes(p, REGLA_SEGURIDAD);
  assertStringIncludes(p, REGLA_CALMA);
  assertStringIncludes(p, REGLA_IDIOMA);
  assertStringIncludes(p, POLITICA_CANAL);
  assertStringIncludes(p, ESTILO_RESPUESTA);
});

Deno.test("personalidad: el estilo va antes que las reglas del canal (el prefijo que se cachea)", () => {
  const p = armarPrompt("# Contrato", TURNOS);
  assert(p.indexOf(ESTILO_RESPUESTA) < p.indexOf("## Canal: WhatsApp"));
});

Deno.test("personalidad: la política del canal y la derivación salen del `.md` del canal", () => {
  assert(/asistencia a clientes/i.test(POLITICA_CANAL), "la política dice que es asistencia a clientes");
  assertStringIncludes(RESPUESTA_DE_DERIVACION, "Telegram");
});

Deno.test("personalidad: el código NO lleva la personalidad escrita", async () => {
  const codigo = await Deno.readTextFile(new URL("../../src/agent/dsh-bot.ts", import.meta.url));
  assert(!/Español neutro y natural/.test(codigo), "el tono no está escrito en el código");
  const politica = await Deno.readTextFile(new URL("../../src/agent/policy.ts", import.meta.url));
  assert(!/ASISTENCIA A CLIENTES/.test(politica), "la política no está escrita en el código");
});

Deno.test("personalidad: cada rama del registro tiene su lineamiento en el `.md` del canal", () => {
  const registro = leerRegistro(
    [
      "charla:",
      "  modelo: minimax-m3",
      "ramas:",
      "  - id: codigo",
      "    titulo: Cambio de codigo",
      "    canales: [whatsapp]",
      "    accion: rechazar_codigo",
      "  - id: pago",
      "    titulo: Pago",
      "    canales: [whatsapp]",
      "    accion: crear_pago",
    ].join("\n"),
    P.ramas,
  );
  assertEquals(registro.ramas.length, 2);
  for (const rama of registro.ramas) {
    assert(rama.lineamiento.length > 0, `la rama ${rama.id} tiene lineamiento`);
    assertEquals(rama.lineamiento, P.lineamientoRama(rama.id, ""));
  }
});
