/** `GET /medio`: lo que mando el cliente (foto, nota de voz, documento), para quien tiene la llave del bot. */
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { extrasGateway } from "./_helpers.ts";

const PHONE = "1522115044307992";

Deno.test("medio: entrega el archivo que pide el CRM; sin la llave, con datos raros o si Meta no lo da, lo dice", async () => {
  const extras = await extrasGateway({ db: ":memory:" });
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "p", contrato: "# Contrato" }], numeros: [{ iphone: PHONE, app: "chat-assistant" }] } });
  await wa.seed();
  const asked: string[] = [];
  const gw = createGateway({
    ...extras, wa, apps: [], cola: createQueue(1),
    enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve(""),
    descargarMedio: (iphone, id) => {
      asked.push(`${iphone}/${id}`);
      return Promise.resolve(id === "123456" ? { ok: true, bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg", error: null } : { ok: false, bytes: new Uint8Array(), mime: null, error: "meta 404" });
    },
  });
  const get = (query: string, token = extras.cfg.adminToken): Promise<Response> => gw.fetch(new Request(`http://t/medio?${query}`, { headers: { "x-admin-token": token } }));
  try {
    assertEquals((await get(`phoneId=${PHONE}&id=123456`, "otra")).status, 401);
    assertEquals((await get(`phoneId=${PHONE}&id=../me`)).status, 400, "solo identificadores: nunca otra ruta de Meta");
    assertEquals(asked, []);
    const file = await get(`phoneId=${PHONE}&id=123456`);
    assertEquals([file.status, file.headers.get("content-type"), [...new Uint8Array(await file.arrayBuffer())]], [200, "image/jpeg", [1, 2, 3]]);
    const lost = await get(`phoneId=${PHONE}&id=999999`);
    assertEquals([lost.status, await lost.json()], [502, { error: "meta 404" }]);
  } finally {
    await db.destroy();
  }
});
