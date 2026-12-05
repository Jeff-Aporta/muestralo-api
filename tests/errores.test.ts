/**
 * errores.test.ts — LA BANDEJA: la tabla de errores se llena sola (y no invoca a nadie).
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
import { construirApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
import { validarArchivoApp } from "../src/config.ts";
import type { ExtensionApp } from "../src/extension.ts";
import { definiciones } from "../src/index.ts";

/** Una fila de la bandeja (lo que se ve desde fuera: metadatos, nada de datos de clientes). */
type Fila = {
  ierror: number;
  titulo: string;
  tipo: string | null;
  severidad: string | null;
  estado: string | null;
  ruta: string | null;
  huella: string | null;
  repeticiones: number | null;
};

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
await api.seed();

/** Pide una ruta al API. */
function pedir(ruta: string, token?: string): Promise<Response> {
  const cabeceras: Record<string, string> = {};
  if (token) cabeceras["authorization"] = `Bearer ${token}`;
  return api.router.fetch(new Request(`http://127.0.0.1${ruta}`, { headers: cabeceras }));
}

/** La sesión del administrador (la que puede mirar la bandeja). */
async function sesionAdmin(): Promise<string> {
  const login = await api.router.fetch(
    new Request("http://127.0.0.1/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario: "root", password: "clave-de-prueba-123" }),
    }),
  );
  assertEquals(login.status, 200, "el administrador no pudo entrar");
  const cuerpo = await login.json() as { token: string };
  return cuerpo.token;
}

/** Las filas de la bandeja (por el controller de DER: nunca por la base de datos). */
async function bandeja(): Promise<Fila[]> {
  const ctrl = definiciones({ plugins: api.plugins }).controllers["errores"]?.["errores"];
  assert(ctrl, "el plugin de errores no expone su controller");
  return await ctrl.list() as Fila[];
}

/** Espera a que la bandeja cumpla una condición (el registro es asíncrono: no espera de nada). */
async function esperarBandeja(condicion: (filas: Fila[]) => boolean, ms = 5000): Promise<Fila[]> {
  const limite = Date.now() + ms;
  let filas = await bandeja();
  while (!condicion(filas) && Date.now() < limite) {
    await new Promise((r) => setTimeout(r, 50));
    filas = await bandeja();
  }
  return filas;
}

/** La fila de una ruta concreta (la primera). */
function filaDe(filas: Fila[], ruta: string): Fila | undefined {
  return filas.find((f) => f.ruta === ruta);
}

Deno.test("un fallo ≥ 500 de un controller queda en la tabla, con su huella y sus repeticiones", async () => {
  const token = await sesionAdmin();

  // el controller de las cosas revienta al listar: el router responde 500
  const reventon = await pedir("/api/cosas", token);
  assertEquals(reventon.status, 500);

  const filas = await esperarBandeja((f) => filaDe(f, "/api/cosas") !== undefined);
  const fallo = filaDe(filas, "/api/cosas");
  assert(fallo, `el fallo del controller no está en la tabla (hay ${filas.length} filas)`);
  assertEquals(fallo.tipo, "sistema");
  assert(fallo.huella && fallo.huella.length > 0, "el fallo no tiene huella");
  assert((fallo.repeticiones ?? 0) >= 1, "el fallo no cuenta repeticiones");
  assertEquals(fallo.estado, "pendiente");
  assert(fallo.titulo.length > 0, "el fallo no tiene título");
});

Deno.test("el mismo fallo se cuenta, no se multiplica", async () => {
  const token = await sesionAdmin();
  const antes = filaDe(await bandeja(), "/api/cosas");

  await pedir("/api/cosas", token);

  const filas = await esperarBandeja((f) => (filaDe(f, "/api/cosas")?.repeticiones ?? 0) > (antes?.repeticiones ?? 0));
  const despues = filaDe(filas, "/api/cosas");
  assert(despues, "el fallo desapareció de la tabla");
  assertEquals(despues.huella, antes?.huella, "el mismo fallo cambió de huella");
  assert(
    (despues.repeticiones ?? 0) > (antes?.repeticiones ?? 0),
    `las repeticiones no subieron: ${antes?.repeticiones} -> ${despues.repeticiones}`,
  );
});

Deno.test("un 4xx no aparece en la tabla (es del que llama, no del servidor)", async () => {
  const negativo = await pedir("/api/cosas/negativo");
  assertEquals(negativo.status, 404);

  // se espera un momento: si el 4xx se colara, aparecería enseguida
  await new Promise((r) => setTimeout(r, 300));
  const filas = await bandeja();
  assert(
    !filas.some((f) => (f.ruta ?? "").includes("negativo")),
    "un 4xx se coló en la tabla de errores",
  );
});

Deno.test("una tarea programada que falla también deja su fila", async () => {
  await api.supervisor.ejecutar("app:rota");

  const filas = await esperarBandeja((f) => f.some((x) => (x.ruta ?? "").includes("app:rota")));
  const tarea = filas.find((f) => (f.ruta ?? "").includes("app:rota"));
  assert(tarea, "el fallo de la tarea no está en la tabla");
  assertEquals(tarea.tipo, "sistema");
});

Deno.test("la tabla NO invoca a nadie: en esta app no hay triggers ni lanzadores de admins", async () => {
  const fuente = await Deno.readTextFile(new URL("../src/api.ts", import.meta.url));
  assert(!/dshTrigger|triggers:|dsh-trigger/.test(fuente), "la app monta un trigger de agentes");
  const plugins = await Deno.readTextFile(new URL("../src/plugins.ts", import.meta.url));
  assert(!/dshTrigger|triggers:|dsh-trigger/.test(plugins), "la app declara triggers de agentes");

  // Y en vivo: el plugin de errores montado NO tiene triggers (el de DER solo dispara si la app los declara).
  const cfg = (api.plugins.errores as { cfg?: { triggers?: unknown[] } }).cfg;
  assertEquals((cfg?.triggers ?? []).length, 0, "el plugin de errores tiene triggers: la tabla invocaría a alguien");
});

Deno.test("limpieza: la carpeta temporal de la prueba se borra", async () => {
  await Deno.remove(base, { recursive: true });
});
