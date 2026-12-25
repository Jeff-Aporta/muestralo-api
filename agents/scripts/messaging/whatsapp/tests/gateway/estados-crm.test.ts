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
import { pasarEstadosCrm } from "../../src/gateway/estados-crm.ts";
import type { WaEstado } from "../../plugin/whatsapp/schemas.ts";

/** El número de la app de prueba. */
const PH = "1522115044307992";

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
      const texto = await req.text();
      let cuerpo: Record<string, unknown> = {};
      try {
        cuerpo = texto ? JSON.parse(texto) as Record<string, unknown> : {};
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
function webhookEstados(wamid: string, ts: number) {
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
async function guardados(wa: Awaited<ReturnType<typeof montar>>["wa"]): Promise<WaEstado[]> {
  const rows = (await wa.controllers["estados"]!.query({} as never)).map((p: unknown) => (p as { toJSON: () => WaEstado }).toJSON());
  return rows;
}

Deno.test("estados: el bot guarda cada aviso de Meta con su hora", async () => {
  const { wa, db } = await montar();
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    await wa.procesarWebhook(webhookEstados("wamid.E1", ts));
    const avisos = await guardados(wa);
    assertEquals(avisos.map((a) => [a.estado, a.fh]), [
      ["enviado", new Date(ts * 1000).toISOString()],
      ["leido", new Date((ts + 60) * 1000).toISOString()],
    ], "cada aviso queda con la hora que dijo Meta");
    // Un aviso repetido NO crea otra fila.
    await wa.procesarWebhook(webhookEstados("wamid.E1", ts));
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
    await wa.procesarWebhook(webhookEstados("wamid.E2", ts));
    const r = await pasarEstadosCrm({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals(r.entregados, 2, "los dos avisos se entregan");
    assertEquals(crm.recibidas.map((c) => [c["estado"], c["fh"]]), [
      ["enviado", new Date(ts * 1000).toISOString()],
      ["leido", new Date((ts + 60) * 1000).toISOString()],
    ], "el CRM recibe el estado y la hora de cada paso");
    assertEquals(crm.recibidas[0]?.["iexterno"], "wamid.E2", "con el identificador del mensaje");
    assertEquals(crm.recibidas[0]?.["canal"], "whatsapp", "y el canal");
    // Lo entregado no se entrega otra vez.
    const otra = await pasarEstadosCrm({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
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
    await wa.procesarWebhook(webhookEstados("wamid.E3", ts));
    const caida = await pasarEstadosCrm({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals([caida.entregados, caida.pendientes], [0, 2], "con el CRM caido no se entrega nada pero no se pierde ninguno");
    const pendientes = await guardados(wa);
    assert(pendientes.every((a) => !a.entregado), "los avisos siguen pendientes");
    assert(pendientes.every((a) => a.intentos > 0), "se cuenta el intento");
    // EL CRM VOLVE: lo pendiente se entrega (el aviso no se habia perdido).
    caido = false;
    const vuelta = await pasarEstadosCrm({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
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
    await wa.procesarWebhook(webhookEstados("wamid.E4", ts));
    const r = await pasarEstadosCrm({ wa, crmApi: crm.base, canalToken: "tok", log: () => {} });
    assertEquals([r.entregados, r.pendientes], [0, 2], "el CRM no lo reconoce: el aviso queda pendiente");
    assert((await guardados(wa)).every((a) => !a.entregado), "no se da por entregado lo que el CRM no tiene");
  } finally {
    await crm.apagar();
    await db.destroy();
  }
});
