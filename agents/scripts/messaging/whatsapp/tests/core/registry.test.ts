/**
 * EL ADAPTADOR DEL REGISTRO GENERAL (el del meta repo `muestralo-full`): la lectura, el flag y el efecto.
 *
 * Lo que se comprueba es el COMPORTAMIENTO OBSERVABLE (el QUÉ), no el cómo:
 * - con el flag APAGADO, el bot NO abre el registro y se comporta EXACTAMENTE igual que antes (ni una
 *   consulta, ni una app distinta, ni un motivo distinto);
 * - con el flag ENCENDIDO, el número se resuelve por el registro general: el número que el meta repo vincula
 *   a una app lo atiende esa app (aunque la tabla local no lo sepa);
 * - una app que el registro dice PAUSADA o RETIRADA no atiende: su número cae al genérico;
 * - si el registro no está, está mal o falla, el bot NO SE QUEDA MUDO: sigue con su tabla de siempre;
 * - la base se abre en SOLO LECTURA: el bot no puede escribir en el registro de otro repo.
 *
 * SIN RED: todo aquí es local (una base SQLite temporal que se borra al terminar).
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "@std/path";
import { createRegistry } from "../../src/core/registry.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import type { AppDef, Config } from "../../src/core/schemas.ts";
import { configOfTest, extrasGateway } from "../gateway/_helpers.ts";

/** El número de pruebas (el Phone Number ID). */
const PH1 = "1522115044307992";
/** El número de producción. */
const PH2 = "1376983168842821";

/**
 * EL ESQUEMA DEL REGISTRO GENERAL (el de `muestralo-full/registro/esquema.sql`), en una base temporal.
 *
 * Se replica aquí a propósito: el bot NO debe depender de la ruta del meta repo (el proyecto es hermético)
 * y el test tiene que correr en cualquier máquina, sin red y sin el otro repo.
 */
const REGISTRY_SCHEMA = `
CREATE TABLE duenos (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL UNIQUE, contacto TEXT, nota TEXT);
CREATE TABLE canales (nombre TEXT PRIMARY KEY, tipo TEXT NOT NULL DEFAULT 'mensajeria', descripcion TEXT);
CREATE TABLE apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL,
  prefijo TEXT NOT NULL UNIQUE, estado TEXT NOT NULL DEFAULT 'activa',
  creada_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), dueno_id INTEGER
);
CREATE TABLE numeros (
  id INTEGER PRIMARY KEY AUTOINCREMENT, canal TEXT NOT NULL, valor TEXT NOT NULL,
  etiqueta TEXT, creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (canal, valor)
);
CREATE TABLE vinculos (
  numero_id INTEGER NOT NULL, app_id INTEGER NOT NULL, rol TEXT NOT NULL DEFAULT 'principal',
  creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  PRIMARY KEY (numero_id, app_id, rol)
);
INSERT OR IGNORE INTO canales (nombre, tipo) VALUES ('whatsapp', 'mensajeria'), ('telegram', 'mensajeria');
`;

/** Crea una base de registro general temporal con la semilla que se le pida. */
function temporaryRegistry(
  dir: string,
  semilla: { apps?: [string, string, string][]; numeros?: [string, string, string | null][]; vinculos?: [string, string][] },
): string {
  const route = join(dir, "registro.sqlite");
  const db = new DatabaseSync(route);
  db.exec(REGISTRY_SCHEMA);
  for (const [name, prefix, state] of semilla.apps ?? []) {
    db.prepare("INSERT INTO apps (nombre, prefijo, estado) VALUES (?, ?, ?)").run(name, prefix, state);
  }
  for (const [canal, value, label] of semilla.numeros ?? []) {
    db.prepare("INSERT INTO numeros (canal, valor, etiqueta) VALUES (?, ?, ?)").run(canal, value, label);
  }
  for (const [value, prefix] of semilla.vinculos ?? []) {
    const num = db.prepare("SELECT id FROM numeros WHERE valor = ?").get(value) as { id: number } | undefined;
    const app = db.prepare("SELECT id FROM apps WHERE prefijo = ?").get(prefix) as { id: number } | undefined;
    if (!num || !app) continue;
    db.prepare("INSERT INTO vinculos (numero_id, app_id, rol) VALUES (?, ?, 'principal')").run(num.id, app.id);
  }
  db.close();
  return route;
}

/** Una app del repo (el `app.yml` ya leído). */
function appDef(slug: string, name: string): AppDef {
  return {
    slug,
    nombre: name,
    descripcion: "",
    telefonos: [],
    perfil: `perfil-${slug}`,
    personalidad: "",
    carpeta: "",
    capacidades: [],
    idioma: "es",
    autorespuesta: true,
    activo: true,
    duenos: [],
    plantillaFueraVentana: null,
    contrato: `# Contrato: ${name}`,
    iapp: null,
    api: false,
  };
}

const APPS: AppDef[] = [appDef("chat-assistant", "Chat Assistant"), appDef("negocio", "Negocio")];

