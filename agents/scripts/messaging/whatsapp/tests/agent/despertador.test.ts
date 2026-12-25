/**
 * EL DESPERTADOR (lo único que queda despierto con cada mensaje de WhatsApp).
 *
 * QUÉ GARANTIZA (de punta a punta, con el SQLite de verdad y dobles de Meta, del `dsh` y del CRM):
 *   - un evento FIRMADO se guarda en la SQLite del bot y abre UNA sesión acotada de `dsh`, que deja
 *     recomendaciones para el asesor en el CRM;
 *   - con la respuesta automática apagada, NUNCA se manda nada al cliente (solo se recomienda);
 *   - un evento con la firma MALA se rechaza (401): ni se guarda ni se recomienda;
 *   - un número sin app que lo atienda no despierta nada (se rechaza).
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sign } from "../../src/gateway/signature.ts";
import { createDespertador } from "../../src/agent/despertador.ts";
import type { AppDef, Dispatch } from "../../src/core/schemas.ts";
import { crmClientFalse, extrasGateway, launcherFalse } from "../gateway/_helpers.ts";

const SECRET = "app-secret-de-prueba";
const PHONE = "1376983168842821";
const SENDER = "573000001001";

/** La respuesta del `dsh`: una recomendación de texto y una acción. */
const RESPUESTA_DSH = JSON.stringify({
  recomendaciones: [
    { tipo: "texto", clave: "respuesta", texto: "¿Cuántas personas son?", motivo: "pregunta por el pedido" },
    { tipo: "accion", clave: "carrito.agregar", texto: "", motivo: "ofrecer el catalogo", datos: { producto: "Tacos de birria", cantidad: "2" } },
  ],
});

function payload(id: string, text: string) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15551833219", phone_number_id: PHONE },
          contacts: [{ profile: { name: "Lucía" }, wa_id: SENDER }],
          messages: [{ from: SENDER, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
        },
      }],
    }],
  };
}

/** La app de prueba (la de RIO GO 24) con su carpeta de documentos. */
async function appDePrueba(dir: string): Promise<AppDef> {
  const carpeta = join(dir, "apps", "riogo24");
  await Deno.mkdir(join(carpeta, "agents"), { recursive: true });
  await Deno.writeTextFile(join(carpeta, "agents", "personalidad.md"), "# Personalidad\nCerkana y breve. Saluda por el nombre.\n");
  await Deno.writeTextFile(join(carpeta, "agents", "catalogo.md"), "# Catalogo\nTacos de birria: 25.000 COP.\n");
  return {
    slug: "riogo24",
    nombre: "RIO GO 24",
    carpeta,
    descripcion: "la app de prueba",
    telefonos: [PHONE],
    perfil: "dsh-whatsapp-minimax",
    personalidad: "cercana y breve",
    capacidades: [],
    idioma: "es",
    autorespuesta: true,
    activo: true,
    duenos: [],
    plantillaFueraVentana: null,
    contrato: "# Contrato: RIO GO 24",
    iapp: "demo",
    api: true,
  };
}

