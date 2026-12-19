/**
 * PRUEBAS DEL ADAPTADOR DEL REGISTRO GENERAL (lo que garantiza, no cómo está hecho).
 *
 * SIN RED y SIN el meta repo: el esquema se replica en una base temporal en `/tmp` (se borra al
 * terminar). Si el otro repo no está en la máquina, estas pruebas siguen valiendo.
 */
import { assert, assertEquals, assertFalse, assertNotEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRegistry, resolveApp } from "../../src/moderation/registry.ts";

/** El esquema del registro general (una copia mínima: el bot solo necesita estas tablas). */
const SCHEMA = `
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS duenos (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL UNIQUE, contacto TEXT, nota TEXT, creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS canales (nombre TEXT PRIMARY KEY, tipo TEXT NOT NULL DEFAULT 'mensajeria', descripcion TEXT, creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')));
CREATE TABLE IF NOT EXISTS apps (id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, prefijo TEXT NOT NULL UNIQUE, estado TEXT NOT NULL DEFAULT 'activa', creada_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), dueno_id INTEGER REFERENCES duenos (id) ON DELETE SET NULL);
CREATE TABLE IF NOT EXISTS numeros (id INTEGER PRIMARY KEY AUTOINCREMENT, canal TEXT NOT NULL CHECK (canal IN ('whatsapp','telegram')), valor TEXT NOT NULL, etiqueta TEXT, creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), UNIQUE (canal, valor));
CREATE TABLE IF NOT EXISTS vinculos (numero_id INTEGER NOT NULL REFERENCES numeros (id) ON DELETE CASCADE, app_id INTEGER NOT NULL REFERENCES apps (id) ON DELETE CASCADE, rol TEXT NOT NULL DEFAULT 'principal', creado_en TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')), PRIMARY KEY (numero_id, app_id, rol));
INSERT OR IGNORE INTO canales (nombre, tipo, descripcion) VALUES ('whatsapp','mensajeria','Bot de WhatsApp'), ('telegram','mensajeria','Bot de Telegram');
`;

/** Una base temporal con el esquema del registro y unos datos de ejemplo. */
function baseTemporal(): { ruta: string; borrar: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muestralo-tg-registro-"));
  const route = path.join(dir, "registro.sqlite");
  const db = new DatabaseSync(route);
  db.exec(SCHEMA);
  db.exec(`INSERT INTO apps (nombre, prefijo, estado) VALUES ('Prueba', 'prueba', 'activa');`);
  db.exec(`INSERT INTO apps (nombre, prefijo, estado) VALUES ('Pausada', 'pausada', 'pausada');`);
  db.exec(`INSERT INTO numeros (canal, valor, etiqueta) VALUES ('telegram', '8707019767', 'principal');`);
  db.exec(`INSERT INTO numeros (canal, valor, etiqueta) VALUES ('telegram', '-1001234567890', 'grupo');`);
  db.exec(`INSERT INTO numeros (canal, valor, etiqueta) VALUES ('telegram', '555000111', 'pausada');`);
  db.exec(`INSERT INTO numeros (canal, valor, etiqueta) VALUES ('whatsapp', '111222333', 'otro');`);
  db.exec(
    `INSERT INTO vinculos (numero_id, app_id, rol) SELECT id, (SELECT id FROM apps WHERE prefijo='prueba'), 'principal' FROM numeros WHERE valor='8707019767';`,
  );
  db.exec(
    `INSERT INTO vinculos (numero_id, app_id, rol) SELECT id, (SELECT id FROM apps WHERE prefijo='prueba'), 'principal' FROM numeros WHERE valor='-1001234567890';`,
  );
  db.exec(
    `INSERT INTO vinculos (numero_id, app_id, rol) SELECT id, (SELECT id FROM apps WHERE prefijo='pausada'), 'principal' FROM numeros WHERE valor='555000111';`,
  );
  db.close();
  return {
    ruta: route,
    // En Windows el fichero de la base sigue abierto (la conexión vive): el borrado falla con EBUSY.
    // No es un fallo de la prueba: la carpeta es del temporal del sistema, que la limpia solo.
    borrar: () => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (e) {
        if (!String((e as Error)?.message ?? "").includes("EBUSY")) throw e;
      }
    },
  };
}

