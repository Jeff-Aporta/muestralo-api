/**
 * root.test.ts — LA CONVENCIÓN `root/`.
 *
 * Pruebas sin red y sin base de datos: solo las rutas de `root/` y su preparación.
 */

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { prepareRoot, secretsPath, sqlitePath, rootPaths, ROOT_SUBFOLDERS } from "../src/config.ts";

Deno.test("root/ tiene las seis subcarpetas de la convención", () => {
  assertEquals([...ROOT_SUBFOLDERS], ["db", "md", "rag", "scripts", "runbooks", "agentes"]);
});

Deno.test("las rutas de root/ se calculan sobre la base indicada", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const routes = rootPaths("./root", dir);
    const n = (x: string) => x.replaceAll("\\", "/");
    assertEquals(n(routes.root), `${n(dir)}/root`);
    assertEquals(n(routes.db), `${n(dir)}/root/db`);
    assertEquals(n(routes.md), `${n(dir)}/root/md`);
    assertEquals(n(routes.rag), `${n(dir)}/root/rag`);
    assertEquals(n(routes.scripts), `${n(dir)}/root/scripts`);
    assertEquals(n(routes.runbooks), `${n(dir)}/root/runbooks`);
    assertEquals(n(routes.agentes), `${n(dir)}/root/agentes`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("preparar root/ crea las carpetas y no borra lo que ya está", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const routes = rootPaths("./root", dir);
    prepareRoot(routes);
    for (const sub of ROOT_SUBFOLDERS) {
      const info = await Deno.stat(routes[sub]);
      assert(info.isDirectory, `${sub} no es una carpeta`);
    }
    // lo que ya está dentro no se toca
    const brand = `${routes.md}/nota.md`;
    await Deno.writeTextFile(brand, "hola");
    prepareRoot(routes);
    assertEquals(await Deno.readTextFile(brand), "hola");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("la base de datos de la app vive en root/db", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-root-" });
  try {
    const routes = rootPaths("./root", dir);
    assertStringIncludes(sqlitePath(routes, "app").replaceAll("\\", "/"), "/root/db/app.sqlite");
    assertStringIncludes(sqlitePath(routes, "otro.sqlite").replaceAll("\\", "/"), "/root/db/otro.sqlite");
    assertStringIncludes(secretsPath(routes).replaceAll("\\", "/"), "/root/secrets.json");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