async function montar() {
  const dir = await Deno.makeTempDir({ prefix: "wa-despertador-" });
  const extras = await extrasGateway({ appSecret: SECRET, db: ":memory:" });
  const cfg = { ...extras.cfg, respuestaAutomatica: false, despertadorActivo: true, despertadorTimeoutMs: 2000 };
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "riogo24", nombre: "RIO GO 24", perfil: "dsh-whatsapp-minimax", contrato: "# Contrato: RIO GO 24" }],
      numeros: [{ iphone: PHONE, app: "riogo24" }],
    },
  });
  await wa.seed();
  const apps = [await appDePrueba(dir)];
  const asignacion = createAssignment({ wa, apps, appGenerica: "chat-assistant" });
  const crm = crmClientFalse();
  const launcher = launcherFalse({ "lo que tienes que devolver": RESPUESTA_DSH });
  const despertador = createDespertador({ cfg, launcher, crm, apps, modelo: "minimax-m3" });
  const enviados: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const cola = createQueue(2);
  const gw = createGateway({
    ...extras,
    cfg,
    wa,
    apps,
    cola,
    asignacion,
    despertador,
    enviar: (iphone, cuerpo) => {
      enviados.push({ iphone, cuerpo });
      return Promise.resolve<Dispatch>({ ok: true, wamid: "wamid.SALIDA", error: null, codigo: null, intentos: 1, reintentable: false });
    },
    cortesia: () => Promise.resolve<Dispatch>({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("Hola, soy el bot."),
  });
  const post = async (body: unknown, signature?: string) => {
    const crudo = JSON.stringify(body);
    const res = await gw.fetch(new Request("http://t/webhook", {
      method: "POST",
      body: crudo,
      headers: { "x-hub-signature-256": signature ?? await sign(crudo, SECRET) },
    }));
    return { status: res.status, texto: await res.text() };
  };
  return { dir, db, wa, gw, post, cola, crm, launcher, enviados, limpia: async () => {
    await db.destroy();
    await Deno.remove(dir, { recursive: true });
  } };
}

Deno.test("despertador: un evento firmado se guarda en SQLite y deja la recomendación en el CRM (sin enviar nada)", async () => {
  const m = await montar();
  try {
    const r = await m.post(payload("wamid.1", "¿Cuántos tacos de birria son?"));
    assertEquals([r.status, r.texto], [200, "EVENT_RECEIVED"]);
    await m.cola.drenar(3000);

    // 1) LA SQLITE: el mensaje quedó guardado primero (con su conversación).
    const conversaciones = await m.wa.conversaciones();
    assertEquals(conversaciones.length, 1, "el evento firmado se guarda en la SQLite del bot");
    const turnos = await m.wa.historial(conversaciones[0]!.id);
    assertEquals(turnos.map((t) => t.role), ["user"], "el mensaje entrante está en el historial");
    assertEquals(turnos[0]?.content, "¿Cuántos tacos de birria son?");

    // 2) LA RECOMENDACIÓN: la sesión acotada del `dsh` la dejó en el CRM.
    const llamada = m.crm.llamadas.find((c) => c.datos["ruta"] === "/wpp/recomendaciones");
    assert(llamada, "el CRM recibe las recomendaciones del despertador");
    assertEquals(llamada.datos["metodo"], "POST");
    const cuerpo = llamada.datos["cuerpo"] as { icuenta: string; telefono: string; recomendaciones: { clave: string; tipo: string }[] };
    assertEquals(cuerpo.icuenta, PHONE, "la app se identifica por su número (phone_number_id)");
    assertEquals(cuerpo.telefono, SENDER);
    assertEquals(cuerpo.recomendaciones.map((r) => r.clave), ["respuesta", "carrito.agregar"]);

    // 3) NUNCA SE ENVÍA: con la respuesta automática apagada, al cliente no le sale nada.
    assertEquals(m.enviados.length, 0, "sin automatico no se manda nada al cliente");
  } finally {
    await m.limpia();
  }
});

Deno.test("despertador: un evento con la firma mala se rechaza (ni SQLite ni recomendación)", async () => {
  const m = await montar();
  try {
    const r = await m.post(payload("wamid.2", "hola"), "sha256=" + "0".repeat(64));
    assertEquals(r.status, 401);
    await m.cola.drenar(1000);
    assertEquals((await m.wa.conversaciones()).length, 0, "un evento sin firma no se guarda");
    assertEquals(m.crm.llamadas.filter((c) => c.datos["ruta"] === "/wpp/recomendaciones").length, 0, "ni se recomienda");
    assertEquals(m.enviados.length, 0);
  } finally {
    await m.limpia();
  }
});

Deno.test("despertador: un número sin app que lo atienda no despierta nada", async () => {
  const m = await montar();
  try {
    // el número que no tiene app asignada (el que atiende el asistente genérico)
    const otro = { ...payload("wamid.3", "hola"), entry: [{ id: "waba", changes: [{ field: "messages", value: { messaging_product: "whatsapp", metadata: { phone_number_id: "999" }, contacts: [{ profile: { name: "X" }, wa_id: SENDER }], messages: [{ from: SENDER, id: "wamid.3", timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "hola" } }] } }] }] };
    assertEquals((await m.post(otro)).status, 200);
    await m.cola.drenar(2000);
    assertEquals(m.crm.llamadas.filter((c) => c.datos["ruta"] === "/wpp/recomendaciones").length, 0, "sin app no hay recomendación");
    assertEquals(m.enviados.length, 0);
  } finally {
    await m.limpia();
  }
});