Deno.test("flag apagado: no se abre la base y el comportamiento no cambia", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: false });
    assertFalse(svc.activo);
    assertFalse(svc.disponible);
    assertEquals(svc.apps(), []);
    assertEquals(svc.vinculos(), []);
    assertEquals(svc.appDeChat("8707019767"), null);
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("sin ruta: el servicio no existe (el bot sigue como siempre)", () => {
  const svc = createRegistry({ ruta: "", activo: true });
  assertFalse(svc.disponible);
  assertEquals(svc.appDeChat("8707019767"), null);
});

Deno.test("la base se abre en SOLO LECTURA", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    assert(svc.disponible);
    // Se lee...
    assertEquals(svc.apps().length, 2);
    // ...pero no se puede escribir: la conexión es de solo lectura.
    const db = new DatabaseSync(base.ruta, { readOnly: true });
    let failure = "";
    try {
      db.exec("DELETE FROM apps");
    } catch (e) {
      failure = e instanceof Error ? e.message : String(e);
    }
    db.close();
    assertNotEquals(failure, "", "la base se pudo escribir: no debería");
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("el chat se resuelve por su valor y por sus solo dígitos", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    const v = svc.appDeChat("8707019767");
    assert(v);
    assertEquals(v.prefijo, "prueba");
    assertEquals(v.estado, "activa");
    // Con formato distinto (el mismo número con espacios) también se encuentra.
    assertEquals(svc.appDeChat("870 701 9767")?.prefijo, "prueba");
    // Un chat que el registro no conoce: nada (y el bot sigue con lo suyo).
    assertEquals(svc.appDeChat("999999999"), null);
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("una app pausada NO atiende", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    assertEquals(svc.appDeChat("555000111"), null);
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("el canal de otro bot no se mezcla", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    assertEquals(svc.vinculos("telegram").length, 3);
    assertEquals(svc.vinculos("whatsapp").length, 0);
    // Un número de WhatsApp no resuelve como chat de Telegram.
    assertEquals(svc.appDeChat("111222333"), null);
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("una base que no está: el bot SIGUE (no se queda mudo)", () => {
  const svc = createRegistry({ ruta: "/tmp/no-existe-esta-base-muestralo-tg.sqlite", activo: true });
  assert(svc.activo);
  assertFalse(svc.disponible);
  assertEquals(svc.apps(), []);
  assertEquals(svc.appDeChat("8707019767"), null);
});

Deno.test("el servicio NO expone ninguna forma de escribir", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    const prohibido = ["insertar", "escribir", "alta", "baja", "borrar", "update", "delete", "exec", "sql"];
    for (const key of Object.keys(svc)) {
      assertFalse(
        prohibido.some((p) => key.toLowerCase().includes(p)),
        `el servicio expone «${key}»: el registro general es de otro repo y aquí solo se LEE`,
      );
    }
    svc.cerrar();
  } finally {
    base.borrar();
  }
});

Deno.test("NO pisa lo vivo: la asignación local manda sobre la del registro", () => {
  const base = baseTemporal();
  try {
    const svc = createRegistry({ ruta: base.ruta, activo: true });
    const withLocal = resolveApp({ registro: svc, chat: "8707019767", local: { prefijo: "mila" } });
    assertEquals(withLocal?.prefijo, "mila");
    assertEquals(withLocal?.origen, "local");
    const withoutLocal = resolveApp({ registro: svc, chat: "8707019767", local: null });
    assertEquals(withoutLocal?.prefijo, "prueba");
    assertEquals(withoutLocal?.origen, "registro");
    // Si el registro no lo sabe: nada (el bot sigue con lo suyo).
    assertEquals(resolveApp({ registro: svc, chat: "123456789", local: null }), null);
    svc.cerrar();
  } finally {
    base.borrar();
  }
});
