/** Migración desde el SQLite del servicio anterior: filas completas, app por número e idempotencia. */
import { assertEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { migrar } from "../../src/core/migrate.ts";

/** El esquema del servicio anterior (dsh-chat-assistant/apps/whatsapp/src/db.ts) con datos de prueba. */
function viejo(route: string): void {
  const db = new DatabaseSync(route);
  db.exec(`
CREATE TABLE contactos (id INTEGER PRIMARY KEY AUTOINCREMENT, wa_id TEXT NOT NULL UNIQUE, nombre TEXT, creado_en TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE conversaciones (id INTEGER PRIMARY KEY AUTOINCREMENT, contacto_id INTEGER NOT NULL, wa_phone_id TEXT, estado TEXT NOT NULL DEFAULT 'abierta', ventana_hasta TEXT, abierta_en TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE mensajes (id INTEGER PRIMARY KEY AUTOINCREMENT, wa_message_id TEXT UNIQUE, conversacion_id INTEGER NOT NULL, direccion TEXT NOT NULL, tipo TEXT NOT NULL DEFAULT 'text', texto TEXT, estado TEXT, payload TEXT, creado_en TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE eventos_webhook (id INTEGER PRIMARY KEY AUTOINCREMENT, campo TEXT, payload TEXT, recibido_en TEXT NOT NULL DEFAULT (datetime('now')));
INSERT INTO contactos (wa_id, nombre, creado_en) VALUES ('573239179004', 'Jeff', '2026-11-24 21:30:00');
INSERT INTO conversaciones (contacto_id, wa_phone_id, ventana_hasta, abierta_en) VALUES (1, '1522115044307992', '2026-11-25 21:30:00', '2026-11-24 21:30:00');
INSERT INTO mensajes (wa_message_id, conversacion_id, direccion, texto, estado, payload, creado_en) VALUES ('wamid.V1', 1, 'entrante', 'hola', 'recibido', '{"id":"wamid.V1"}', '2026-11-24 21:30:00');
INSERT INTO mensajes (wa_message_id, conversacion_id, direccion, texto, estado, creado_en) VALUES ('wamid.V2', 1, 'entrante', 'otra vez', 'delivered', '2026-11-24 21:31:00');
INSERT INTO eventos_webhook (campo, payload, recibido_en) VALUES ('messages', '{"metadata":{"phone_number_id":"1522115044307992"}}', '2026-11-24 21:30:00');
`);
  db.close();
}

Deno.test("migrar: copia contactos, conversaciones, mensajes y eventos; la app sale del número; dos veces no duplica", async () => {
  const route = await Deno.makeTempFile({ suffix: ".sqlite" });
  await Deno.remove(route);
  viejo(route);
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat" }], numeros: [{ iphone: "1522115044307992", app: "chat-assistant" }] } });
  await wa.seed();
  assertEquals(await migrar(wa, route, "cocontable"), { contactos: 1, conversaciones: 1, mensajes: 2, eventos: 1 });
  assertEquals(await migrar(wa, route, "cocontable"), { contactos: 0, conversaciones: 0, mensajes: 0, eventos: 0 });
  const [conv] = await wa.conversaciones();
  assertEquals(conv?.app, "chat-assistant");
  assertEquals((await wa.historial(conv!.id)).map((t) => t.content), ["hola", "otra vez"]);
  const states = (await wa.controllers["mensajes"]!.query({ orderBy: ["id"] } as never)).map((p: any) => p.toJSON().estado);
  assertEquals(states, ["recibido", "recibido"], "un estado viejo fuera del CHECK se normaliza");
  await db.destroy();
  await Deno.remove(route);
});
