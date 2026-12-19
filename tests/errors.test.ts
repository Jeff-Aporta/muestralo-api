/**
 * errors.test.ts — LA BANDEJA: la tabla de errores se llena sola (y no invoca a nadie).
 *
 * Lo que se comprueba (lo mínimo que corresponde a este encargo):
 *
 * - un fallo ≥ 500 de un controller aparece en la tabla `ops_errores` con `tipo: "sistema"`, su `huella` y su
 *   contador de `repeticiones`;
 * - un 4xx NO aparece (es del que llama, no del servidor);
 * - una tarea programada que falla también deja su fila (el supervisor aísla el error, pero no lo esconde);
 * - la tabla NO invoca a nadie: en esta app no hay ningún trigger ni lanzador de admins.
 *
 * IMPORTANTE (por qué hay un solo API en este archivo): el registro de seguridad de DER es GLOBAL por proceso.
 * Por eso: un proceso, una app (y un solo API por archivo de pruebas).
 */

import { assert, assertEquals } from "@std/assert";
import { defineEntity } from "@Jeff-Aporta/DER/src/01-objects/entity.ts";
import { defineSchema } from "@Jeff-Aporta/DER/src/01-objects/meta.ts";
import { autoincrement, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import { HttpError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { buildApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
import { validateAppFile } from "../src/config.ts";
import type { ExtensionApp } from "../src/extension.ts";
import { definitions } from "../src/index.ts";
import type { RowInbox } from "./schemas.ts";
import { ZCfgErrors, ZRowsInbox, ZLogin } from "./schemas.ts";

/** La entidad de la app de prueba: su controller falla al listar (un 500 de verdad). */
const CosaSchema = defineSchema({
  columns: {
    icosa: { type: "int", pk, autoincrement },
    nombre: { type: "string", length: 80, nullable: false },
  },
});
const Cosa = defineEntity({
  schema: CosaSchema,
  singular: "cosa",
  plural: "cosas",
  hooks: {
    preList() {
      throw new Error("el controller de las cosas revienta");
    },
  },
});

/** La extensión de la app de prueba: un controller que falla, un 404 y una tarea rota. */
const extension: ExtensionApp = {
  entidades: [Cosa],
  rutas: [{
    method: "GET",
    path: "cosas/negativo",
    security: "public",
    handler: () => {
      throw new HttpError(404, "aquí no hay nada");
    },
  }],
  tareas: [{
    nombre: "app:rota",
    cron: "*/5 * * * *",
    handler: () => {
      throw new Error("la tarea de la app está rota");
    },
  }],
};

/** El API de prueba: en memoria, sin red, con su `root/` en una carpeta temporal. */
const base = await Deno.makeTempDir({ prefix: "muestralo-api-errores-" });
const db = sqliteDatabase(":memory:");
const api: Api = await buildApi({
  config: validateAppFile({ nombre: "App de prueba", prefijo: "prueba", root: "./root" }),
  extension,
  base,
  db,
  env: {
    JWT_SECRET: "secreto-de-prueba-que-no-sirve-para-nada-1234567890",
    ADMIN_PASSWORD: "clave-de-prueba-123",
  },
});
await api.seed();

/** Pide una ruta al API. */
function pedir(route: string, token?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers["authorization"] = `Bearer ${token}`;
  return api.router.fetch(new Request(`http://127.0.0.1${route}`, { headers: headers }));
}

/** La sesión del administrador (la que puede mirar la bandeja). */
async function sessionAdmin(): Promise<string> {
  const login = await api.router.fetch(
    new Request("http://127.0.0.1/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario: "root", password: "clave-de-prueba-123" }),
    }),
  );
  assertEquals(login.status, 200, "el administrador no pudo entrar");
  const body = ZLogin.parse(await login.json());
  return body.token;
}

/** Las filas de la bandeja (por el controller de DER: nunca por la base de datos). */
async function inbox(): Promise<RowInbox[]> {
  const ctrl = definitions({ plugins: api.plugins }).controllers["errores"]?.["errores"];
  assert(ctrl, "el plugin de errores no expone su controller");
  const rows: unknown[] = await ctrl.list();
  return ZRowsInbox.parse(rows);
}

/** Espera a que la bandeja cumpla una condición (el registro es asíncrono: no espera de nada). */
async function esperarInbox(condition: (rows: RowInbox[]) => boolean, ms = 5000): Promise<RowInbox[]> {
  const limite = Date.now() + ms;
  let rows = await inbox();
  while (!condition(rows) && Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 50));
    rows = await inbox();
  }
  return rows;
}

