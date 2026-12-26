/**
 * EL TRADUCTOR ES EL ÚNICO QUE CONOCE LA FORMA DE META, y lo que guarda el bot viene de él: la hora y el estado de Meta,
 * y el mismo mensaje en el contrato de DER.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { fromFileUrl, join, relative } from "@std/path";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";

const PH = "1522115044307992";
const WAID = "573000001003";
const ISO = "2026-12-24T15:30:00.000Z";
const TS = String(Date.parse(ISO) / 1000);

const RAIZ = fromFileUrl(new URL("../../", import.meta.url));

/** Lo que solo Meta dice: el que lo escriba fuera del traductor está leyendo o armando la forma de Meta. */
const FORMA_DE_META = /messaging_product|button_reply|list_reply|recipient_type|"statuses"|\["statuses"\]|\["changes"\]|\["interactive"\]|\.interactive\b|\.statuses\b|\.changes\b|wa_id|\bpreview_url\b/;

/** Quién puede nombrar la forma de Meta: el traductor, el doble que la juzga y el perfil del negocio (otra API de Meta). */
const PERMITIDOS = new Set([
  "src/gateway/traductor.ts",
  "src/gateway/meta-doble.ts",
  "src/gateway/business-profile.ts",
  "src/gateway/bsuid.ts",
  // La migración lee la base VIEJA del bot, cuyo contacto se llama `wa_id` (no es el webhook de Meta).
  "src/core/migrate.ts",
]);

/** Los .ts de una carpeta, a cualquier profundidad. */
async function archivosTs(dir: string): Promise<string[]> {
  const salida: string[] = [];
  for await (const e of Deno.readDir(dir)) {
    const ruta = join(dir, e.name);
    if (e.isDirectory) salida.push(...await archivosTs(ruta));
    else if (e.name.endsWith(".ts")) salida.push(ruta);
  }
  return salida;
}

Deno.test("el traductor es el único módulo del bot que nombra la forma de Meta", async () => {
  const ofensores: string[] = [];
  for (const carpeta of ["src", "plugin"]) {
    for (const ruta of await archivosTs(join(RAIZ, carpeta))) {
      const rel = relative(RAIZ, ruta).replaceAll("\\", "/");
      if (PERMITIDOS.has(rel)) continue;
      const lineas = (await Deno.readTextFile(ruta)).split(/\r?\n/);
      lineas.forEach((l, i) => {
        // Los comentarios pueden explicarlo; el código, no.
        if (/^\s*(\/\/|\*|\/\*)/.test(l)) return;
        if (FORMA_DE_META.test(l)) ofensores.push(`${rel}:${i + 1}: ${l.trim().slice(0, 100)}`);
      });
    }
  }
  assertEquals(ofensores, []);
});

async function montar() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "demo", nombre: "Demo", perfil: "dsh-whatsapp-publico", contrato: "# C" }], numeros: [{ iphone: PH, app: "demo" }] } });
  await wa.seed();
  return { db, wa };
}

const webhook = (messages: unknown[], statuses: unknown[] = []) => ({
  entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: PH, display_phone_number: "15550000002" }, contacts: [{ wa_id: WAID, profile: { name: "Ana" } }], messages, statuses } }] }],
});

Deno.test("el plugin guarda la hora que registró Meta y entrega el mensaje de DER del entrante", async () => {
  const { db, wa } = await montar();
  const r = await wa.procesarWebhook(webhook([
    { from: WAID, id: "wamid.IMG", type: "image", timestamp: TS, image: { id: "9990001", mime_type: "image/jpeg", caption: "Mi pedido" } },
  ]));
  const e = r.nuevos[0]!;
  // La hora del mensaje es la de Meta, no la de llegada.
  assertEquals(e.mensaje.fhcre, ISO);
  assertEquals([e.mensaje.tipo, e.mensaje.texto], ["image", "Mi pedido"]);
  // Y el mismo mensaje en el contrato de DER, validado.
  assertEquals(e.derError, null);
  assertEquals([e.der?.tipo, e.der?.fhenvio, e.der?.archivos[0]?.iarchivo, e.der?.archivos[0]?.pie, e.der?.id], ["imagen", ISO, "9990001", "Mi pedido", e.mensaje.id]);
  await db.destroy();
});

Deno.test("el plugin: un mensaje de un tipo que no conocemos se guarda crudo y no rompe", async () => {
  const { db, wa } = await montar();
  const crudo = { from: WAID, id: "wamid.RARO", type: "order", timestamp: TS, order: { catalog_id: "cat-1" } };
  const r = await wa.procesarWebhook(webhook([crudo]));
  assertEquals([r.entrantes, r.nuevos.length], [1, 1]);
  assertEquals([r.nuevos[0]!.mensaje.tipo, r.nuevos[0]!.mensaje.texto, r.nuevos[0]!.mensaje.jpayload], ["order", null, crudo]);
  await db.destroy();
});

Deno.test("el plugin: el estado y su hora son los que dijo Meta, y un estado desconocido no es un fallo", async () => {
  const { db, wa } = await montar();
  const e = await wa.registrarEntrante({ iphone: PH, waid: WAID, wamid: "wamid.IN", texto: "hola" });
  const saliente = await wa.guardarSaliente({ iconversacion: e.conversacion.id, texto: "hola Ana", wamid: "wamid.OUT", estado: "enviado" });
  assertEquals(saliente.estado, "enviado");
  await wa.procesarWebhook(webhook([], [{ id: "wamid.OUT", status: "read", timestamp: TS, recipient_id: WAID }]));
  const leido = (await wa.controllers["mensajes"]!.query({ where: { wamid: "wamid.OUT" } } as never)).map((p: any) => p.toJSON())[0];
  assertEquals([leido.estado, leido.fhestado], ["leido", ISO]);
  const avisos = await wa.pendingNotices();
  assertEquals(avisos.map((a) => [a.estado, a.fh]), [["leido", ISO]]);
  // Un estado que Meta estrene (deleted) no baja un mensaje a fallido ni se le cuenta al CRM.
  await wa.guardarSaliente({ iconversacion: e.conversacion.id, texto: "otro", wamid: "wamid.OUT2", estado: "enviado" });
  await wa.procesarWebhook(webhook([], [{ id: "wamid.OUT2", status: "deleted", timestamp: String(Number(TS) + 5) }]));
  const despues = (await wa.controllers["mensajes"]!.query({ where: { wamid: "wamid.OUT2" } } as never)).map((p: any) => p.toJSON())[0];
  assertEquals(despues.estado, "enviado");
  assertNotEquals(despues.estado, "fallido");
  assertEquals((await wa.pendingNotices()).length, 1);
  await db.destroy();
});
