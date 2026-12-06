/**
 * root.test.ts — LA CONVENCIÓN `root/`.
 *
 * Pruebas sin red y sin base de datos: solo las rutas de `root/` y su preparación.
 */

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { prepararRoot, rutaSecretos, rutaSqlite, rutasRoot, SUBCARPETAS_ROOT } from "../src/config.ts";

Deno.test("root/ tiene las seis subcarpetas de la convención", () => {
  assertEquals([...SUBCARPETAS_ROOT], ["db", "md", "rag", "scripts", "runbooks", "agentes"]);
});

Deno.test("las rutas de root/ se calculan sobre la base indicada", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const rutas = rutasRoot("./root", dir);
    const n = (x: string) => x.replaceAll("\\", "/");
    assertEquals(n(rutas.root), `${n(dir)}/root`);
    assertEquals(n(rutas.db), `${n(dir)}/root/db`);
    assertEquals(n(rutas.md), `${n(dir)}/root/md`);
    assertEquals(n(rutas.rag), `${n(dir)}/root/rag`);
    assertEquals(n(rutas.scripts), `${n(dir)}/root/scripts`);
    assertEquals(n(rutas.runbooks), `${n(dir)}/root/runbooks`);
    assertEquals(n(rutas.agentes), `${n(dir)}/root/agentes`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("preparar root/ crea las carpetas y no borra lo que ya está", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const rutas = rutasRoot("./root", dir);
    prepararRoot(rutas);
    for (const sub of SUBCARPETAS_ROOT) {
      const info = await Deno.stat(rutas[sub]);
      assert(info.isDirectory, `${sub} no es una carpeta`);
    }
    // lo que ya está dentro no se toca
    const marca = `${rutas.md}/nota.md`;
    await Deno.writeTextFile(marca, "hola");
    prepararRoot(rutas);
    assertEquals(await Deno.readTextFile(marca), "hola");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("la base de datos de la app vive en root/db", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const rutas = rutasRoot("./root", dir);
    assertStringIncludes(rutaSqlite(rutas, "app").replaceAll("\\", "/"), "/root/db/app.sqlite");
    assertStringIncludes(rutaSqlite(rutas, "otro.sqlite").replaceAll("\\", "/"), "/root/db/otro.sqlite");
    assertStringIncludes(rutaSecretos(rutas).replaceAll("\\", "/"), "/root/secrets.json");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