/** La fila de una ruta concreta (la primera). */
function rowOf(rows: RowInbox[], route: string): RowInbox | undefined {
  return rows.find((f) => f.ruta === route);
}

Deno.test("un fallo ≥ 500 de un controller queda en la tabla, con su huella y sus repeticiones", async () => {
  const token = await sessionAdmin();

  // el controller de las cosas revienta al listar: el router responde 500
  const reventon = await pedir("/api/cosas", token);
  assertEquals(reventon.status, 500);

  const rows = await esperarInbox((f) => rowOf(f, "/api/cosas") !== undefined);
  const failure = rowOf(rows, "/api/cosas");
  assert(failure, `el fallo del controller no está en la tabla (hay ${rows.length} filas)`);
  assertEquals(failure.tipo, "sistema");
  assert(failure.huella && failure.huella.length > 0, "el fallo no tiene huella");
  assert((failure.repeticiones ?? 0) >= 1, "el fallo no cuenta repeticiones");
  assertEquals(failure.estado, "pendiente");
  assert(failure.titulo.length > 0, "el fallo no tiene título");
});

Deno.test("el mismo fallo se cuenta, no se multiplica", async () => {
  const token = await sessionAdmin();
  const before = rowOf(await inbox(), "/api/cosas");

  await pedir("/api/cosas", token);

  const rows = await esperarInbox((f) => (rowOf(f, "/api/cosas")?.repeticiones ?? 0) > (before?.repeticiones ?? 0));
  const despues = rowOf(rows, "/api/cosas");
  assert(despues, "el fallo desapareció de la tabla");
  assertEquals(despues.huella, before?.huella, "el mismo fallo cambió de huella");
  assert(
    (despues.repeticiones ?? 0) > (before?.repeticiones ?? 0),
    `las repeticiones no subieron: ${before?.repeticiones} -> ${despues.repeticiones}`,
  );
});

Deno.test("un 4xx no aparece en la tabla (es del que llama, no del servidor)", async () => {
  const negativo = await pedir("/api/cosas/negativo");
  assertEquals(negativo.status, 404);

  // se espera un momento: si el 4xx se colara, aparecería enseguida
  await new Promise((r) => setTimeout(r, 300));
  const rows = await inbox();
  assert(
    !rows.some((f) => (f.ruta ?? "").includes("negativo")),
    "un 4xx se coló en la tabla de errores",
  );
});

Deno.test("una tarea programada que falla también deja su fila", async () => {
  await api.supervisor.ejecutar("app:rota");

  const rows = await esperarInbox((f) => f.some((x) => (x.ruta ?? "").includes("app:rota")));
  const task = rows.find((f) => (f.ruta ?? "").includes("app:rota"));
  assert(task, "el fallo de la tarea no está en la tabla");
  assertEquals(task.tipo, "sistema");
});

Deno.test("la tabla NO invoca a nadie: en esta app no hay triggers ni lanzadores de admins", async () => {
  const fuente = await Deno.readTextFile(new URL("../src/api.ts", import.meta.url));
  assert(!/dshTrigger|triggers:|dsh-trigger/.test(fuente), "la app monta un trigger de agentes");
  const plugins = await Deno.readTextFile(new URL("../src/plugins.ts", import.meta.url));
  assert(!/dshTrigger|triggers:|dsh-trigger/.test(plugins), "la app declara triggers de agentes");

  // Y EN VIVO: el plugin de errores montado NO tiene triggers (el de DER solo dispara si la app los declara).
  const cfg = ZCfgErrors.parse(api.plugins.errores.cfg);
  assertEquals((cfg.triggers ?? []).length, 0, "el plugin de errores tiene triggers: la tabla invocaría a alguien");
});

Deno.test("limpieza: la carpeta temporal de la prueba se borra", async () => {
  await Deno.remove(base, { recursive: true });
});
