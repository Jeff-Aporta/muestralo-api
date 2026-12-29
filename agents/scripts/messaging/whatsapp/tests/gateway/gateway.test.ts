/**
 * El gateway de punta a punta con dobles de Meta y del bot (DER real en SQLite de memoria): verificación, firma,
 * 200 inmediato con la fila guardada, respuesta en segundo plano con el perfil y el contrato de la app, reintentos
 * de Meta sin doble respuesta, número → app, envío bloqueado por Meta registrado como error, y rutas de admin.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sign } from "../../src/gateway/signature.ts";
import type { Config } from "../../src/core/schemas.ts";
import { extrasGateway } from "./_helpers.ts";
import type { Dispatch } from "../../src/core/schemas.ts";

const SECRET = "app-secret-de-prueba";
const PH1 = "1522115044307992";
const PH2 = "2222";
const PH3 = "3333";

const EXTRAS = await extrasGateway({ appSecret: SECRET, db: ":memory:" });
const CFG: Config = EXTRAS.cfg;

function payload(phone: string, from: string, id: string, text: string) {
  return { object: "whatsapp_business_account", entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { display_phone_number: "15551833219", phone_number_id: phone }, contacts: [{ profile: { name: "Jeff" }, wa_id: from }], messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }] } }] }] };
}

async function montar(responseMeta: (body: Record<string, unknown>) => Dispatch, cfg: Config = CFG) {
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-chat-assistant", contrato: "# Contrato: Chat" }, { slug: "peon", nombre: "Peón", bautorespuesta: false }], numeros: [{ iphone: PH1, app: "chat-assistant" }, { iphone: PH2, app: "peon" }] } });
  await wa.seed();
  // LA TABLA DE ASIGNACIÓN (como el proceso de verdad): la app que atiende cada número sale de ella.
  const asignacion = createAssignment({ wa, apps: [], appGenerica: "chat-assistant" });
  const sent: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const reads: string[] = [];
  const botOrders: { perfil: string; prompt: string }[] = [];
  const queue = createQueue(2);
  const gw = createGateway({
    ...EXTRAS,
    cfg,
    wa,
    apps: [],
    cola: queue,
    asignacion,
    enviar: (iphone, body) => {
      sent.push({ iphone, cuerpo: body });
      return Promise.resolve(responseMeta(body));
    },
    cortesia: (_iphone, body) => {
      reads.push(String(body["message_id"]));
      return Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false });
    },
    bot: (profile, prompt) => {
      botOrders.push({ perfil: profile, prompt });
      return Promise.resolve("Hola, soy el bot.");
    },
  });
  const post = async (body: unknown, signature?: string) => {
    const crudo = JSON.stringify(body);
    const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": signature ?? await sign(crudo, SECRET) } }));
    return { status: res.status, texto: await res.text() };
  };
  const drenar = () => queue.drenar(2000);
  return { db, wa, gw, post, drenar, enviados: sent, leidos: reads, pedidosBot: botOrders };
}

const OK = (): Dispatch => ({ ok: true, wamid: `wamid.OUT.${crypto.randomUUID().slice(0, 6)}`, error: null, codigo: null, intentos: 1, reintentable: false });
const BLOCKED = (): Dispatch => ({ ok: false, wamid: null, error: "131042 Business eligibility payment issue", codigo: 131042, intentos: 1, reintentable: false });

Deno.test("gateway: GET /webhook devuelve el challenge solo con el verify token correcto", async () => {
  const { gw, db } = await montar(OK);
  const ok = await gw.fetch(new Request("http://t/webhook?hub.mode=subscribe&hub.verify_token=vt&hub.challenge=123"));
  assertEquals([ok.status, await ok.text()], [200, "123"]);
  const mal = await gw.fetch(new Request("http://t/webhook?hub.mode=subscribe&hub.verify_token=x&hub.challenge=123"));
  assertEquals(mal.status, 403);
  await db.destroy();
});

Deno.test("gateway: sin firma válida es 401 y no se guarda nada", async () => {
  const { post, wa, db } = await montar(OK);
  assertEquals((await post(payload(PH1, "573100000000", "wamid.F", "hola"), "sha256=" + "0".repeat(64))).status, 401);
  assertEquals((await wa.conversaciones()).length, 0);
  await db.destroy();
});

Deno.test("gateway: POST firmado guarda, contesta 200 y responde en 2.º plano con el perfil y el contrato de la app", async () => {
  const { post, wa, drenar, enviados: sent, leidos: reads, pedidosBot: botOrders, db } = await montar(OK);
  const r = await post(payload(PH1, "573100000000", "wamid.A", "hola"));
  assertEquals([r.status, r.texto], [200, "EVENT_RECEIVED"]);
  const [conv] = await wa.conversaciones();
  assertEquals(conv?.app, "chat-assistant");
  await drenar();
  assertEquals(botOrders.length, 1);
  assertEquals(botOrders[0]?.perfil, "dsh-chat-assistant");
  assert(botOrders[0]?.prompt.startsWith("# Contrato: Chat"));
  assertEquals(reads, ["wamid.A"]);
  assertEquals(sent.length, 1);
  assertEquals((sent[0]?.cuerpo["text"] as { body: string }).body, "Hola, soy el bot.");
  assertEquals((sent[0]?.cuerpo["context"] as { message_id: string }).message_id, "wamid.A");
  assertEquals((await wa.historial(conv!.id)).map((t) => t.role), ["user", "assistant"]);
  await db.destroy();
});

Deno.test("gateway: un reintento de Meta (mismo wamid) no pide otra respuesta", async () => {
  const { post, drenar, pedidosBot: botOrders, db } = await montar(OK);
  await post(payload(PH1, "573100000000", "wamid.R", "hola"));
  await post(payload(PH1, "573100000000", "wamid.R", "hola"));
  await drenar();
  assertEquals(botOrders.length, 1);
  await db.destroy();
});

Deno.test("gateway: una app con autorespuesta apagada guarda el mensaje pero no responde", async () => {
  const { post, wa, drenar, pedidosBot: botOrders, db } = await montar(OK);
  await post(payload(PH2, "573100000000", "wamid.P", "despacho"));
  await drenar();
  assertEquals(botOrders.length, 0, "una app apagada no contesta");
  assertEquals((await wa.conversaciones()).map((c) => c.app), ["peon"], "el mensaje queda guardado");
  await db.destroy();
});

Deno.test("gateway: Meta bloquea el envío (131042) → saliente fallido con el error, el proceso sigue", async () => {
  const { post, wa, drenar, db, gw } = await montar(BLOCKED);
  assertEquals((await post(payload(PH1, "573100000000", "wamid.B", "hola"))).status, 200);
  await drenar();
  const [conv] = await wa.conversaciones();
  const rows = (await wa.controllers["mensajes"]!.query({ where: { iconversacion: conv!.id, direccion: "saliente" } } as never)).map((p: any) => p.toJSON());
  assertEquals(rows.map((f: any) => [f.estado, String(f.error).slice(0, 6)]), [["fallido", "131042"]]);
  assertEquals((await gw.fetch(new Request("http://t/salud"))).status, 200);
  await db.destroy();
});

/**
 * El gateway con una app de NEGOCIO (con iapp): es la que puede cobrar, así que es la que manda el QR.
 * El subidor de medios es un doble: anota la subida y devuelve un `media_id`.
 */
