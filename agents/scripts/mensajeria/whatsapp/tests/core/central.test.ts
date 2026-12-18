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
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { crearRegistroCentral } from "../../src/core/central.ts";
import { firmar } from "../../src/gateway/signature.ts";
import type { Envio } from "../../src/core/schemas.ts";
import { extrasGateway } from "../gateway/_helpers.ts";

const SECRETO = "app-secret-de-prueba";
const PHONE = "1522115044307992";
const CLIENTE = "573000000000"; // un número inventado: nada sale de esta máquina

/** El gateway con el registro central ENCENDIDO (la base de la app, en un temporal). */
async function montar() {
  const tmp = await Deno.makeTempDir({ prefix: "central-prueba-" });
  const EXTRAS = await extrasGateway({ appSecret: SECRETO, db: ":memory:" });
  const db = sqliteDatabase();
  const wa = crearWhatsapp({
    db,
    cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-whatsapp-minimax", contrato: "# Contrato: Chat" }], numeros: [{ iphone: PHONE, app: "chat-assistant" }] },
  });
  await wa.seed();
  const cola = crearCola(2);
  const central = crearRegistroCentral({ activo: true, raiz: tmp });
  const gw = crearGateway({
    ...EXTRAS,
    cfg: { ...EXTRAS.cfg, roots: ["573107257814"] },
    wa,
    apps: [],
    cola,
    central,
    enviar: () => Promise.resolve({ ok: true, wamid: "wamid.SALIENTE.1", error: null, codigo: null, intentos: 1, reintentable: false } as Envio),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false } as Envio),
    bot: () => Promise.resolve("Hola, soy el bot."),
  });
  const post = async (cuerpo: unknown) => {
    const crudo = JSON.stringify(cuerpo);
    return await gw.fetch(
      new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await firmar(crudo, SECRETO) } }),
    );
  };
  return { tmp, db, gw, post, central, cola };
}

/** El webhook de un cliente que escribe. */
const payload = (from: string, id: string, texto: string) => ({
  object: "whatsapp_business_account",
  entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15551833219", phone_number_id: PHONE }, contacts: [{ profile: { name: "Cliente" }, wa_id: from }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }] } }] }],
});

Deno.test("central: lo que sale y lo que llega queda en la base de la app (con wamid y hash)", async () => {
  const { tmp, db, gw, post, central, cola } = await montar();
  const base = join(tmp, "apps", "chat-assistant", "db", "chat-assistant.sqlite");
  await post(payload(CLIENTE, "wamid.ENTRANTE.1", "hola"));
  await cola.drenar(5000);
  // EL HILO (la conversación) y los dos mensajes (el que llegó y el que salió).
  const registro = new DatabaseSync(base, { readOnly: true });
  const hilos = registro.prepare("SELECT clave, appid, canal, chat_id FROM hilos").all() as Record<string, unknown>[];
  assertEquals(hilos.length, 1, "la conversación abre un hilo");
  assertEquals(hilos[0]!["clave"], `chat-assistant:wpp:${CLIENTE}`);
  assertEquals(hilos[0]!["appid"], "chat-assistant");
  const mensajes = registro.prepare("SELECT tdespacio, iref, direccion, estado, id_externo FROM com_mensajes ORDER BY id").all() as Record<string, unknown>[];
  assertEquals(mensajes.length, 2, "el entrante y el saliente");
  assertEquals(mensajes[0]!["direccion"], "in");
  assertEquals(mensajes[1]!["direccion"], "out");
  assertEquals(mensajes[1]!["id_externo"], "wamid.SALIENTE.1", "el saliente lleva su `wamid`");
  assertEquals(mensajes[1]!["estado"], "enviado");
  // LA COMPANION: el `wamid` y el `hash` de idempotencia (uno por mensaje, y todos distintos).
  const companion = registro.prepare("SELECT wamid, hash, direccion, estado FROM whatsapp_mensajes ORDER BY id").all() as Record<string, unknown>[];
  assertEquals(companion.length, 2);
  assertEquals(companion[1]!["wamid"], "wamid.SALIENTE.1");
  const hashes = companion.map((c) => String(c["hash"] ?? ""));
  assert(hashes.every((h) => h.length > 0), "cada mensaje lleva su `hash`");
  assertEquals(new Set(hashes).size, 2, "los hashes son distintos (el `hash` es único)");
  registro.close();
  await db.destroy();
  await Deno.remove(tmp, { recursive: true });
  // (el `central` no se usa más: el mensaje ya quedó)
  assert(central.activo);
});

Deno.test("central: el `hash` único impide duplicar (registrar dos veces deja UNA fila)", async () => {
  const { tmp, db, central } = await montar();
  const entrada = {
    appid: "chat-assistant",
    destino: CLIENTE,
    direccion: "out" as const,
    texto: "el mismo mensaje",
    tipo: "text",
    wamid: "wamid.SALIENTE.2",
    estado: "enviado",
    ref: "wamid:wamid.SALIENTE.2",
  };
  const uno = await central.registrar(entrada);
  const dos = await central.registrar(entrada);
  assert(uno.ok, uno.error ?? "el primer registro tiene que salir bien");
  assert(dos.ok, dos.error ?? "el segundo también (es el mismo mensaje)");
  assertEquals(uno.repetido, false);
  assertEquals(dos.repetido, true, "el segundo es el MISMO mensaje (el hash lo dice)");
  assertEquals(uno.hash, dos.hash, "el hash es el mismo: por eso no se duplica");
  const base = join(tmp, "apps", "chat-assistant", "db", "chat-assistant.sqlite");
  const registro = new DatabaseSync(base, { readOnly: true });
  assertEquals((registro.prepare("SELECT COUNT(*) AS n FROM com_mensajes").get() as { n: number }).n, 1);
  assertEquals((registro.prepare("SELECT COUNT(*) AS n FROM whatsapp_mensajes").get() as { n: number }).n, 1);
  registro.close();
  await db.destroy();
  await Deno.remove(tmp, { recursive: true });
});