Deno.test("registro general: con el flag apagado no se abre la base y no hay dato", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, { apps: [["Negocio", "negocio", "activa"]] });
    const reg = createRegistry({ ruta: route, activo: false });
    assertEquals(reg.activo, false, "con el flag apagado el servicio no está activo");
    assertEquals(reg.disponible, false, "con el flag apagado no hay base disponible");
    assertEquals(reg.apps(), [], "con el flag apagado no se lee ninguna app");
    assertEquals(reg.appDeNumero(PH2), null, "con el flag apagado no se resuelve ningún número");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("registro general: la base se abre en SOLO LECTURA (el bot no escribe en el registro de otro repo)", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, { apps: [["Negocio", "negocio", "activa"]] });
    // LA MISMA FORMA DE ABRIR QUE USA EL SERVICIO: en solo lectura. Con esa conexión, escribir falla.
    const onlyReading = new DatabaseSync(route, { readOnly: true });
    let escribio = false;
    try {
      onlyReading.exec("INSERT INTO apps (nombre, prefijo) VALUES ('X', 'x')");
      escribio = true;
    } catch {
      escribio = false;
    }
    onlyReading.close();
    assertEquals(escribio, false, "la conexión de solo lectura no permite escribir en el registro");

    // Y EL SERVICIO NO EXPONE NINGUNA ESCRITURA: su superficie es solo de lectura.
    const reg = createRegistry({ ruta: route, activo: true });
    assertEquals(reg.disponible, true, "la base se abre");
    assertEquals(reg.apps().length, 1, "se lee la app");
    const surface = Object.getOwnPropertyNames(Object.getPrototypeOf(reg)).filter((n) => n !== "constructor");
    assertEquals(
      surface.filter((n) => /^(escribir|escribe|crear|crea|alta|baja|borrar|guardar|insert|update|delete)/i.test(n)),
      [],
      "el servicio no tiene ningún método de escritura",
    );
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("registro general: el número se resuelve por el registro (por el Phone Number ID o por el teléfono)", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", PH2, "principal"]],
      vinculos: [[PH2, "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    const v = reg.appDeNumero(PH2);
    assert(v, "el número tiene app en el registro");
    assertEquals(v.prefijo, "negocio", "la app del número es la del registro");
    assertEquals(v.rol, "principal", "el rol del vínculo se lee");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("registro general: el teléfono visible también encuentra el número (con o sin formato)", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", "573000001000", null]],
      vinculos: [["573000001000", "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    const v = reg.appDeNumero(["1376983168842821", "+57 300 000 1000"]);
    assert(v, "el teléfono visible encuentra el número del registro");
    assertEquals(v.prefijo, "negocio", "la app del número es la del registro");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("registro general: una app pausada o retirada NO atiende (su número cae al genérico)", () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "pausada"], ["Otro", "otro", "retirada"]],
      numeros: [["whatsapp", PH1, null], ["whatsapp", PH2, null]],
      vinculos: [[PH1, "negocio"], [PH2, "otro"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    assertEquals(reg.appDeNumero(PH1), null, "una app pausada no atiende");
    assertEquals(reg.appDeNumero(PH2), null, "una app retirada no atiende");
    assertEquals(reg.apps().length, 2, "las dos apps se leen igual (con su estado)");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("registro general: si la base no está, el bot NO se queda mudo (sigue con su tabla)", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    const reg = createRegistry({ ruta: join(dir, "no-existe.sqlite"), activo: true });
    assertEquals(reg.activo, true, "el flag está encendido");
    assertEquals(reg.disponible, false, "pero no hay base legible");
    assertEquals(reg.appDeNumero(PH2), null, "no se resuelve ningún número");
    assertEquals(reg.apps(), [], "no se lee ninguna app");

    // Y la asignación del bot sigue funcionando igual (con la tabla de siempre).
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "negocio" }],
      },
    });
    await wa.seed();
    const asignacion = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg });
    const r = await asignacion.resolver(PH2);
    assertEquals(r.slug, "negocio", "el número lo sigue atendiendo su app de la tabla local");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("asignación: con el flag APAGADO el comportamiento NO cambia (mismo app, mismo motivo)", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    // El registro SÍ sabe la app del número, pero el flag está apagado: el bot no lo mira.
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", PH2, null]],
      vinculos: [[PH2, "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: false });
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "chat-assistant" }],
      },
    });
    await wa.seed();
    const withFlag = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg });
    const withoutRegistry = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant" });
    const a = await withFlag.resolver(PH2);
    const b = await withoutRegistry.resolver(PH2);
    assertEquals(a.slug, b.slug, "con el flag apagado, el app que atiende es el de siempre");
    assertEquals(a.generica, b.generica, "con el flag apagado, el genérico es el de siempre");
    assertEquals(a.motivo, b.motivo, "con el flag apagado, el motivo es el de siempre");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("asignación: con el flag ENCENDIDO, el número lo atiende la app que dice el registro", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", PH2, null]],
      vinculos: [[PH2, "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "chat-assistant" }],
      },
    });
    await wa.seed();
    const asignacion = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg });
    const r = await asignacion.resolver(PH2);
    assertEquals(r.slug, "negocio", "el número lo atiende la app del registro general");
    assertEquals(r.generica, false, "ya no lo atiende el asistente genérico");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("asignación: con el flag encendido, un número que el registro NO conoce lo atiende el genérico", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, { apps: [["Negocio", "negocio", "activa"]] });
    const reg = createRegistry({ ruta: route, activo: true });
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "chat-assistant" }],
      },
    });
    await wa.seed();
    const asignacion = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg });
    const r = await asignacion.resolver(PH2);
    assertEquals(r.slug, "chat-assistant", "el número sin vínculo lo atiende el asistente genérico");
    assertEquals(r.generica, true, "y se dice que es el genérico");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("asignación: el registro general no cambia la app que YA está en la tabla local", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    // El registro dice "negocio", pero la tabla local (el dato caliente) dice "chat-assistant": manda la tabla.
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", PH2, null]],
      vinculos: [[PH2, "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "negocio" }],
      },
    });
    await wa.seed();
    const asignacion = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg });
    const r = await asignacion.resolver(PH2);
    assertEquals(r.slug, "negocio", "la tabla local manda (el registro no pisa una asignación viva)");
    reg.cerrar();
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});

