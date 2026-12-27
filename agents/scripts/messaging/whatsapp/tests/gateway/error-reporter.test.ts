/**
 * LOS ERRORES DE FUENTE: los avisos de estado de Meta que el bot NO puede entregar al CRM.
 *
 * Lo que se demuestra es lo OBSERVABLE:
 *   - sin la dirección del CRM el bot avisa UNA vez (no una cada 30 segundos) y no reintenta en bucle;
 *   - con la dirección y el token, un fallo de entrega se reporta al CRM por `POST errores/fuente` con la
 *     clave `puente_bot_sin_token` y el token del canal;
 *   - el bot ya no emite el evento `estados_crm_error` (el que se repitió 815 veces sin que nadie lo viera).
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createErrorReporter, SOURCE_ERROR_KEY, NOTICE_WINDOW_MS } from "../../src/gateway/error-reporter.ts";
import { createQueue } from "../../src/core/queue.ts";
import { sign } from "../../src/gateway/signature.ts";
import { extrasGateway } from "./_helpers.ts";
import type { WaNotice } from "../../plugin/whatsapp/schemas.ts";

/** El número de la app de prueba. */
const PH = "1522115044307992";

/** Una llamada que recibió el CRM DOBLE. */
type Llamada = {
  ruta: string;
  metodo: string;
  authorization: string | null;
  contentType: string | null;
  cuerpo: Record<string, unknown>;
};

/**
 * EL CRM DOBLE: anota cada llamada (con su ruta y sus cabeceras) y responde lo que se le dice.
 * `estadoBot` es lo que contesta a `POST bot/estado` (por defecto: el CRM no puede atenderlo).
 */
async function crmDoble(opciones: { estadoBot?: () => { status: number; cuerpo: Record<string, unknown> } } = {}) {
  const llamadas: Llamada[] = [];
  let avisado: () => void = () => {};
  const llegado = new Promise<void>((r) => {
    avisado = r;
  });
  let apagar = async (): Promise<void> => {};
  let puerto = 0;
  const listo = new Promise<void>((r) => {
    const servidor = Deno.serve({
      hostname: "127.0.0.1",
      port: 0,
      onListen: ({ port }) => {
        puerto = port;
        r();
      },
    }, async (req) => {
      const url = new URL(req.url);
      const texto = await req.text();
      let cuerpo: Record<string, unknown> = {};
      try {
        cuerpo = texto ? JSON.parse(texto) as Record<string, unknown> : {};
      } catch {
        cuerpo = {};
      }
      llamadas.push({
        ruta: url.pathname,
        metodo: req.method,
        authorization: req.headers.get("authorization"),
        contentType: req.headers.get("content-type"),
        cuerpo,
      });
      if (url.pathname.endsWith("/errores/fuente")) {
        avisado();
        return Response.json({ ok: true });
      }
      if (url.pathname.endsWith("/bot/lectura")) return Response.json({ atiende: false });
      const r = opciones.estadoBot?.() ?? { status: 500, cuerpo: { error: "sin linea" } };
      return Response.json(r.cuerpo, { status: r.status });
    });
    apagar = async (): Promise<void> => {
      await servidor.shutdown();
    };
  });
  await listo;
  return { base: `http://127.0.0.1:${puerto}/api`, llamadas, llegado, apagar };
}

/** Monta el plugin del bot sobre una base en memoria, con un número ya sembrado. */
async function montar() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: { apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "p", contrato: "# Contrato" }], numeros: [{ iphone: PH, app: "chat-assistant" }] },
  });
  await wa.seed();
  return { db, wa };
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

/** El gateway del bot con el CRM doble (o sin CRM: `crmApi` vacía). */
async function gatewayCon(over: { crmApi: string; canalToken: string }, wa: Awaited<ReturnType<typeof montar>>["wa"]) {
  const extras = await extrasGateway({ appSecret: "secreto", db: ":memory:", ...over });
  const cola = createQueue(2);
  const gw = createGateway({
    ...extras,
    cfg: { ...extras.cfg, ...over },
    wa,
    apps: [],
    cola,
    enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("Hola."),
  });
  return { gw, cola };
}

/** Lo que el bot escribió en el registro (una línea por evento). */
function capturarRegistro(): { lineas: string[]; eventos: () => string[]; parar: () => void } {
  const lineas: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lineas.push(args.map((a) => String(a)).join(" "));
  };
  return {
    lineas,
    eventos: () => lineas.map((l) => {
      try {
        return (JSON.parse(l) as { evento?: string }).evento ?? "";
      } catch {
        return "";
      }
    }),
    parar: () => {
      console.log = original;
    },
  };
}

