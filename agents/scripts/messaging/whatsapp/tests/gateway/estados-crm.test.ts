/**
 * LOS AVISOS DE ESTADO DE META: el bot los guarda (uno por aviso, con su hora) y se los entrega al CRM.
 *
 * Lo que se demuestra es lo OBSERVABLE:
 *   - cada aviso de Meta (sent, delivered, read) queda guardado con la hora que dijo Meta;
 *   - el aviso llega al CRM por `POST bot/estado` con su hora (no con la de llegada);
 *   - con el CRM caido el aviso NO se pierde: se reintenta y, cuando el CRM vuelve, se entrega;
 *   - un aviso repetido no se entrega dos veces.
 *
 *   deno task test:messaging
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { forwardNotices, INTENTOS_MAXIMOS } from "../../src/gateway/estados-crm.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createQueue } from "../../src/core/queue.ts";
import { sign } from "../../src/gateway/signature.ts";
import { extrasGateway } from "./_helpers.ts";
import type { WaNotice } from "../../plugin/whatsapp/schemas.ts";

/** El número de la app de prueba. */
const PH = "1522115044307992";
/** Otro numero de la misma app (para el caso en que el CRM no lo atiende). */
const PH2 = "3333";

/** Monta el plugin sobre una base en memoria, con un número ya sembrado. */
async function montar() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "demo", nombre: "Demo" }], numeros: [{ iphone: PH, app: "demo" }] } });
  await wa.seed();
  return { db, wa };
}

/** Un CRM DOBLE: anota lo que le mandan y responde lo que se le dice. */
async function crmDoble(respuesta: (cuerpo: Record<string, unknown>) => { status: number; cuerpo: Record<string, unknown> }) {
  const recibidas: Record<string, unknown>[] = [];
  let puerto = 0;
  let apagar = async (): Promise<void> => {};
  const listo = new Promise<void>((r) => {
    const servidor = Deno.serve({
      hostname: "127.0.0.1",
      port: 0,
      onListen: ({ port }) => {
        puerto = port;
        r();
      },
    }, async (req) => {
      const text = await req.text();
      let cuerpo: Record<string, unknown> = {};
      try {
        cuerpo = text ? JSON.parse(text) as Record<string, unknown> : {};
      } catch {
        cuerpo = {};
      }
      recibidas.push(cuerpo);
      const r = respuesta(cuerpo);
      return Response.json(r.cuerpo, { status: r.status });
    });
    apagar = async (): Promise<void> => {
      await servidor.shutdown();
    };
  });
  await listo;
  return { base: `http://127.0.0.1:${puerto}/api`, recibidas, apagar };
}

/** El webhook de Meta con dos avisos de estado (el «sent» y el «read» del mismo mensaje). */
function statusWebhook(wamid: string, ts: number) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15551833219", phone_number_id: PH },
          statuses: [
            { id: wamid, status: "sent", timestamp: String(ts) },
            { id: wamid, status: "read", timestamp: String(ts + 60) },
          ],
        },
      }],
    }],
  };
}

/** Los avisos guardados (los que el bot tiene pendientes de entregar). */
async function guardados(wa: Awaited<ReturnType<typeof montar>>["wa"]): Promise<WaNotice[]> {
  const rows = (await wa.controllers["estados"]!.query({} as never)).map((p: unknown) => (p as { toJSON: () => WaNotice }).toJSON());
  return rows.sort((a, b) => String(a.fh).localeCompare(String(b.fh)));
}

/** Espera a que un aviso pueda volver a intentarse (la espera del reintento). */
async function esperarReintento(): Promise<void> {
  await new Promise((r) => setTimeout(r, 1100));
}

Deno.test("estados: el bot guarda cada aviso de Meta con su hora", async () => {
  const { wa, db } = await montar();
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    await wa.procesarWebhook(statusWebhook("wamid.E1", ts));
    const avisos = await guardados(wa);
    assertEquals(avisos.map((a) => [a.estado, a.fh]), [
      ["enviado", new Date(ts * 1000).toISOString()],
      ["leido", new Date((ts + 60) * 1000).toISOString()],
    ], "cada aviso queda con la hora que dijo Meta");
    // Un aviso repetido NO crea otra fila.
    await wa.procesarWebhook(statusWebhook("wamid.E1", ts));
    assertEquals((await guardados(wa)).length, 2, "el mismo aviso no se guarda dos veces");
  } finally {
    await db.destroy();
  }
});