Deno.test("configuración: el flag del registro general viene APAGADO por defecto", () => {
  const cfg: Config = configOfTest("/tmp/x");
  assertEquals(cfg.registroActivo, false, "el flag nace apagado");
  assertEquals(cfg.registroDb, "", "y sin ruta de base");
});

Deno.test("gateway: /registro pide x-admin-token y con el flag apagado dice que está apagado", async () => {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      appGenerica: "chat-assistant",
      apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
      numeros: [{ iphone: PH2, app: "chat-assistant" }],
    },
  });
  await wa.seed();
  const extras = await extrasGateway({ db: ":memory:" });
  // EL TEMPORAL DEL HELPER (la carpeta de los ficheros de estado): se borra al terminar (no deja basura).
  const temporal = dirname(extras.cfg.archivoErrores);
  const gw = createGateway({
    ...extras,
    cfg: extras.cfg,
    wa,
    apps: APPS,
    cola: createQueue(1),
    asignacion: createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant" }),
    bot: () => Promise.resolve("hola"),
    enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
  });
  assertEquals((await gw.fetch(new Request("http://t/registro"))).status, 401, "sin token, no se ve");
  const r = await (await gw.fetch(new Request("http://t/registro", { headers: { "x-admin-token": "adm" } }))).json();
  assertEquals(r.activo, false, "con el flag apagado, la ruta dice que está apagado");
  assertEquals(r.apps, [], "y no enseña ninguna app");
  await db.destroy();
  Deno.removeSync(temporal, { recursive: true });
});

Deno.test("gateway: /registro con el flag encendido enseña las apps y los números del registro general", async () => {
  const dir = Deno.makeTempDirSync();
  try {
    const route = temporaryRegistry(dir, {
      apps: [["Negocio", "negocio", "activa"]],
      numeros: [["whatsapp", PH2, "principal"]],
      vinculos: [[PH2, "negocio"]],
    });
    const reg = createRegistry({ ruta: route, activo: true });
    const db = sqliteDatabase();
    const wa = createWhatsapp({
      db,
      cfg: {
        appGenerica: "chat-assistant",
        apps: APPS.map((a) => ({ slug: a.slug, nombre: a.nombre, perfil: a.perfil, contrato: a.contrato, bactivo: true })),
        numeros: [{ iphone: PH2, app: "chat-assistant" }],
      },
    });
    await wa.seed();
    const extras = await extrasGateway({ db: ":memory:" });
    const temporal = dirname(extras.cfg.archivoErrores);
    const gw = createGateway({
      ...extras,
      cfg: extras.cfg,
      wa,
      apps: APPS,
      cola: createQueue(1),
      asignacion: createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant", registro: reg }),
      bot: () => Promise.resolve("hola"),
      enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
      cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
      registroGeneral: reg,
    });
    const r = await (await gw.fetch(new Request("http://t/registro", { headers: { "x-admin-token": "adm" } }))).json();
    assertEquals(r.activo, true, "la ruta dice que el registro está activo");
    assertEquals(r.disponible, true, "y que se pudo abrir");
    assertEquals(r.apps.length, 1, "enseña la app del registro");
    assertEquals(r.apps[0].prefijo, "negocio", "con su prefijo");
    assertEquals(r.numeros.length, 1, "enseña el número enlazado");
    assertEquals(r.numeros[0].valor, PH2, "con su valor");
    reg.cerrar();
    await db.destroy();
    Deno.removeSync(temporal, { recursive: true });
  } finally {
    Deno.removeSync(dir, { recursive: true });
  }
});