async function montarBusiness() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato: la app de ejemplo" }],
      numeros: [{ iphone: PH3, app: "demo" }],
    },
  });
  await wa.seed();
  const appBusiness = {
    slug: "demo",
    nombre: "App de ejemplo",
    descripcion: "",
    telefonos: [PH3],
    perfil: "dsh-whatsapp-publico",
    personalidad: "",
    carpeta: "",
    capacidades: [],
    idioma: "es",
    autorespuesta: true,
    activo: true,
    duenos: [],
    plantillaFueraVentana: null,
    contrato: "# Contrato: la app de ejemplo",
    iapp: "demo",
    api: true,
  };
  const asignacion = createAssignment({ wa, apps: [appBusiness], appGenerica: "chat-assistant" });
  const sent: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const subidas: { iphone: string; bytes: number; mime: string }[] = [];
  const queue = createQueue(2);
  const gw = createGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: [appBusiness],
    cola: queue,
    asignacion,
    enviar: (iphone, body) => {
      sent.push({ iphone, cuerpo: body });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("Hola, soy el bot."),
    subirMedio: (iphone, bytes, mime) => {
      subidas.push({ iphone, bytes: bytes.length, mime });
      return Promise.resolve({ ok: true, id: "MEDIA-QR-1", error: null });
    },
  });
  const post = async (body: unknown) => {
    const crudo = JSON.stringify(body);
    const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo, SECRET) } }));
    return { status: res.status, texto: await res.text() };
  };
  return { db, wa, gw, post, cola: queue, enviados: sent, subidas, drenar: () => queue.drenar(2000) };
}

Deno.test("gateway: el QR del cobro se manda como imagen (subido a Meta con su media_id)", async () => {
  const { post, drenar, enviados: sent, subidas, db } = await montarBusiness();
  await post(payload(PH3, "573100000000", "wamid.Q", "quiero pagar mi pedido PED-12345"));
  await drenar();
  assertEquals(subidas.length, 1, "el QR se sube a Meta");
  assertEquals(subidas[0]?.mime, "image/png");
  assert((subidas[0]?.bytes ?? 0) > 100, "suben los bytes del PNG");
  const text = sent.find((e) => e.cuerpo["type"] === "text");
  assert(text, "primero sale el texto con el link");
  const image = sent.find((e) => e.cuerpo["type"] === "image");
  assert(image, "detrás sale la imagen del QR");
  assertEquals((image!.cuerpo["image"] as { id: string }).id, "MEDIA-QR-1", "el mensaje lleva el media_id");
  assertEquals(sent.length, 2, "solo el texto y la imagen");
  await db.destroy();
});

