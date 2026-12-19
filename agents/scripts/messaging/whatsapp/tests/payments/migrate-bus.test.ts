/**
 * LA MIGRACIÓN DE LAS BASES (F4/F5): una base por app, con el esquema del bus, con respaldo antes y con
 * CONTEOS de antes y después. Correrla dos veces NO duplica nada (el `hash` es el mismo y es único).
 */
import { assert, assertEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";
import { join } from "@std/path";
import { migrarBases } from "../../scripts/migrate-bus.ts";

const RAIZ = "573107257814"; // el autor (el root): su conversación va a la app `inbox`
const CLIENTE = "573000000000"; // un cliente de la app

/** La base del bot (la de hoy: una para todas las apps), con datos de prueba. */
function baseDelBot(route: string): void {
  const db = new DatabaseSync(route);
  db.exec(`
CREATE TABLE whatsapp_contactos (id TEXT PRIMARY KEY, waid TEXT NOT NULL UNIQUE, nombre TEXT, fhcre TEXT NOT NULL, fhult TEXT);
CREATE TABLE whatsapp_conversaciones (id TEXT PRIMARY KEY, icontacto TEXT NOT NULL, iphone TEXT NOT NULL, app TEXT, estado TEXT DEFAULT 'abierta', fhventana TEXT, fhabierta TEXT NOT NULL, fhult TEXT NOT NULL);
CREATE TABLE whatsapp_mensajes (id TEXT PRIMARY KEY, wamid TEXT UNIQUE, iconversacion TEXT NOT NULL, direccion TEXT NOT NULL, tipo TEXT DEFAULT 'text', texto TEXT, estado TEXT, error TEXT, jpayload TEXT, fhcre TEXT NOT NULL, fhestado TEXT);
CREATE TABLE whatsapp_eventos (id TEXT PRIMARY KEY, iphone TEXT, campo TEXT NOT NULL, jpayload TEXT, fhcre TEXT NOT NULL);
INSERT INTO whatsapp_contactos (id, waid, nombre, fhcre, fhult) VALUES ('c1', '${RAIZ}', 'Jeff', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_contactos (id, waid, nombre, fhcre, fhult) VALUES ('c2', '${CLIENTE}', 'Cliente', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_conversaciones (id, icontacto, iphone, app, estado, fhventana, fhabierta, fhult) VALUES ('v1', 'c1', '1522115044307992', 'chat-assistant', 'abierta', '2026-11-25 21:30:00', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_conversaciones (id, icontacto, iphone, app, estado, fhventana, fhabierta, fhult) VALUES ('v2', 'c2', '1522115044307992', 'chat-assistant', 'abierta', '2026-11-25 21:30:00', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_mensajes (id, wamid, iconversacion, direccion, tipo, texto, estado, fhcre, fhestado) VALUES ('m1', 'wamid.1', 'v1', 'entrante', 'text', 'hola', 'recibido', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_mensajes (id, wamid, iconversacion, direccion, tipo, texto, estado, fhcre, fhestado) VALUES ('m2', 'wamid.2', 'v1', 'saliente', 'text', 'hola, bienvenido', 'enviado', '2026-11-24 21:31:00', '2026-11-24 21:31:00');
INSERT INTO whatsapp_mensajes (id, wamid, iconversacion, direccion, tipo, texto, estado, fhcre, fhestado) VALUES ('m3', 'wamid.3', 'v2', 'entrante', 'text', 'quiero un cafe', 'recibido', '2026-11-24 21:30:00', '2026-11-24 21:30:00');
INSERT INTO whatsapp_mensajes (id, wamid, iconversacion, direccion, tipo, texto, estado, fhcre, fhestado) VALUES ('m4', 'wamid.4', 'v2', 'saliente', 'text', 'un cafe, va', 'enviado', '2026-11-24 21:31:00', '2026-11-24 21:31:00');
INSERT INTO whatsapp_eventos (id, iphone, campo, jpayload, fhcre) VALUES ('e1', '1522115044307992', 'messages', '{"messages":[]}', '2026-11-24 21:30:00');
`);
  db.close();
}

Deno.test("migrar-bus: una base por app, con respaldo antes, con conteos y sin duplicados al repetirla", async () => {
  const tmp = await Deno.makeTempDir({ prefix: "migrar-bus-" });
  const origin = join(tmp, "whatsapp.sqlite");
  baseDelBot(origin);
  const inbox = join(tmp, "inbox.sqlite");
  const previo = Deno.env.get("WA_BUS_BASE_INBOX");
  Deno.env.set("WA_BUS_BASE_INBOX", inbox); // la base del perfil, pero en un temporal (la de verdad no se toca)
  const op = {
    origen: origin,
    raiz: join(tmp, "repo"),
    appGenerica: "chat-assistant",
    roots: [RAIZ],
    carpetaRespaldo: join(tmp, "respaldo"),
  };
  try {
    const uno = await migrarBases(op);
    assert(uno.cuadra, "los conteos de antes y después tienen que cuadrar");
    assertEquals(uno.apps.length, 2, "una base por app: la de la app y la del autor (inbox)");
    const chat = uno.apps.find((a) => a.appid === "chat-assistant")!;
    assertEquals(chat.antes, 2);
    assertEquals(chat.despues, 2);
    assertEquals(chat.nuevos, 2);
    assertEquals(chat.filas, 2);
    assertEquals(chat.base, join(tmp, "repo", "apps", "chat-assistant", "db", "chat-assistant.sqlite"));
    const delAuthor = uno.apps.find((a) => a.appid === "inbox")!;
    assertEquals(delAuthor.antes, 2, "la conversación con el autor va a `inbox`");
    assertEquals(delAuthor.base, inbox);
    // EL RESPALDO: existe y está ANTES de que nada se borre.
    assert(uno.respaldo && existsSync(uno.respaldo), "hay una copia de seguridad fechada");
    assert(existsSync(origin), "la base original NO se borra");
    // La copia tiene los mismos mensajes que el origen.
    const copy = new DatabaseSync(uno.respaldo!, { readOnly: true });
    assertEquals((copy.prepare("SELECT COUNT(*) AS n FROM whatsapp_mensajes").get() as { n: number }).n, 4);
    copy.close();
    // Y el destino tiene el esquema del bus, con el `wamid` y el `hash`.
    const destino = new DatabaseSync(chat.base, { readOnly: true });
    const messages = destino.prepare("SELECT tdespacio, iref, direccion, id_externo, estado, fhcre FROM com_mensajes ORDER BY imensaje").all() as Record<string, unknown>[];
    assertEquals(messages.length, 2);
    assertEquals(messages[0]!["tdespacio"], "chat-assistant");
    assertEquals(messages[0]!["iref"], `chat-assistant:wpp:${CLIENTE}`);
    assertEquals(messages[0]!["id_externo"], "wamid.3");
    assertEquals(messages[0]!["fhcre"], "2026-11-24T21:30:00.000Z", "la fecha del mensaje es la ORIGINAL");
    const companion = destino.prepare("SELECT wamid, hash FROM whatsapp_mensajes ORDER BY id").all() as Record<string, unknown>[];
    assertEquals(companion.length, 2);
    assert(String(companion[0]!["hash"] ?? "").length > 0, "cada mensaje lleva su `hash`");
    destino.close();

    // LA SEGUNDA CORRIDA: no escribe nada (el `hash` es el mismo) y los conteos siguen igual.
    const dos = await migrarBases(op);
    assert(dos.cuadra, "la segunda corrida también cuadra");
    const chat2 = dos.apps.find((a) => a.appid === "chat-assistant")!;
    assertEquals(chat2.nuevos, 0, "la segunda pasada no escribe nada");
    assertEquals(chat2.despues, 2, "los mensajes siguen ahí");
    assertEquals(chat2.filas, 2, "y no hay duplicados");
    const destino2 = new DatabaseSync(chat.base, { readOnly: true });
    assertEquals((destino2.prepare("SELECT COUNT(*) AS n FROM com_mensajes").get() as { n: number }).n, 2);
    assertEquals((destino2.prepare("SELECT COUNT(*) AS n FROM whatsapp_mensajes").get() as { n: number }).n, 2);
    assertEquals((destino2.prepare("SELECT COUNT(*) AS n FROM eventos").get() as { n: number }).n, 1, "los eventos tampoco se duplican");
    destino2.close();
    assert(existsSync(origin), "la base original sigue intacta");
  } finally {
    if (previo === undefined) Deno.env.delete("WA_BUS_BASE_INBOX");
    else Deno.env.set("WA_BUS_BASE_INBOX", previo);
    await Deno.remove(tmp, { recursive: true });
  }
});
