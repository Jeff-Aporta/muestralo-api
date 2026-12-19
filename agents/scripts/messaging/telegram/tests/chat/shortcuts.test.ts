/**
 * PRUEBAS DEL CAMINO RAPIDO (los atajos).
 *
 * Lo que se comprueba aqui es el comportamiento que el autor usa todos los dias:
 *   · el atajo solo casa con el mensaje COMPLETO (una pregunta nunca casa);
 *   · se normalizan los espacios y las mayusculas;
 *   · el texto puede llegar con delante quien escribe;
 *   · `{role}` se sustituye por el rol del bot;
 *   · la tabla se puede cambiar por entorno (sin tocar el codigo).
 */

import { assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { isAbsolute } from "node:path";
import { shortcut, candidatosTable, MAX_LONGITUD, normaliza, withoutWho, tableShortcuts } from "../../src/chat/shortcuts.ts";
import { VAR_TABLE } from "../../src/chat/shortcuts.ts";

/** Escribe una tabla de atajos en un fichero temporal y devuelve su ruta. */
async function tableTemporal(name: string, patterns: unknown[]): Promise<string> {
  const folder = await Deno.makeTempDir({ prefix: "atajos-test-" });
  const fichero = `${folder}/${name}.json`;
  await Deno.writeTextFile(fichero, JSON.stringify({ patterns }));
  return fichero;
}

Deno.test("sinQuien quita quien escribe del delante", () => {
  assertEquals(withoutWho("[Jeff Aporta] hola"), "hola");
  assertEquals(withoutWho("  [Jeff]  hola  "), "hola");
  assertEquals(withoutWho("hola"), "hola");
  assertEquals(withoutWho(""), "");
  assertEquals(withoutWho(null), "");
});

Deno.test("normaliza espacios y mayusculas", () => {
  assertEquals(normaliza("  HOLA   mundo "), "hola mundo");
  assertEquals(normaliza("[Jeff] GRACIAS"), "gracias");
  assertEquals(normaliza(""), "");
});

Deno.test("la tabla por defecto trae los atajos de cortesia", () => {
  const table = tableShortcuts();
  assertEquals(table.length >= 5, true);
  const ids = table.map((p) => p.id);
  for (const id of ["saludo", "como_estas", "agradecimiento", "vale", "despedida"]) {
    assertEquals(ids.includes(id), true, `falta el atajo ${id}`);
  }
});

Deno.test("un saludo casa con el atajo de saludo", () => {
  const encontrado = shortcut("hola");
  assertNotEquals(encontrado, null);
  assertEquals(encontrado?.id, "saludo");
});

Deno.test("las mayusculas y los signos no estorban", () => {
  assertEquals(shortcut("HOLA!")?.id, "saludo");
  assertEquals(shortcut("Hola.")?.id, "saludo");
  assertEquals(shortcut("GRACIAS")?.id, "agradecimiento");
});

Deno.test("el texto puede llegar con delante quien escribe", () => {
  assertEquals(shortcut("[Jeff Aporta] hola")?.id, "saludo");
  assertEquals(shortcut("[Jeff Aporta] gracias")?.id, "agradecimiento");
});

Deno.test("el atajo SOLO casa con el mensaje completo", () => {
  // una pregunta no es una cortesia
  assertEquals(shortcut("hola, ¿que tal?"), null);
  assertEquals(shortcut("¿quien eres?"), null);
  assertEquals(shortcut("gracias por el video"), null);
  // una frase con algo mas tampoco
  assertEquals(shortcut("hola y ademas dime el estado"), null);
});

Deno.test("cada cortesia tiene su respuesta", () => {
  assertEquals(shortcut("gracias")?.response, "A la orden.");
  assertEquals(shortcut("vale")?.response, "Entendido.");
  assertEquals(shortcut("adios")?.response, "Hasta luego.");
  assertEquals(shortcut("como estas")?.id, "como_estas");
});

Deno.test("{role} se sustituye por el rol del bot", () => {
  const vps = shortcut("hola", { rol: "vps" });
  assertStringIncludes(vps?.response ?? "", "el bot del VPS");
  assertEquals(vps?.response.includes("{role}"), false);

  const pc = shortcut("hola", { rol: "pc" });
  assertStringIncludes(pc?.response ?? "", "el bot local de tu PC");
  assertEquals(pc?.response.includes("{role}"), false);
});

Deno.test("un mensaje largo no es un atajo", () => {
  const long = "hola " + "a".repeat(MAX_LONGITUD);
  assertEquals(shortcut(long), null);
});

Deno.test("la tabla se puede cambiar por entorno", async () => {
  const fichero = await tableTemporal("propia", [
    { id: "solo_este", regex: "^prueba$", response: "Respuesta propia." },
  ]);
  const previo = Deno.env.get(VAR_TABLE);
  Deno.env.set(VAR_TABLE, fichero);
  try {
    assertEquals(shortcut("prueba")?.id, "solo_este");
    assertEquals(shortcut("hola"), null); // la tabla propia no trae el saludo
  } finally {
    if (previo === undefined) Deno.env.delete(VAR_TABLE);
    else Deno.env.set(VAR_TABLE, previo);
    await Deno.remove(fichero.substring(0, fichero.lastIndexOf("/")), { recursive: true });
  }
});

Deno.test("un patron roto no tumba el bot", async () => {
  const fichero = await tableTemporal("roto", [
    { id: "roto", regex: "([no-cerrado", response: "no deberia salir" },
    { id: "bueno", regex: "^sigue$", response: "Sigue." },
  ]);
  const previo = Deno.env.get(VAR_TABLE);
  Deno.env.set(VAR_TABLE, fichero);
  try {
    assertEquals(shortcut("sigue")?.id, "bueno");
    assertEquals(shortcut("otro"), null);
  } finally {
    if (previo === undefined) Deno.env.delete(VAR_TABLE);
    else Deno.env.set(VAR_TABLE, previo);
    await Deno.remove(fichero.substring(0, fichero.lastIndexOf("/")), { recursive: true });
  }
});

Deno.test("los candidatos de la tabla son rutas absolutas y no se repiten", () => {
  const candidatos = candidatosTable();
  assertEquals(candidatos.length > 0, true);
  assertEquals(new Set(candidatos).size, candidatos.length);
  for (const route of candidatos) {
    // `isAbsolute` y no `startsWith("/")`: en Windows la ruta absoluta es `D:\...` (en Linux, `/...`).
    assertEquals(isAbsolute(route), true, `la ruta ${route} deberia ser absoluta`);
  }
});
