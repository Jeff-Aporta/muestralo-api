/**
 * public-controllers.test.ts — EL ENDPOINT ÚNICO DE LOS CONTROLLERS DE CLIENTE.
 *
 * Lo que se comprueba (lo mínimo que corresponde a este encargo):
 *
 * - `GET /api/public-controllers` responde el MANIFIESTO: el núcleo (`core.url`) y los módulos (`modulos[]`), y cada
 *   módulo con su URL a un `.js`;
 * - el núcleo y un módulo se sirven como MÓDULO ES (`text/javascript`), con su hash en el nombre;
 * - el módulo de las entidades propias de la app es el que se llama `app`.
 *
 * NOTA (por qué este test sí usa red): el núcleo de DER no está versionado en este repo (el API consume DER por CDN
 * con un SHA fijo): se baja del pin. El test usa exactamente el mismo camino que el API.
 *
 * IMPORTANTE (por qué hay un solo API en este archivo): el registro de seguridad de DER es GLOBAL por proceso.
 * Un proceso, una app (y un solo API por archivo de pruebas).
 */

import { assert, assertEquals } from "@std/assert";
import { defineEntity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import { defineSchema } from "@Jeff-Aporta/DER/src/01-objects/meta.ts";
import { autoincrement, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { construirApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
import { validarArchivoApp } from "../src/config.ts";
import type { ExtensionApp } from "../src/extension.ts";

/** La entidad de la app de prueba (la aporta la app, no la base). */
const CosaSchema = defineSchema({
  columns: {
    id: { type: "int", pk, autoincrement },
    nombre: { type: "string", length: 80, nullable: false },
  },
});
const Cosa = defineEntity({ schema: CosaSchema, singular: "cosa", plural: "cosas" });

/** La extensión de la app de prueba: una entidad propia (sale en el módulo `app`). */
const extension: ExtensionApp = { entidades: [Cosa] };

/** La base de datos de la prueba (en memoria). */
const db = sqliteDatabase(":memory:");

/** El API de prueba: en memoria, con su `root/` en una carpeta temporal. */
const base = await Deno.makeTempDir({ prefix: "muestralo-api-public-controllers-" });
const api: Api = await construirApi({
  config: validarArchivoApp({ nombre: "App de prueba", prefijo: "prueba", root: "./root" }),
  extension,
  base,
  db,
  env: {
    JWT_SECRET: "secreto-de-prueba-que-no-sirve-para-nada-1234567890",
    ADMIN_PASSWORD: "clave-de-prueba-123",
  },
});

/** Pide una ruta al API. */
function pedir(ruta: string): Promise<Response> {
  return api.router.fetch(new Request(`http://127.0.0.1${ruta}`));
}

Deno.test("el manifiesto dice que hay nucleo y modulos (y el de las entidades de la app)", async () => {
  const respuesta = await pedir("/api/public-controllers");
  assertEquals(respuesta.status, 200);
  assertEquals(respuesta.headers.get("content-type")?.split(";")[0], "application/json");

  const manifiesto = await respuesta.json() as {
    version: string;
    basePath: string;
    core: { url: string; etag: string; bytes: number; der: string; zod: string };
    modulos: { nombre: string; url: string; entidades: string[] }[];
  };

  assertEquals(manifiesto.basePath, "/api");
  assert(manifiesto.version.length > 0, "el manifiesto trae su version");
  assert(
    /^public-controllers\/core\.[0-9a-f]{16}\.js$/.test(manifiesto.core.url),
    `la URL del nucleo lleva su hash: ${manifiesto.core.url}`,
  );
  assert(manifiesto.core.bytes > 0, "el nucleo tiene bytes");
  assert(manifiesto.modulos.length > 0, "el manifiesto trae modulos");

  for (const modulo of manifiesto.modulos) {
    assert(
      new RegExp(`^public-controllers/${modulo.nombre.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.[0-9a-f]{16}\\.js$`)
        .test(modulo.url),
      `el modulo "${modulo.nombre}" lleva su hash en la URL: ${modulo.url}`,
    );
  }

  const app = manifiesto.modulos.find((m) => m.nombre === "app");
  assert(app, "el manifiesto trae el modulo de las entidades de la app");
  assert(app.entidades.includes("cosa"), "el modulo de la app publica la entidad de la app");
});

Deno.test("el nucleo y un modulo se sirven como modulo ES", async () => {
  const manifiesto = await (await pedir("/api/public-controllers")).json() as {
    core: { url: string };
    modulos: { nombre: string; url: string }[];
  };

  const nucleo = await pedir(`/api/${manifiesto.core.url}`);
  assertEquals(nucleo.status, 200);
  assertEquals(nucleo.headers.get("content-type")?.split(";")[0], "text/javascript");
  const textoNucleo = await nucleo.text();
  assert(textoNucleo.startsWith("/* der="), "el nucleo declara de que DER salio");

  const modulo = manifiesto.modulos.find((m) => m.nombre === "app");
  assert(modulo, "el manifiesto trae el modulo de la app");
  const archivo = await pedir(`/api/${modulo.url}`);
  assertEquals(archivo.status, 200);
  assertEquals(archivo.headers.get("content-type")?.split(";")[0], "text/javascript");
  const textoModulo = await archivo.text();
  assert(textoModulo.includes("export function crear"), "el modulo exporta `crear`");
  assert(textoModulo.includes("./core."), "el modulo importa el nucleo por su URL con hash");
});