Deno.test("estados: el aviso llega al CRM con su hora", async () => {
  const { wa, db } = await montar();
  const crm = await crmDoble(() => ({ status: 200, cuerpo: { ok: true } }));
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    await wa.procesarWebhook(statusWebhook("wamid.E2", ts));
    const r = await forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals(r.entregados, 2, "los dos avisos se entregan");
    assertEquals(crm.recibidas.map((c) => [c["estado"], c["fh"]]), [
      ["enviado", new Date(ts * 1000).toISOString()],
      ["leido", new Date((ts + 60) * 1000).toISOString()],
    ], "el CRM recibe el estado y la hora de cada paso");
    assertEquals(crm.recibidas[0]?.["iexterno"], "wamid.E2", "con el identificador del mensaje");
    assertEquals(crm.recibidas[0]?.["canal"], "whatsapp", "y el canal");
    // Lo entregado no se entrega otra vez.
    const otra = await forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals([otra.entregados, crm.recibidas.length], [0, 2], "un aviso repetido no se entrega dos veces");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});

Deno.test("estados: con el CRM caido el aviso no se pierde (se reintenta)", async () => {
  const { wa, db } = await montar();
  let caido = true;
  const crm = await crmDoble(() => (caido ? { status: 500, cuerpo: { error: "sin linea" } } : { status: 200, cuerpo: { ok: true } }));
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    await wa.procesarWebhook(statusWebhook("wamid.E3", ts));
    const caida = await forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals([caida.entregados, caida.pendientes], [0, 2], "con el CRM caido no se entrega nada pero no se pierde ninguno");
    const pendientes = await guardados(wa);
    assert(pendientes.every((a) => !a.entregado), "los avisos siguen pendientes");
    assert(pendientes.every((a) => a.intentos > 0), "se cuenta el intento");
    // EL CRM VOLVE: lo pendiente se entrega (el aviso no se habia perdido).
    caido = false;
    await esperarReintento();
    const vuelta = await forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals(vuelta.entregados, 2, "al volver el CRM, los avisos pendientes se entregan");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});

Deno.test("estados: un aviso que el CRM no reconoce se reintenta (no se pierde)", async () => {
  const { wa, db } = await montar();
  const crm = await crmDoble(() => ({ status: 200, cuerpo: { ok: false, motivo: "No hay ningun mensaje saliente con ese identificador" } }));
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    await wa.procesarWebhook(statusWebhook("wamid.E4", ts));
    const r = await forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals([r.entregados, r.pendientes], [0, 2], "el CRM no lo reconoce: el aviso queda pendiente");
    assert((await guardados(wa)).every((a) => !a.entregado), "no se da por entregado lo que el CRM no tiene");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});


/** El webhook de Meta con un mensaje entrante (el que el bot marca como leido si le toca). */
function webhookEntrante(wamid: string, phone = PH) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15551833219", phone_number_id: phone },
          contacts: [{ profile: { name: "Jeff" }, wa_id: "573001234567" }],
          messages: [{ from: "573001234567", id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "hola" } }],
        },
      }],
    }],
  };
}

/**
 * EL VISTO: el bot NO marca leido al recibir cuando el CRM atiende ese numero (quien lo marca es el CRM, cuando
 * un asesor tiene el chat delante). Sin CRM, el bot se comporta como antes.
 */
Deno.test("estados: el bot no marca leido al recibir cuando el CRM atiende el numero", async () => {
  const extras = await extrasGateway({ appSecret: "secreto", db: ":memory:" });
  const db = sqliteDatabase();
  const wa = createWhatsapp({ db, cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "p", contrato: "# Contrato" }], numeros: [{ iphone: PH, app: "chat-assistant" }, { iphone: PH2, app: "chat-assistant" }] } });
  await wa.seed();
  let attends = true;
  const crm = await crmDoble((cuerpo) => (String(cuerpo["canal"] ?? "") === "whatsapp" ? { status: 200, cuerpo: { atiende: attends, confirmar: true } } : { status: 404, cuerpo: {} }));
  const reads: string[] = [];
  const queue = createQueue(2);
  const gw = createGateway({
    ...extras,
    cfg: { ...extras.cfg, crmApi: crm.base, canalToken: "tok" },
    wa,
    apps: [],
    cola: queue,
    enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: (_iphone, body) => {
      reads.push(String(body["message_id"]));
      return Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false });
    },
    bot: () => Promise.resolve("Hola."),
  });
  try {
    const crudo = JSON.stringify(webhookEntrante("wamid.V1"));
    const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo, "secreto") } }));
    assertEquals(res.status, 200, "el webhook se acepta");
    await queue.drenar(2000);
    assertEquals(reads, [], "con el CRM atendiendo, el bot NO marca leido al recibir");
    // SIN CRM (o con un numero que el CRM no atiende): el bot se comporta como antes.
    attends = false;
    const crudo2 = JSON.stringify(webhookEntrante("wamid.V2", PH2));
    await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo2, headers: { "x-hub-signature-256": await sign(crudo2, "secreto") } }));
    await queue.drenar(2000);
    assertEquals(reads, ["wamid.V2"], "sin CRM, el bot marca leido al recibir (como antes)");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});