/** Espera a que se cumpla una condición (o se acaba el tiempo). */
async function esperar(dentro: () => boolean, ms = 3000): Promise<boolean> {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (dentro()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return dentro();
}

/** Manda el webhook de Meta al gateway (con su firma) y devuelve la respuesta. */
async function mandarWebhook(gw: { fetch: (r: Request) => Promise<Response> }, crudo: string): Promise<Response> {
  return await gw.fetch(
    new Request("http://t/webhook", {
      method: "POST",
      body: crudo,
      headers: { "x-hub-signature-256": await sign(crudo, "secreto") },
    }),
  );
}

Deno.test("fuentes: sin la direccion del CRM el bot avisa UNA vez y no reintenta en bucle", async () => {
  const { wa, db } = await montar();
  // EL REGISTRO SE CAPTURA ANTES DE ARRANCAR EL BOT: al arrancar ya avisa (y ese aviso es el único).
  const registro = capturarRegistro();
  const { gw, cola } = await gatewayCon({ crmApi: "", canalToken: "tok" }, wa);
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    // TRES PASADAS DEL REENVIO (tres webhooks): el bot avisa UNA vez, no una por pasada.
    for (let i = 0; i < 3; i++) {
      const res = await mandarWebhook(gw, JSON.stringify(statusWebhook(`wamid.F${i}`, ts)));
      assertEquals(res.status, 200, "el webhook se acepta");
      await cola.drenar(2000);
    }
    assert(
      await esperar(() => registro.eventos().includes("crm_sin_config")),
      "el bot avisa que falta la configuracion",
    );
    await new Promise((r) => setTimeout(r, 200));
    const avisos = registro.eventos().filter((e) => e === "crm_sin_config");
    assertEquals(avisos.length, 1, "el aviso sale UNA vez (no una por pasada)");
    assert(
      !registro.lineas.some((l) => l.includes("estados_crm_error")),
      "el bot ya no emite el evento que se repitió 815 veces",
    );
    // NO SE PIERDE NADA: los avisos siguen guardados y SIN contar intentos (no hay reintento en bucle).
    const pendientes = await guardados(wa);
    assertEquals(pendientes.length, 6, "los avisos siguen guardados (dos por cada webhook)");
    assert(pendientes.every((a) => !a.entregado), "nadie los dio por entregados");
    assert(pendientes.every((a) => a.intentos === 0), "no se cuentan intentos: el reenvio queda en pausa");
  } finally {
    registro.parar();
    await db.destroy();
  }
});

Deno.test("fuentes: con la direccion y el token, un fallo de entrega se reporta al CRM", async () => {
  const { wa, db } = await montar();
  const crm = await crmDoble();
  const registro = capturarRegistro();
  const { gw, cola } = await gatewayCon({ crmApi: crm.base, canalToken: "tok" }, wa);
  try {
    const ts = Math.floor(Date.now() / 1000) - 120;
    const res = await mandarWebhook(gw, JSON.stringify(statusWebhook("wamid.G1", ts)));
    assertEquals(res.status, 200, "el webhook se acepta");
    await cola.drenar(2000);
    assert(await esperar(() => crm.llamadas.some((c) => c.ruta.endsWith("/errores/fuente"))), "el bot reporta al CRM");
    const reporte = crm.llamadas.find((c) => c.ruta.endsWith("/errores/fuente"));
    assertEquals(reporte?.metodo, "POST", "el reporte es un POST");
    assertEquals(reporte?.ruta, "/api/errores/fuente", "a la puerta de errores del CRM");
    assertEquals(reporte?.authorization, "Bearer tok", "con el token del canal");
    assertEquals(reporte?.contentType, "application/json", "en JSON");
    assertEquals(reporte?.cuerpo["clave"], "puente_bot_sin_token", "con la clave del catalogo de errores");
    const contexto = reporte?.cuerpo["contexto"] as Record<string, string> | undefined;
    assert(typeof contexto?.["motivo"] === "string" && contexto["motivo"].length > 0, "y el motivo del fallo");
    // El bot tambn lo deja en su propio registro (una vez, no en bucle).
    assert(
      registro.eventos().filter((e) => e === "crm_estados_no_entregados").length === 1,
      "el bot avisa del fallo de entrega en su registro",
    );
  } finally {
    registro.parar();
    await crm.apagar();
    await db.destroy();
  }
});

Deno.test("fuentes: el mismo motivo se avisa una vez por ventana", async () => {
  const lineas: string[] = [];
  let reloj = 1_000;
  const reporter = createErrorReporter({
    crmApi: "",
    canalToken: "tok",
    log: (evento) => lineas.push(evento),
    now: () => reloj,
  });
  reporter.missingConfig("missing_channel_token");
  reporter.missingConfig("missing_channel_token");
  reporter.missingConfig("missing_crm_url");
  assertEquals(lineas, ["crm_sin_config", "crm_sin_config"], "cada causa se avisa una vez");
  reloj += NOTICE_WINDOW_MS + 1;
  reporter.missingConfig("missing_channel_token");
  assertEquals(lineas.length, 3, "pasada la ventana, se vuelve a avisar");
});

Deno.test("fuentes: sin token del canal no hay a quien reportar (solo el aviso)", async () => {
  const lineas: string[] = [];
  const reporter = createErrorReporter({ crmApi: "http://crm-falso/api", canalToken: "", log: (e) => lineas.push(e) });
  const reportado = await reporter.report("el CRM respondio 500");
  assertEquals(reportado, false, "sin token del canal no se puede reportar");
  assertEquals(lineas, [], "y no es un fallo nuevo: no sale ninguna línea extra");
});

Deno.test("fuentes: el bot ya no tiene el evento estados_crm_error en su codigo", async () => {
  const fuente = await Deno.readTextFile(new URL("../../src/gateway/gateway.ts", import.meta.url));
  assert(!fuente.includes("estados_crm_error"), "el evento que se repitió 815 veces no está en el código del bot");
  assertEquals(SOURCE_ERROR_KEY, "puente_bot_sin_token", "la clave del reporte es la del catálogo del CRM");
});
