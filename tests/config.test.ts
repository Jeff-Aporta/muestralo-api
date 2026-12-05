/**
 * config.test.ts — EL ARCHIVO DE APP.
 *
 * Pruebas sin red y sin base de datos: solo el archivo de app (validar, cargar y explicar los errores).
 */

import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { cargarArchivoApp, ErrorConfigApp, validarArchivoApp } from "../src/config.ts";

Deno.test("el archivo de app se valida y se completa con los valores por defecto", () => {
  const config = validarArchivoApp({ nombre: "App de prueba", prefijo: "prueba", root: "./root" });
  assertEquals(config.nombre, "App de prueba");
  assertEquals(config.prefijo, "prueba");
  assertEquals(config.root, "./root");
  assertEquals(config.puerto, 8431);
  assertEquals(config.adminUsuario, "root");
  assertEquals(config.basePublica, "http://127.0.0.1:8431/api");
  assertEquals(config.extension, undefined);
});

Deno.test("el prefijo tiene que ser válido", () => {
  assertThrows(() => validarArchivoApp({ nombre: "x", prefijo: "Con Mayúscula", root: "./root" }), ErrorConfigApp);
  assertThrows(() => validarArchivoApp({ nombre: "x", prefijo: "con espacio", root: "./root" }), ErrorConfigApp);
  assertThrows(() => validarArchivoApp({ nombre: "x", prefijo: "-guion", root: "./root" }), ErrorConfigApp);
  assert(validarArchivoApp({ nombre: "x", prefijo: "app-2", root: "./root" }).prefijo === "app-2");
});

Deno.test("el archivo de app dice QUÉ falta", () => {
  const sinNombre = assertThrows(() => validarArchivoApp({ prefijo: "x", root: "./root" }), ErrorConfigApp);
  assert(sinNombre.message.includes("nombre"));
  const sinPrefijo = assertThrows(() => validarArchivoApp({ nombre: "x", root: "./root" }), ErrorConfigApp);
  assert(sinPrefijo.message.includes("prefijo"));
  const sinRoot = assertThrows(() => validarArchivoApp({ nombre: "x", prefijo: "x" }), ErrorConfigApp);
  assert(sinRoot.message.includes("root"));
  const puertoMalo = assertThrows(
    () => validarArchivoApp({ nombre: "x", prefijo: "x", root: "./root", puerto: 0 }),
    ErrorConfigApp,
  );
  assert(puertoMalo.message.includes("puerto"));
});

Deno.test("el archivo de app se carga de la carpeta de la app", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-config-" });
  try {
    await Deno.writeTextFile(
      `${dir}/app.json`,
      JSON.stringify({ nombre: "App de prueba", prefijo: "prueba", root: "./root", puerto: 9001 }),
    );
    const config = await cargarArchivoApp(dir);
    assertEquals(config.nombre, "App de prueba");
    assertEquals(config.puerto, 9001);
    assertEquals(config.basePublica, "http://127.0.0.1:9001/api");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("si no hay archivo de app, el error dice dónde se buscó", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-config-" });
  try {
    const error = await assertRejects(() => cargarArchivoApp(dir), ErrorConfigApp);
    assert(error.message.includes("app.json"));
    assert(error.message.includes(dir));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("un archivo de app que no es JSON se explica", async () => {
  const dir = await Deno.makeTempDir({ prefix: "muestralo-api-config-" });
  try {
    await Deno.writeTextFile(`${dir}/app.json`, "{ esto no es json");
    const error = await assertRejects(() => cargarArchivoApp(dir), ErrorConfigApp);
    assert(error.message.includes("JSON"));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