/** Adelanta el reloj de los avisos: su espera ya paso. */
async function sinEspera(wa: Awaited<ReturnType<typeof montar>>["wa"]): Promise<void> {
  for (const a of await guardados(wa)) if (!a.entregado) await wa.markNotice(a.id, false, a.intentos, new Date(0).toISOString());
}

Deno.test("estados: con el CRM caido muchas horas no se descarta ninguno; el que no reconoce nunca, si", async () => {
  const { wa, db } = await montar();
  let modo: "caido" | "noReconoce" | "bien" = "caido";
  const crm = await crmDoble(() => modo === "caido" ? { status: 503, cuerpo: {} } : { status: 200, cuerpo: { ok: modo === "bien" } });
  const pasada = () => forwardNotices({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
  try {
    await wa.procesarWebhook(statusWebhook("wamid.E5", Math.floor(Date.now() / 1000) - 120));
    for (let i = 0; i < INTENTOS_MAXIMOS + 3; i++) {
      await pasada();
      await sinEspera(wa);
    }
    assert((await guardados(wa)).every((a) => !a.entregado), "con el CRM caido no se da por perdido ninguno");
    modo = "bien";
    assertEquals((await pasada()).entregados, 2, "al volver el CRM se entregan todos");
    modo = "noReconoce";
    await wa.procesarWebhook(statusWebhook("wamid.E6", Math.floor(Date.now() / 1000) - 60));
    for (let i = 0; i < INTENTOS_MAXIMOS; i++) {
      await sinEspera(wa);
      await pasada();
    }
    const antes = crm.recibidas.length;
    await sinEspera(wa);
    await pasada();
    assertEquals(crm.recibidas.length, antes, "lo que el CRM no reconoce nunca no se reintenta para siempre");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});

Deno.test("estados: los avisos que esperan no tapan a los nuevos y un estado desconocido no es un fallo", async () => {
  const { wa, db } = await montar();
  try {
    const luego = new Date(Date.now() + 3_600_000).toISOString();
    for (let i = 0; i < 6; i++) {
      const a = await wa.registerNotice({ wamid: `wamid.W${i}`, estado: "enviado", fh: new Date(i).toISOString(), iphone: PH });
      await wa.markNotice(a.id, false, 5, luego);
    }
    await wa.registerNotice({ wamid: "wamid.NUEVO", estado: "enviado", iphone: PH });
    assertEquals((await wa.pendingNotices(5)).map((a) => a.wamid), ["wamid.NUEVO"], "sale el que ya puede salir");
    const raro = statusWebhook("wamid.RARO", Math.floor(Date.now() / 1000));
    for (const s of raro.entry[0]!.changes[0]!.value.statuses) s.status = "deleted";
    await wa.procesarWebhook(raro);
    assertEquals((await guardados(wa)).filter((a) => a.wamid === "wamid.RARO").length, 0, "un estado que no conocemos no se cuenta como fallido");
  } finally {
    await db.destroy();
  }
});

Deno.test("estados: si Meta no acepta el visto, el bot lo dice (el CRM no lo da por hecho)", async () => {
  const extras = await extrasGateway({ appSecret: "secreto", db: ":memory:" });
  const { wa, db } = await montar();
  let ok = false;
  const reply = () => Promise.resolve({ ok, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false });
  const gw = createGateway({ ...extras, wa, apps: [], cola: createQueue(1), enviar: reply, cortesia: reply, bot: () => Promise.resolve("Hola.") });
  const pedir = () => gw.fetch(new Request("http://t/leido", { method: "POST", headers: { "x-admin-token": extras.cfg.adminToken }, body: JSON.stringify({ phoneId: PH, wamid: "wamid.V9" }) }));
  try {
    assertEquals((await pedir()).status, 502, "Meta lo rechazo");
    ok = true;
    assertEquals((await pedir()).status, 200, "Meta lo acepto");
  } finally {
    await db.destroy();
  }
});
