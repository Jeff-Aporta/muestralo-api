/**
 * El webhook de punta a punta con un usuario de username (BSUID): Meta NO manda `from` ni `wa_id`, solo el BSUID
 * (`from_user_id` + `user_id`). El bot debe guardarlo, responderle con el BSUID como `recipient` y no perder el
 * mensaje: esto es lo que fallaba cuando un tercero escribía "hola" y el bot callaba.
 */
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { firmar } from "../../src/gateway/signature.ts";
import { crearEnviador } from "../../src/gateway/graph.ts";
import { cuerpoTexto } from "../../src/gateway/graph.ts";
import type { Config } from "../../src/core/schemas.ts";
import { extrasGateway } from "./_helpers.ts";
import type { Envio } from "../../src/core/schemas.ts";

const SECRETO = "app-secret-de-prueba";
const PH = "1376983168842821";
const BSUID = "CO.2067729293934085";
const TELEFONO = "573107257814";

const EXTRAS = await extrasGateway({ appSecret: SECRETO, db: ":memory:" });
const CFG: Config = EXTRAS.cfg;

/** El webhook tal como lo manda Meta para un usuario con username: sin `from` y sin `wa_id`. */
function payloadBsuid(texto: string, id: string) {
  return { object: "whatsapp_business_account", entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "573239179004", phone_number_id: PH }, contacts: [{ profile: { name: "Pharanox", username: "pharanox" }, user_id: BSUID }], messages: [{ from_user_id: BSUID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }] } }] }] };
}

/** El webhook de siempre: con `from` y `wa_id`. */
function payloadTelefono(texto: string, id: string) {
  return { object: "whatsapp_business_account", entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "573239179004", phone_number_id: PH }, contacts: [{ profile: { name: "Jeffrey Agudelo" }, wa_id: TELEFONO }], messages: [{ from: TELEFONO, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }] } }] }] };
}

async function montar(respuestaMeta: (cuerpo: Record<string, unknown>) => Envio) {
  const db = sqliteDatabase();
  const wa = crearWhatsapp({ db, cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-whatsapp-publico", contrato: "# Contrato: Chat" }], numeros: [{ iphone: PH, app: "chat-assistant" }] } });
  await wa.seed();
  const enviados: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const leidos: string[] = [];
  const cola = crearCola(2);
  const gw = crearGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: [],
    cola,
    enviar: (iphone, cuerpo) => {
      enviados.push({ iphone, cuerpo });
      return Promise.resolve(respuestaMeta(cuerpo));
    },
    cortesia: (_iphone, cuerpo) => {
      leidos.push(String(cuerpo["message_id"]));
      return Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false });
    },
    bot: () => Promise.resolve("¡Hola! ¿Cómo estás?"),
  });
  const post = async (cuerpo: unknown) => {
    const crudo = JSON.stringify(cuerpo);
    const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await firmar(crudo, SECRETO) } }));
    return { status: res.status, texto: await res.text() };
  };
  const drenar = () => cola.drenar(2000);
  return { db, wa, gw, post, drenar, enviados, leidos };
}

const OK = (): Envio => ({ ok: true, wamid: "wamid.OUT." + crypto.randomUUID().slice(0, 6), error: null, codigo: null, intentos: 1, reintentable: false });

Deno.test("bsuid: el webhook de un usuario con username se guarda, se responde y no se pierde", async () => {
  const { post, wa, drenar, enviados, leidos, db } = await montar(OK);
  const r = await post(payloadBsuid("Hola", "wamid.BS1"));
  assertEquals([r.status, r.texto], [200, "EVENT_RECEIVED"]);
  const [conv] = await wa.conversaciones();
  assertEquals(conv?.app, "chat-assistant");
  await drenar();
  assertEquals(leidos, ["wamid.BS1"]);
  assertEquals(enviados.length, 1);
  assertEquals(enviados[0]?.cuerpo["recipient"], BSUID);
  assertEquals(enviados[0]?.cuerpo["to"], undefined);
  assertEquals((enviados[0]?.cuerpo["text"] as { body: string }).body, "¡Hola! ¿Cómo estás?");
  const contactos = (await wa.controllers["contactos"]!.query({ where: {}, pageSize: 10 } as never)).map((p: any) => p.toJSON());
  assertEquals(contactos.map((c: any) => [c.waid, c.nombre]), [[BSUID, "Pharanox"]]);
  const entrantes = (await wa.controllers["mensajes"]!.query({ where: { iconversacion: conv!.id, direccion: "entrante" } } as never)).map((p: any) => p.toJSON());
  assertEquals(entrantes.map((m: any) => [m.texto, m.estado]), [["Hola", "recibido"]]);
  await db.destroy();
});

Deno.test("bsuid: con teléfono todo sigue igual (se manda con to, no con recipient)", async () => {
  const { post, drenar, enviados, db } = await montar(OK);
  assertEquals((await post(payloadTelefono("Hola", "wamid.T1"))).status, 200);
  await drenar();
  assertEquals(enviados.length, 1);
  assertEquals(enviados[0]?.cuerpo["to"], TELEFONO);
  assertEquals(enviados[0]?.cuerpo["recipient"], undefined);
  await db.destroy();
});

Deno.test("bsuid: el mismo wamid reenviado por Meta no duplica la respuesta", async () => {
  const { post, drenar, enviados, db } = await montar(OK);
  await post(payloadBsuid("Hola", "wamid.BS2"));
  await post(payloadBsuid("Hola", "wamid.BS2"));
  await drenar();
  assertEquals(enviados.length, 1);
  await db.destroy();
});

Deno.test("bsuid: si Meta rechaza recipient por parámetro, se reintenta con to", async () => {
  const pedidos: Record<string, unknown>[] = [];
  const f = ((_url: string | URL | Request, init?: RequestInit) => {
    const cuerpo = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    pedidos.push(cuerpo);
    if (cuerpo["recipient"] !== undefined) {
      return Promise.resolve(new Response(JSON.stringify({ error: { code: 100, message: "Invalid parameter" } }), { status: 400, headers: { "content-type": "application/json" } }));
    }
    return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: "wamid.OK" }] }), { status: 200, headers: { "content-type": "application/json" } }));
  }) as typeof fetch;
  const enviar = crearEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 2 });
  const r = await enviar(PH, cuerpoTexto(BSUID, "hola"));
  assertEquals([r.ok, r.wamid], [true, "wamid.OK"]);
  assertEquals(pedidos.length, 2);
  assertEquals(pedidos[0]?.["recipient"], BSUID);
  assertEquals(pedidos[1]?.["to"], BSUID);
  assertEquals(pedidos[1]?.["recipient"], undefined);
});
