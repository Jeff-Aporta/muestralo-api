/**
 * api.test.ts — HUMO DEL API (sin red, con SQLite en memoria).
 *
 * Lo que se comprueba (lo mínimo que corresponde a este encargo):
 *
 * - el API se arma con los plugins genéricos y responde `info` y `salud`;
 * - `salud/listo` dice 503 antes de sembrar y 200 después;
 * - el punto de extensión funciona: la app registra una entidad, una regla, una ruta y una tarea, y todo aparece;
 * - el init instala TODOS los plugins: los transversales (los de `muestralo-api-utils`) y el de la propia app;
 * - el index expone las definiciones (tipos, esquemas y controllers) de una vez, y las acciones van por los
 *   controllers de DER (nunca por la base de datos);
 * - la puerta de las reglas pide sesión;
 * - una tarea de la app que falla no tumba el worker.
 *
 * IMPORTANTE (por qué hay un solo API en este archivo): el registro de seguridad de DER es GLOBAL por proceso.
 * El `extract` que se registra es el del PRIMER API armado en el proceso, así que un segundo API con otra base
 * no reconocería las sesiones del primero. Por eso: un proceso, una app (y un solo API por archivo de pruebas).
 */

import { assert, assertEquals } from "@std/assert";
import { defineEntity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import { defineSchema } from "@Jeff-Aporta/DER/src/01-objects/meta.ts";
import { autoincrement, listar, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { fila } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { construirApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
import { validarArchivoApp } from "../src/config.ts";
import type { ExtensionApp } from "../src/extension.ts";
import { definiciones } from "../src/index.ts";
import { ZCatalogo, ZInfo, ZLogin, ZReglas, ZSalud } from "./schemas.ts";

/** La entidad de la app de prueba (la aporta la app, no la base). */
const CosaSchema = defineSchema({
  columns: {
    icosa: { type: "int", pk, autoincrement },
    nombre: { type: "string", length: 80, nullable: false },
  },
});
const Cosa = defineEntity({ schema: CosaSchema, singular: "cosa", plural: "cosas" });

/** La base de datos de la prueba (en memoria): la usan el API y el plugin de la app. */
const db = sqliteDatabase(":memory:");

/** El plugin de la PROPIA APP: lo crea la app y lo registra en su extensión. */
const pluginTienda = createServer({
  name: "tienda",
  entities: {
    producto: {
      name: "tienda.producto",
      singular: "producto",
      plural: "productos",
      table: "tienda_productos",
      exposed: true,
      administrable: true,
      schema: {
        columns: {
          id: { type: "int", pk, autoincrement },
          nombre: { type: "string", length: 80, nullable: false, listar },
        },
      },
    },
  },
}, { db, env: {} });

/** La extensión de la app de prueba: entidades, reglas, rutas, tareas, transversales y su plugin. */
const extension: ExtensionApp = {
  entidades: [Cosa],
  reglas: [{ nombre: "cosas.todas", descripcion: "La app de prueba lista sus cosas." }],
  rutas: [{
    method: "GET",
    path: "cosas/hola",
    security: "public",
    handler: () => ({ hola: "mundo" }),
  }],
  tareas: [{
    nombre: "app:rota",
    cron: "*/5 * * * *",
    handler: () => {
      throw new Error("la tarea de la app está rota");
    },
  }],
  transversales: ["whatsapp", "clientes"],
  plugins: [pluginTienda],
};

/** El API de prueba: en memoria, sin red, con su `root/` en una carpeta temporal. */
const base = await Deno.makeTempDir({ prefix: "muestralo-api-humo-" });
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
function pedir(ruta: string, token?: string): Promise<Response> {
  const cabeceras: Record<string, string> = {};
  if (token) cabeceras["authorization"] = `Bearer ${token}`;
  return api.router.fetch(new Request(`http://127.0.0.1${ruta}`, { headers: cabeceras }));
}

Deno.test("el API se arma, siembra y responde", async () => {
  // antes de sembrar, el servicio todavía no está listo
  const antesDeSembrar = await pedir("/api/salud/listo");
  assertEquals(antesDeSembrar.status, 503);

  await api.seed();

  const info = await pedir("/api/info");
  assertEquals(info.status, 200);
  const cuerpo = ZInfo.parse(await info.json());
  assertEquals(cuerpo.app.nombre, "App de prueba");
  assertEquals(cuerpo.app.prefijo, "prueba");
  for (const plugin of ["auth", "permisos", "tiquetes", "mensajes", "archivos", "notificaciones", "urls", "errores"]) {
    assert(cuerpo.plugins.includes(plugin), `falta el plugin ${plugin}`);
  }

  const salud = await pedir("/api/salud");
  assertEquals(salud.status, 200);
  const estado = ZSalud.parse(await salud.json());
  assertEquals(estado.ok, true);
  assertEquals(estado.listo, true);
  assert(estado.uptimeSeg >= 0);

  const listo = await pedir("/api/salud/listo");
  assertEquals(listo.status, 200);
});

Deno.test("la siembra deja el catalogo de acciones y los roles base (y no los duplica)", async () => {
  const permisos = api.plugins.permisos;
  const cAcc = permisos.controllers?.["acciones"];
  const cRoles = permisos.controllers?.["roles"];
  assert(cAcc, "el plugin de permisos tiene el controller de acciones");
  assert(cRoles, "el plugin de permisos tiene el controller de roles");
  const acciones = await cAcc.query({ pageSize: 1000 });
  const claves = acciones.map((a) => String(fila(a)["clave"]));
  assert(claves.includes("permisos.ver"), "el catalogo trae las acciones de permisos");
  assert(claves.includes("tiquetes.cerrar"), "el catalogo trae las acciones de tiquetes");
  const roles = await cRoles.query({ pageSize: 100 });
  const clavesRol = roles.map((r) => String(fila(r)["clave"]));
  for (const esperada of ["root", "gerente", "admin", "auditor", "agente", "wrkr", "lector", "cliente"]) {
    assert(clavesRol.includes(esperada), "falta el rol " + esperada);
  }
  // el administrador de la base lleva el rol de administrador (global)
  const cAsig = api.plugins.permisos.controllers?.["usuariosRoles"];
  assert(cAsig, "el plugin de permisos tiene el controller de asignaciones");
  const asignaciones = await cAsig.query({ pageSize: 100 });
  const delAdmin = asignaciones.map((a) => fila(a)).filter((a) => String(a["iusuario"]) === "root");
  assertEquals(delAdmin.length, 1, "el administrador tiene una asignacion de rol");
  assertEquals(String(delAdmin[0]?.["irol"]), "admin", "el administrador lleva el rol admin");
  // la semilla es idempotente: sembrar otra vez no duplica nada
  await api.seed();
  const despues = await cAcc.query({ pageSize: 1000 });
  assertEquals(despues.length, acciones.length, "sembrar dos veces no duplica el catalogo");
  const asignaciones2 = await cAsig.query({ pageSize: 100 });
  assertEquals(asignaciones2.length, asignaciones.length, "sembrar dos veces no duplica asignaciones");
});

Deno.test("la extensión de la app registra su ruta, su regla y su entidad", async () => {
  // la ruta de negocio de la app
  const ruta = await pedir("/api/cosas/hola");
  assertEquals(ruta.status, 200);
  assertEquals(await ruta.json(), { hola: "mundo" });

  // la entidad de la app (el CRUD de DER)
  const listado = await pedir("/api/cosas");
  assert(listado.status === 200 || listado.status === 401, `estado raro: ${listado.status}`);

  // las reglas: con sesión
  const login = await api.router.fetch(
    new Request("http://127.0.0.1/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario: "root", password: "clave-de-prueba-123" }),
    }),
  );
  assertEquals(login.status, 200, "el administrador no pudo entrar");
  const sesion = ZLogin.parse(await login.json());
  assert(sesion.token.length > 10);

  const reglas = await pedir("/api/reglas", sesion.token);
  assertEquals(reglas.status, 200);
  const cuerpo = ZReglas.parse(await reglas.json());
  assertEquals(cuerpo.reglas.length, 1);
  assertEquals(cuerpo.reglas[0]?.nombre, "cosas.todas");

  // las reglas: sin sesión, la puerta responde 401
  const sinSesion = await pedir("/api/reglas");
  assertEquals(sinSesion.status, 401);
});

Deno.test("el catálogo dice qué sistemas hay, qué tablas y qué acciones expone", async () => {
  // sin sesión, la puerta responde 401 (el catálogo describe la app: pide sesión)
  const sinSesion = await pedir("/api/catalogo");
  assertEquals(sinSesion.status, 401);

  const login = await api.router.fetch(
    new Request("http://127.0.0.1/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario: "root", password: "clave-de-prueba-123" }),
    }),
  );
  assertEquals(login.status, 200, "el administrador no pudo entrar");
  const sesion = ZLogin.parse(await login.json());

  const respuesta = await pedir("/api/catalogo", sesion.token);
  assertEquals(respuesta.status, 200);
  const catalogo = ZCatalogo.parse(await respuesta.json());

  // los sistemas de la base están
  for (const clave of ["auth", "permisos", "mensajes", "errores"]) {
    assert(catalogo.sistemas.some((s) => s.clave === clave), `falta el sistema ${clave}`);
  }

  // la entidad de la app está, con sus campos y sus acciones de CRUD
  const cosa = catalogo.tablas.find((t) => t.nombre === "cosa");
  assert(cosa, "la entidad de la app no está en el catálogo");
  assert(cosa.campos.some((c) => c.nombre === "nombre"), "el campo «nombre» no está en el catálogo");
  assert(cosa.acciones.some((a) => a.verbo === "listar"), "falta la acción «listar»");
  assert(cosa.acciones.some((a) => a.verbo === "consultar"), "falta la acción «consultar»");
  assert(cosa.acciones.some((a) => a.verbo === "crear"), "falta la acción «crear»");

  // las acciones del sistema están (con su ruta)
  assert(catalogo.acciones.length > 0, "el catálogo no trae acciones");
  assert(catalogo.acciones.every((a) => a.verbo.length > 0 && a.ruta.length > 0), "una acción sin verbo o sin ruta");
});

Deno.test("el init instala los transversales y el plugin de la app, y el index los expone", async () => {
  // el init montó el transversal (el de `muestralo-api-utils`) y el plugin de la propia app
  const info = await pedir("/api/info");
  const cuerpo = ZInfo.parse(await info.json());
  assert(cuerpo.plugins.includes("whatsapp"), "el plugin transversal whatsapp no está montado");
  assert(cuerpo.plugins.includes("clientes"), "el plugin transversal clientes no está montado");
  assert(cuerpo.plugins.includes("tienda"), "el plugin de la app no está montado");

  // el index da las definiciones DE UNA VEZ: tipos, esquemas y controllers
  const defs = definiciones({ plugins: api.plugins });
  assert(defs.defs["whatsapp"], "el transversal no trae su definición");
  assert(
    Object.keys(defs.defs["whatsapp"]?.entities ?? {}).includes("mensajes"),
    "la definición del transversal no trae sus entidades",
  );
  assert(defs.controllers["whatsapp"]?.["mensajes"], "el transversal no trae sus controllers");
  assert(defs.controllers["tienda"]?.["producto"], "el plugin de la app no trae sus controllers");
  assert(defs.catalogo.sistemas.some((s) => s.clave === "whatsapp"), "el catálogo no ve el transversal");
  assert(defs.catalogo.sistemas.some((s) => s.clave === "tienda"), "el catálogo no ve el plugin de la app");

  // la acción va por los controllers de DER: ni SQL, ni la base de datos
  const productos = defs.controllers["tienda"]?.["producto"];
  assert(productos, "el plugin de la app no trae su controller");
  await productos.post({ nombre: "Pan" });
  const listado = await productos.list();
  assertEquals(listado.length, 1);
  assertEquals(listado[0]?.toJSON()["nombre"], "Pan");
});

Deno.test("una tarea de la app que falla no tumba el worker", async () => {
  assert(api.supervisor.nombres.includes("app:rota"), "la tarea de la app no está registrada");
  await api.supervisor.ejecutar("app:rota");
  const estado = api.supervisor.estado().find((t) => t.nombre === "app:rota");
  assertEquals(estado?.fallos, 1);
  assertEquals(estado?.ultimoOk, false);
});

Deno.test("limpieza: la carpeta temporal de la prueba se borra", async () => {
  await Deno.remove(base, { recursive: true });
});
