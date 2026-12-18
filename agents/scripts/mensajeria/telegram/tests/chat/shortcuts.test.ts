/**
 * PRUEBAS DEL CAMINO RAPIDO (los atajos).
 *
 * Lo que se comprueba aqui es el comportamiento que el autor usa todos los dias:
 *   · el atajo solo casa con el mensaje COMPLETO (una pregunta nunca casa);
 *   · se normalizan los espacios y las mayusculas;
 *   · el texto puede llegar con delante quien escribe;
 *   · `{rol}` se sustituye por el rol del bot;
 *   · la tabla se puede cambiar por entorno (sin tocar el codigo).
 */

import { assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { isAbsolute } from "node:path";
import { atajo, candidatosTabla, MAX_LONGITUD, normaliza, sinQuien, tablaAtajos } from "../../src/chat/shortcuts.ts";
import { VAR_TABLA } from "../../src/chat/shortcuts.ts";

/** Escribe una tabla de atajos en un fichero temporal y devuelve su ruta. */
async function tablaTemporal(nombre: string, patrones: unknown[]): Promise<string> {
  const carpeta = await Deno.makeTempDir({ prefix: "atajos-test-" });
  const fichero = `${carpeta}/${nombre}.json`;
  await Deno.writeTextFile(fichero, JSON.stringify({ patrones }));
  return fichero;
}

Deno.test("sinQuien quita quien escribe del delante", () => {
  assertEquals(sinQuien("[Jeff Aporta] hola"), "hola");
  assertEquals(sinQuien("  [Jeff]  hola  "), "hola");
  assertEquals(sinQuien("hola"), "hola");
  assertEquals(sinQuien(""), "");
  assertEquals(sinQuien(null), "");
});

Deno.test("normaliza espacios y mayusculas", () => {
  assertEquals(normaliza("  HOLA   mundo "), "hola mundo");
  assertEquals(normaliza("[Jeff] GRACIAS"), "gracias");
  assertEquals(normaliza(""), "");
});

Deno.test("la tabla por defecto trae los atajos de cortesia", () => {
  const tabla = tablaAtajos();
  assertEquals(tabla.length >= 5, true);
  const ids = tabla.map((p) => p.id);
  for (const id of ["saludo", "como_estas", "agradecimiento", "vale", "despedida"]) {
    assertEquals(ids.includes(id), true, `falta el atajo ${id}`);
  }
});

Deno.test("un saludo casa con el atajo de saludo", () => {
  const encontrado = atajo("hola");
  assertNotEquals(encontrado, null);
  assertEquals(encontrado?.id, "saludo");
});

Deno.test("las mayusculas y los signos no estorban", () => {
  assertEquals(atajo("HOLA!")?.id, "saludo");
  assertEquals(atajo("Hola.")?.id, "saludo");
  assertEquals(atajo("GRACIAS")?.id, "agradecimiento");
});

Deno.test("el texto puede llegar con delante quien escribe", () => {
  assertEquals(atajo("[Jeff Aporta] hola")?.id, "saludo");
  assertEquals(atajo("[Jeff Aporta] gracias")?.id, "agradecimiento");
});

Deno.test("el atajo SOLO casa con el mensaje completo", () => {
  // una pregunta no es una cortesia
  assertEquals(atajo("hola, ¿que tal?"), null);
  assertEquals(atajo("¿quien eres?"), null);
  assertEquals(atajo("gracias por el video"), null);
  // una frase con algo mas tampoco
  assertEquals(atajo("hola y ademas dime el estado"), null);
});

Deno.test("cada cortesia tiene su respuesta", () => {
  assertEquals(atajo("gracias")?.respuesta, "A la orden.");
  assertEquals(atajo("vale")?.respuesta, "Entendido.");
  assertEquals(atajo("adios")?.respuesta, "Hasta luego.");
  assertEquals(atajo("como estas")?.id, "como_estas");
});

Deno.test("{rol} se sustituye por el rol del bot", () => {
  const vps = atajo("hola", { rol: "vps" });
  assertStringIncludes(vps?.respuesta ?? "", "el bot del VPS");
  assertEquals(vps?.respuesta.includes("{rol}"), false);

  const pc = atajo("hola", { rol: "pc" });
  assertStringIncludes(pc?.respuesta ?? "", "el bot local de tu PC");
  assertEquals(pc?.respuesta.includes("{rol}"), false);
});

Deno.test("un mensaje largo no es un atajo", () => {
  const largo = "hola " + "a".repeat(MAX_LONGITUD);
  assertEquals(atajo(largo), null);
});

Deno.test("la tabla se puede cambiar por entorno", async () => {
  const fichero = await tablaTemporal("propia", [
    { id: "solo_este", regex: "^prueba$", respuesta: "Respuesta propia." },
  ]);
  const previo = Deno.env.get(VAR_TABLA);
  Deno.env.set(VAR_TABLA, fichero);
  try {
    assertEquals(atajo("prueba")?.id, "solo_este");
    assertEquals(atajo("hola"), null); // la tabla propia no trae el saludo
  } finally {
    if (previo === undefined) Deno.env.delete(VAR_TABLA);
    else Deno.env.set(VAR_TABLA, previo);
    await Deno.remove(fichero.substring(0, fichero.lastIndexOf("/")), { recursive: true });
  }
});

Deno.test("un patron roto no tumba el bot", async () => {
  const fichero = await tablaTemporal("roto", [
    { id: "roto", regex: "([no-cerrado", respuesta: "no deberia salir" },
    { id: "bueno", regex: "^sigue$", respuesta: "Sigue." },
  ]);
  const previo = Deno.env.get(VAR_TABLA);
  Deno.env.set(VAR_TABLA, fichero);
  try {
    assertEquals(atajo("sigue")?.id, "bueno");
    assertEquals(atajo("otro"), null);
  } finally {
    if (previo === undefined) Deno.env.delete(VAR_TABLA);
    else Deno.env.set(VAR_TABLA, previo);
    await Deno.remove(fichero.substring(0, fichero.lastIndexOf("/")), { recursive: true });
  }
});

Deno.test("los candidatos de la tabla son rutas absolutas y no se repiten", () => {
  const candidatos = candidatosTabla();
  assertEquals(candidatos.length > 0, true);
  assertEquals(new Set(candidatos).size, candidatos.length);
  for (const ruta of candidatos) {
    // `isAbsolute` y no `startsWith("/")`: en Windows la ruta absoluta es `D:\...` (en Linux, `/...`).
    assertEquals(isAbsolute(ruta), true, `la ruta ${ruta} deberia ser absoluta`);
  }
});