Deno.test("gateway: /enviar acepta la peticion multimedia (el archivo viaja por bytes)", async () => {
  const { gw, post, drenar, enviados: sent, db } = await montarBusiness();
  // El cliente escribe primero: así hay ventana de 24 h (fuera de ella solo se pueden mandar plantillas).
  await post(payload(PH3, "573100000000", "wamid.W", "hola"));
  await drenar();
  const res = await gw.fetch(
    new Request("http://t/enviar", {
      method: "POST",
      headers: { "x-admin-token": "adm" },
      body: JSON.stringify({
        para: "573100000000",
        phoneId: PH3,
        peticion: { tipo: "imagen", contenido: "data:image/png;base64,iVBORw0KGgo=", pie: "QR del pago" },
      }),
    }),
  );
  assertEquals(res.status, 200, "el CRM puede entregar archivos por el mismo /enviar");
  const image = sent.find((e) => e.cuerpo["type"] === "image");
  assert(image, "sale el mensaje de imagen");
  await db.destroy();
});

Deno.test("gateway: si Meta acepto el mensaje, un fallo al guardarlo no lo da por perdido", async () => {
  const { gw, post, drenar, db, wa } = await montar(OK);
  await post(payload(PH1, "573100000000", "wamid.L", "hola"));
  await drenar();
  wa.guardarSaliente = () => Promise.reject(new Error("database is locked"));
  const res = await gw.fetch(new Request("http://t/enviar", { method: "POST", headers: { "x-admin-token": "adm" }, body: JSON.stringify({ para: "573100000000", phoneId: PH1, texto: "ya va" }) }));
  const out = await res.json();
  assertEquals([res.status, out.ok], [200, true]);
  await db.destroy();
});

Deno.test("gateway: «Entrar» no lo contesta el bot en un numero que atiende el CRM; en otro, es un mensaje mas", async () => {
  for (const [atiende, answered] of [[true, 1], [false, 4]] as const) {
    const crm = Deno.serve({ port: 0, onListen: () => {} }, () => Response.json({ atiende }));
    const { post, drenar, pedidosBot: botOrders, wa, db } = await montar(OK, { ...CFG, crmApi: `http://127.0.0.1:${crm.addr.port}`, canalToken: "de-prueba" });
    // Cada uno desde su telefono, para que la cola no los junte. El ultimo solo se parece: siempre se contesta.
    for (const [i, text] of ["Entrar", "entrar abcd2345.", "Entrar ABCDE23456", "Entrar a la tienda"].entries()) await post(payload(PH1, `57310000001${i}`, `wamid.E${i}`, text));
    await drenar();
    assertEquals(botOrders.length, answered, `atiende: ${atiende}`);
    assertEquals((await wa.conversaciones()).length, 4, "el mensaje se guarda igual: el puente se lo lleva al CRM");
    await crm.shutdown();
    await db.destroy();
  }
});

Deno.test("gateway: un envio reservado sale entero y no se guarda su texto", async () => {
  const { gw, post, drenar, enviados: sent, wa, db } = await montar(OK);
  await post(payload(PH1, "573100000000", "wamid.S", "hola"));
  await drenar();
  const dispatch = (body: Record<string, unknown>) => gw.fetch(new Request("http://t/enviar", { method: "POST", headers: { "x-admin-token": "adm" }, body: JSON.stringify({ para: "573100000000", phoneId: PH1, reservado: true, ...body }) }));
  assertEquals((await dispatch({ peticion: { tipo: "texto", texto: "Tu código es 246810" } })).status, 200);
  assert(JSON.stringify(sent.at(-1)?.cuerpo).includes("246810"), "a la persona le llega el codigo");
  const [conv] = await wa.conversaciones();
  const rows = (await wa.controllers["mensajes"]!.query({ where: { iconversacion: conv!.id } } as never)).map((p: any) => p.toJSON());
  assert(!JSON.stringify(rows).includes("246810"), "el codigo no queda en la base");
  assert(rows.some((r: any) => r.texto === "mensaje reservado"));
  assertEquals((await dispatch({ texto: "Tu código es 135791" })).status, 400, "por el otro camino se guardaria: se rechaza");
  await db.destroy();
});

Deno.test("gateway: /enviar y /apps piden x-admin-token; fuera de ventana un texto es 409", async () => {
  const { gw, db } = await montar(OK);
  assertEquals((await gw.fetch(new Request("http://t/enviar", { method: "POST", body: "{}" }))).status, 401);
  assertEquals((await gw.fetch(new Request("http://t/apps"))).status, 401);
  const r = await gw.fetch(new Request("http://t/enviar", { method: "POST", headers: { "x-admin-token": "adm" }, body: JSON.stringify({ para: "573100000001", texto: "hola", app: "chat-assistant" }) }));
  assertEquals(r.status, 409);
  const s = await (await gw.fetch(new Request("http://t/salud"))).json();
  assertEquals([s.ok, s.numeros, s.firma], [true, 2, true]);
  await db.destroy();
});
