/**
 * EL REGISTRO CENTRAL: lo que el bot manda y lo que le llega queda en la base de SU app (la del sistema
 * central), con el esquema estándar del bus (`hilos` + `com_mensajes` + `whatsapp_mensajes`).
 *
 * Y el `hash` es lo que impide duplicar: registrar el mismo mensaje dos veces deja UNA fila.
 */
import { assert, assertEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { join } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createRegistroCentral } from "../../src/core/central.ts";
import { sign } from "../../src/gateway/signature.ts";
import type { Dispatch } from "../../src/core/schemas.ts";
import { extrasGateway } from "../gateway/_helpers.ts";

const SECRET = "app-secret-de-prueba";
const PHONE = "1522115044307992";
const CLIENTE = "573000000000"; // un número inventado: nada sale de esta máquina

/** El gateway con el registro central ENCENDIDO (la base de la app, en un temporal). */
async function montar() {
  const tmp = await Deno.makeTempDir({ prefix: "central-prueba-" });
  const EXTRAS = await extrasGateway({ appSecret: SECRET, db: ":memory:" });
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-whatsapp-minimax", contrato: "# Contrato: Chat" }], numeros: [{ iphone: PHONE, app: "chat-assistant" }] },
  });
  await wa.seed();
  const queue = createQueue(2);
  const central = createRegistroCentral({ activo: true, raiz: tmp });
  const gw = createGateway({
    ...EXTRAS,
    cfg: { ...EXTRAS.cfg, roots: ["573107257814"] },
    wa,
    apps: [],
    cola: queue,
    central,
    enviar: () => Promise.resolve({ ok: true, wamid: "wamid.SALIENTE.1", error: null, codigo: null, intentos: 1, reintentable: false } as Dispatch),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false } as Dispatch),
    bot: () => Promise.resolve("Hola, soy el bot."),
  });
  const post = async (body: unknown) => {
    const crudo = JSON.stringify(body);
    return await gw.fetch(
      new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo, SECRET) } }),
    );
  };
  return { tmp, db, gw, post, central, cola: queue };
}

/** El webhook de un cliente que escribe. */
const payload = (from: string, id: string, text: string) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15551833219", phone_number_id: PHONE }, contacts: [{ profile: { name: "Cliente" }, wa_id: from }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }],
});

Deno.test("central: lo que sale y lo que llega queda en la base de la app (con wamid y hash)", async () => {
  const { tmp, db, gw, post, central, cola: queue } = await montar();
  const base = join(tmp, "apps", "chat-assistant", "db", "chat-assistant.sqlite");
  await post(payload(CLIENTE, "wamid.ENTRANTE.1", "hola"));
  await queue.drenar(5000);
  // EL HILO (la conversación) y los dos mensajes (el que llegó y el que salió).
  const registry = new DatabaseSync(base, { readOnly: true });
  const threads = registry.prepare("SELECT clave, appid, canal, chat_id FROM hilos").all() as Record<string, unknown>[];
  assertEquals(threads.length, 1, "la conversación abre un hilo");
  assertEquals(threads[0]!["clave"], `chat-assistant:wpp:${CLIENTE}`);
  assertEquals(threads[0]!["appid"], "chat-assistant");
  const messages = registry.prepare("SELECT tdespacio, iref, direccion, estado, id_externo FROM com_mensajes ORDER BY id").all() as Record<string, unknown>[];
  assertEquals(messages.length, 2, "el entrante y el saliente");
  assertEquals(messages[0]!["direccion"], "in");
  assertEquals(messages[1]!["direccion"], "out");
  assertEquals(messages[1]!["id_externo"], "wamid.SALIENTE.1", "el saliente lleva su `wamid`");
  assertEquals(messages[1]!["estado"], "enviado");
  // LA COMPANION: el `wamid` y el `hash` de idempotencia (uno por mensaje, y todos distintos).
  const companion = registry.prepare("SELECT wamid, hash, direccion, estado FROM whatsapp_mensajes ORDER BY id").all() as Record<string, unknown>[];
  assertEquals(companion.length, 2);
  assertEquals(companion[1]!["wamid"], "wamid.SALIENTE.1");
  const hashes = companion.map((c) => String(c["hash"] ?? ""));
  assert(hashes.every((h) => h.length > 0), "cada mensaje lleva su `hash`");
  assertEquals(new Set(hashes).size, 2, "los hashes son distintos (el `hash` es único)");
  registry.close();
  await db.destroy();
  await Deno.remove(tmp, { recursive: true });
  // (el `central` no se usa más: el mensaje ya quedó)
  assert(central.activo);
});

Deno.test("central: el `hash` único impide duplicar (registrar dos veces deja UNA fila)", async () => {
  const { tmp, db, central } = await montar();
  const input = {
    appid: "chat-assistant",
    destino: CLIENTE,
    direccion: "out" as const,
    texto: "el mismo mensaje",
    tipo: "text",
    wamid: "wamid.SALIENTE.2",
    estado: "enviado",
    ref: "wamid:wamid.SALIENTE.2",
  };
  const uno = await central.registrar(input);
  const dos = await central.registrar(input);
  assert(uno.ok, uno.error ?? "el primer registro tiene que salir bien");
  assert(dos.ok, dos.error ?? "el segundo también (es el mismo mensaje)");
  assertEquals(uno.repetido, false);
  assertEquals(dos.repetido, true, "el segundo es el MISMO mensaje (el hash lo dice)");
  assertEquals(uno.hash, dos.hash, "el hash es el mismo: por eso no se duplica");
  const base = join(tmp, "apps", "chat-assistant", "db", "chat-assistant.sqlite");
  const registry = new DatabaseSync(base, { readOnly: true });
  assertEquals((registry.prepare("SELECT COUNT(*) AS n FROM com_mensajes").get() as { n: number }).n, 1);
  assertEquals((registry.prepare("SELECT COUNT(*) AS n FROM whatsapp_mensajes").get() as { n: number }).n, 1);
  registry.close();
  await db.destroy();
  await Deno.remove(tmp, { recursive: true });
});
