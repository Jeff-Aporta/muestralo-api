/**
 * pepper.test.ts — LA TRAMPA DEL PEPPER: si la app siembra usuarios con contraseña (ADMIN_PASSWORD / ROOT_PASSWORD) y
 * no hay JWT_SECRET ni PEPPER, el API NO arranca (error claro antes de sembrar). Sin usuarios que sembrar, arranca.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { construirApi } from "../src/api.ts";
import { ErrorConfigApp, validarArchivoApp } from "../src/config.ts";
import { exigirSecretoDeHash } from "../src/plugins.ts";

Deno.test("exigirSecretoDeHash: casos", () => {
  assertThrows(
    () => exigirSecretoDeHash({ secretoJwt: undefined, pepper: undefined, siembraUsuarios: true }),
    ErrorConfigApp,
    "JWT_SECRET",
  );
  assertThrows(
    () => exigirSecretoDeHash({ secretoJwt: "x", pepper: "corto", siembraUsuarios: false }),
    ErrorConfigApp,
    "32",
  );
  exigirSecretoDeHash({ secretoJwt: "s", pepper: undefined, siembraUsuarios: true });
  exigirSecretoDeHash({ secretoJwt: undefined, pepper: "p".repeat(32), siembraUsuarios: true });
  exigirSecretoDeHash({ secretoJwt: undefined, pepper: undefined, siembraUsuarios: false });
});

Deno.test("construirApi: con ROOT_PASSWORD y sin JWT_SECRET falla al arrancar", async () => {
  const base = await Deno.makeTempDir({ prefix: "muestralo-pepper-" });
  const e = await assertRejects(
    () =>
      construirApi({
        config: validarArchivoApp({ nombre: "P", prefijo: "pepper", root: "./root" }),
        base,
        db: sqliteDatabase(":memory:"),
        env: { ROOT_INICIAL: "r", ROOT_PASSWORD: "clave-de-prueba-123" },
      }),
    ErrorConfigApp,
  );
  assertEquals(e.message.includes("ANTES del primer arranque"), true);
});
