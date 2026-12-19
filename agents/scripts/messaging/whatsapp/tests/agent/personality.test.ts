/**
 * LA PERSONALIDAD DEL ASISTENTE: sale de `agents/assistant-cli/` (NO del código).
 *
 * Lo que se comprueba aquí (el QUÉ, no el CÓMO):
 *   - los ficheros de personalidad existen y se leen;
 *   - el prompt de cada turno lleva el tono, las reglas del canal, la seguridad, la calma y el idioma del `.md`;
 *   - el código NO lleva la personalidad escrita (si la escribiera, cambiarla exigiría desplegar);
 *   - cada rama del registro tiene su lineamiento en el `.md` del canal.
 *
 * Lo que NO se comprueba aquí (vive en el repo de cada app): que el `app.yml` y el `contract.md` de la app digan
 * lo mismo que el tono. Aquí no hay apps: cada app tiene las suyas en su repo.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { assertStringIncludes } from "@std/assert";
import { assemblePrompt } from "../../src/agent/dsh-bot.ts";
import { ESTILO_RESPONSE } from "../../src/agent/dsh-bot.ts";
import { RULE_CALMA } from "../../src/agent/dsh-bot.ts";
import { RULE_LANGUAGE } from "../../src/agent/dsh-bot.ts";
import { RULE_SECURITY } from "../../src/agent/dsh-bot.ts";
import { RULES_CANAL } from "../../src/agent/dsh-bot.ts";
import { TONO } from "../../src/agent/dsh-bot.ts";
import { POLICY_CANAL } from "../../src/agent/policy.ts";
import { RESPONSE_OF_DERIVACION } from "../../src/agent/policy.ts";
import { loadPersonalidad } from "../../src/agent/personality.ts";
import { readRegistry } from "../../src/gateway/branches.ts";
import { fromFileUrl } from "@std/path";

const P = loadPersonalidad();
const TURNS = [{ role: "user" as const, content: "hola" }];

Deno.test("personalidad: los ficheros de `agents/assistant-cli/` se leen", () => {
  assertStringIncludes(P.comun, "asistente");
  assertStringIncludes(P.canal, "WhatsApp");
  assert(P.seccionesComun.size >= 5, "el fichero común tiene sus secciones");
  assert(P.seccionesCanal.size >= 5, "el fichero del canal tiene sus secciones");
});

Deno.test("personalidad: el prompt de cada turno lleva el tono, las reglas, la seguridad, la calma y el idioma", () => {
  const p = assemblePrompt("# Contrato", TURNS);
  assertStringIncludes(p, TONO);
  assertStringIncludes(p, RULES_CANAL);
  assertStringIncludes(p, RULE_SECURITY);
  assertStringIncludes(p, RULE_CALMA);
  assertStringIncludes(p, RULE_LANGUAGE);
  assertStringIncludes(p, POLICY_CANAL);
  assertStringIncludes(p, ESTILO_RESPONSE);
});

Deno.test("personalidad: el estilo va antes que las reglas del canal (el prefijo que se cachea)", () => {
  const p = assemblePrompt("# Contrato", TURNS);
  assert(p.indexOf(ESTILO_RESPONSE) < p.indexOf("## Canal: WhatsApp"));
});

Deno.test("personalidad: la política del canal y la derivación salen del `.md` del canal", () => {
  assert(/asistencia a clientes/i.test(POLICY_CANAL), "la política dice que es asistencia a clientes");
  assertStringIncludes(RESPONSE_OF_DERIVACION, "Telegram");
});

Deno.test("personalidad: el código NO lleva la personalidad escrita", async () => {
  const code = await Deno.readTextFile(new URL("../../src/agent/dsh-bot.ts", import.meta.url));
  assert(!/Español neutro y natural/.test(code), "el tono no está escrito en el código");
  const policy = await Deno.readTextFile(new URL("../../src/agent/policy.ts", import.meta.url));
  assert(!/ASISTENCIA A CLIENTES/.test(policy), "la política no está escrita en el código");
});

Deno.test("personalidad: cada rama del registro tiene su lineamiento en el `.md` del canal", () => {
  const registry = readRegistry(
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
  assertEquals(registry.ramas.length, 2);
  for (const rama of registry.ramas) {
    assert(rama.lineamiento.length > 0, `la rama ${rama.id} tiene lineamiento`);
    assertEquals(rama.lineamiento, P.lineamientoRama(rama.id, ""));
  }
});
