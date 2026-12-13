/**
 * EL DETECTOR DE TIPADO: el repo está limpio y el detector ve lo que no debe pasar.
 *
 * Lo que se comprueba es el QUÉ: que `verificarTipado` no encuentra nada en el repo y que cada regla del estándar
 * salta cuando se le pone delante su caso. Las líneas sucias se arman por trozos: este fichero también lo mira el
 * detector y no puede contener, literal, lo que prohíbe.
 *
 *   deno task test
 */
import { assertEquals } from "@std/assert";
import { verificarTipado } from "../scripts/verificar-tipado.ts";

/** La raíz del repo como ruta del sistema (en Windows sin la barra delante de la unidad: `/D:/…` → `D:/…`). */
const RAIZ = decodeURIComponent(new URL("../", import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");

const ANY = "an" + "y";
const UNKNOWN = "un" + "known";
const IGNORE = "@ts-" + "ignore";
const AWAIT = "aw" + "ait";
const CONST = "con" + "st";
const TIPO = "Tip" + "o";

Deno.test("tipado: el repo no tiene ningún hallazgo del estándar", async () => {
  assertEquals(await verificarTipado(RAIZ), []);
});

Deno.test("tipado: el detector ve cada cosa que el estándar prohíbe", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${dir}/schemas.ts`,
      "export type X = string;\nexport const ZValor = { a: 1 };\n",
    );
    await Deno.writeTextFile(
      `${dir}/limpio.ts`,
      'import type { X } from "./schemas.ts";\nexport const doble = (x: X): string => `${x}${x}`;\n',
    );
    await Deno.writeTextFile(
      `${dir}/sucio.ts`,
      [
        `const a: ${ANY} = 1;`,
        `const b = valor as ${UNKNOWN};`,
        `// ${IGNORE}`,
        `async function f() { return ${AWAIT} promesa(); }`,
        "type Fuera = { a: string };",
        `const c = 1; ${CONST} d = 2;`,
        `const e = valor as ${TIPO};`,
        "// un comentario que habla de cualquier cosa no cuenta",
      ].join("\n"),
    );
    const reglas = (await verificarTipado(dir)).map((h) => h.regla).sort();
    assertEquals(reglas, [
      ANY,
      "as-prohibido",
      "cast",
      "directiva-ts",
      "return-await",
      "tipo-fuera-de-schemas",
      "varias-sentencias",
    ]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
