/**
 * LA PERSONALIDAD DEL ASISTENTE (canal de Telegram): sale de `agents/assistant-cli/` (NO del código).
 *
 * Lo que se comprueba aquí (el QUÉ, no el CÓMO):
 *   - los ficheros de personalidad existen y se leen;
 *   - el prompt que se le pasa al agente lleva lo común y lo del canal;
 *   - el código NO lleva la personalidad escrita.
 */
import { assert } from "@std/assert";
import { assertStringIncludes } from "@std/assert";
import { loadPersonalidad } from "../../src/agent/personality.ts";

const P = loadPersonalidad();

Deno.test("personalidad: los ficheros de `agents/assistant-cli/` se leen", () => {
  assertStringIncludes(P.comun, "asistente");
  assertStringIncludes(P.canal, "Telegram");
  assert(P.seccionesComun.size >= 5, "el fichero común tiene sus secciones");
  assert(P.seccionesCanal.size >= 3, "el fichero del canal tiene sus secciones");
});

Deno.test("personalidad: el tono y el trato salen del `.md`", () => {
  const tono = P.seccion("Tono", "");
  assert(tono.length > 0, "el tono está en el fichero común");
  const treatment = P.seccion("Trato", "", true);
  assert(/usted|tú/i.test(treatment), "el trato del canal está en su fichero");
});

Deno.test("personalidad: las reglas del canal están en el fichero del canal", () => {
  const rules = P.seccion("Reglas del canal", "", true);
  assertStringIncludes(rules, "hilo");
});

Deno.test("personalidad: el código NO lleva la personalidad escrita", async () => {
  const code = await Deno.readTextFile(new URL("../../scripts/start.ts", import.meta.url));
  assert(!/Responde al autor en español neutral/.test(code), "el prompt no está escrito en el código");
});
