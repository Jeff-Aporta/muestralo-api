/**
 * PAGOS (W-1, W-2) Y AISLAMIENTO DEL NÚMERO (W-4).
 *
 * - El COBRO SUELTO (el que no tiene pedido) queda en seguimiento y, cuando la pasarela lo aprueba o lo
 *   rechaza, se avisa al pagador con el comprobante que da la API (el bot no compone la factura).
 * - El bot NUNCA sale por el número de otra empresa: si el `iapp` no existe, no se manda nada.
 *
 * NADA DE RED REAL: api-crm y la pasarela son dobles y el envío a Meta es un doble que anota.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createEnrutador } from "../../src/agent/router.ts";
import { createClientsStorage } from "../../src/clients/clients.ts";
import { createQueueErrors } from "../../src/core/errors.ts";
import { createStorageOtp } from "../../src/clients/otp.ts";
import { createPending } from "../../src/core/pending.ts";
import { createAttemptsRegistry } from "../../src/core/attempts.ts";
import { createTracking } from "../../src/payments/tracking.ts";
import { reviewTracking } from "../../src/payments/tracking.ts";
import { esPaymentFinal, mismoPayment, normalizaState } from "../../src/payments/payment-states.ts";
import { loadRegistry } from "../../src/gateway/branches.ts";
import { guardianFalse, crmClientFalse } from "../gateway/_helpers.ts";
import { acortadorFalse } from "../gateway/_helpers.ts";
import { classifierFalse } from "../gateway/_helpers.ts";
import { configOfTest } from "../gateway/_helpers.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import { launcherFalse } from "../gateway/_helpers.ts";
import type { AppDef } from "../../src/core/schemas.ts";
import type { CtxRama } from "../../src/agent/router.ts";
import type { Dispatch } from "../../src/core/schemas.ts";
import type { NoticeOptions } from "../../src/core/schemas.ts";
import type { Tracking } from "../../src/payments/tracking.ts";

const REGISTRY = fromFileUrl(new URL("../../config/branches.yml", import.meta.url));

/** El número de la empresa (demo) y el de OTRA empresa: los dos están vinculados en el bot. */
const PH_COMPANY = "111111111111111";
const PH_ANOTHER = "222222222222222";
const PHONE = "573100000000";

const APP_COMPANY: AppDef = {
  slug: "demo",
  nombre: "App de ejemplo",
  descripcion: "",
  telefonos: [PH_COMPANY],
  perfil: "dsh-whatsapp-publico",
  personalidad: "",
  carpeta: "",
  capacidades: [],
  idioma: "es",
  autorespuesta: true,
  activo: true,
  duenos: [],
  plantillaFueraVentana: null,
  contrato: "# Contrato",
  iapp: "demo",
  api: true,
};
const APP_ANOTHER: AppDef = { ...APP_COMPANY, slug: "otra", nombre: "Otra empresa", telefonos: [PH_ANOTHER], iapp: "otra" };

const OK = (): Dispatch => ({ ok: true, wamid: "wamid.OK", error: null, codigo: null, intentos: 1, reintentable: false });

/**
 * El gateway con DOS empresas (dos números) y el bot de verdad.
 *
 * `abrirVentana` hace lo mismo que un cliente que escribe: abre la conversación y extiende la ventana
 * de 24 h (sin ella, solo se pueden mandar plantillas).
 */
async function montarGateway() {
  const extras = await extrasGateway();
  const cfg = extras.cfg;
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [
        { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" },
        { slug: "otra", nombre: "Otra", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" },
      ],
      numeros: [{ iphone: PH_COMPANY, app: "demo" }, { iphone: PH_ANOTHER, app: "otra" }],
    },
  });
  await wa.seed();
  const sent: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const gw = createGateway({
    ...extras,
    cfg,
    wa,
    apps: [APP_COMPANY, APP_ANOTHER],
    cola: createQueue(2),
    enviar: (iphone, body) => {
      sent.push({ iphone, cuerpo: body });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("hola"),
  });
  const openWindow = async (phone: string, iphone: string): Promise<void> => {
    const c = wa.controllers["contactos"]!;
    const contact = { id: `c-${phone}`, waid: phone, nombre: null, fhcre: new Date().toISOString(), fhult: null };
    await c.post(c.pojo(contact));
    await wa.abrirConversacion(`c-${phone}`, iphone, true);
  };
  const post = async (body: unknown): Promise<number> => {
    const res = await gw.fetch(
      new Request("http://t/enviar", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-token": cfg.adminToken },
        body: JSON.stringify(body),
      }),
    );
    return res.status;
  };
  return { gw, wa, db, cfg, enviados: sent, abrirVentana: openWindow, post };
}

/** El enrutador con el registro del repo y un api-crm simulado (para la rama de pagos). */
async function montarEnrutador() {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const registry = loadRegistry(REGISTRY);
  const crm = crmClientFalse();
  const tracking = createTracking(cfg.archivoSeguimiento);
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: registry,
    lanzador: launcherFalse(),
    clasificador: classifierFalse(null),
    crm,
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: tracking,
    // El bot manda siempre enlaces cortos: sin acortador no saldría ningún link de pago.
    acortador: acortadorFalse(),
  });
  const ctx = (text: string): CtxRama => ({
    canal: "whatsapp",
    texto: text,
    app: {
      slug: "demo",
      nombre: "App de ejemplo",
      perfil: "dsh-whatsapp-publico",
      personalidad: "",
      contrato: "# Contrato",
      iapp: "demo",
    },
    esDueno: false,
    telefono: PHONE,
    iconversacion: "conv-1",
  });
  return { cfg, crm, seguimiento: tracking, enrutador, ctx };
}

/** El seguimiento (con su fichero) para probar los cobros sueltos. */
async function montarTracking(): Promise<Tracking> {
  const dir = await Deno.makeTempDir();
  return createTracking(configOfTest(dir).archivoSeguimiento);
}

/** Registra un COBRO SUELTO (sin pedido) en el seguimiento. */
async function seguirCharge(tracking: Tracking): Promise<void> {
  await tracking.seguir({
    referencia: "E1_P2_abc",
    iapp: "demo",
    telefono: PHONE,
    iconversacion: "conv-1",
    estado: "PENDING",
    pago: null,
    tipo: "cobro",
  });
}

// ===================================================================================== W-4: el número

Deno.test("W-4: un iapp desconocido NO manda por el número de otra empresa", async () => {
  const { gw, enviados: sent, db } = await montarGateway();
  const ok = await gw.avisar(PHONE, "empresa-que-no-existe", "Este mensaje es de otra empresa");
  assertEquals(ok, false, "sin app no se avisa");
  assertEquals(sent.length, 0, "no sale ningún mensaje (y menos por el número de otra)");
  await db.destroy();
});

Deno.test("W-4: el aviso sale por el número de SU empresa", async () => {
  const { gw, enviados: sent, abrirVentana: openWindow, db } = await montarGateway();
  await openWindow(PHONE, PH_COMPANY);
  const ok = await gw.avisar(PHONE, "demo", "Tu pago está aprobado");
  assertEquals(ok, true);
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.iphone, PH_COMPANY, "sale por el número de la empresa del iapp");
  assertEquals((sent[0]?.cuerpo["text"] as { body: string }).body, "Tu pago está aprobado");
  await db.destroy();
});

Deno.test("W-4: /enviar sin phoneId ni app NO deduce el número (400) y no manda nada", async () => {
  const { enviados: sent, post, db } = await montarGateway();
  const status = await post({ para: PHONE, texto: "hola" });
  assertEquals(status, 400, "sin número explícito no se deduce ninguno");
  assertEquals(sent.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con una app que no existe no sale por el número de otra", async () => {
  const { enviados: sent, post, db } = await montarGateway();
  const status = await post({ para: PHONE, texto: "hola", app: "empresa-que-no-existe" });
  assertEquals(status, 400);
  assertEquals(sent.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con un phoneId que no es de la app indicada se rechaza", async () => {
  const { enviados: sent, post, db } = await montarGateway();
  const status = await post({ para: PHONE, texto: "hola", app: "demo", phoneId: PH_ANOTHER });
  assertEquals(status, 400, "el phoneId de otra empresa no vale para esa app");
  assertEquals(sent.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con phoneId sale por ESE número", async () => {
  const { enviados: sent, post, abrirVentana: openWindow, db } = await montarGateway();
  await openWindow(PHONE, PH_COMPANY);
  const status = await post({ para: PHONE, texto: "hola", phoneId: PH_COMPANY });
  assertEquals(status, 200);
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.iphone, PH_COMPANY);
  await db.destroy();
});

Deno.test("W-4: /otp con varios números y sin phoneId no deduce (400)", async () => {
  const { gw, enviados: sent, db } = await montarGateway();
  const res = await gw.fetch(
    new Request("http://t/otp", {
      method: "POST",
      headers: { "x-admin-token": "adm" },
      body: JSON.stringify({ para: PHONE }),
    }),
  );
  assertEquals(res.status, 400, "con varios números hay que decir de cuál sale el código");
  assertEquals(sent.length, 0);
  await db.destroy();
});

// ===================================================================================== W-1: seguir el cobro

Deno.test("W-1: el cobro que crea el bot queda en seguimiento (aunque no tenga pedido)", async () => {
  const { enrutador, ctx, seguimiento: tracking } = await montarEnrutador();
  // El monto libre es solo del root (o del dueño): un cliente común no dicta el importe.
  const r = await enrutador.enrutar({ ...ctx("quiero pagar 56000"), rol: "root" });
  assertEquals(r.rama, "pago");
  const seguidos = await tracking.abiertos();
  const charge = seguidos.find((s) => s.tipo === "cobro");
  assert(charge, "el cobro queda seguido");
  assertEquals(charge?.referencia, "LNK-1", "con la referencia del link de la API");
  assertEquals(charge?.iapp, "demo");
  assertEquals(charge?.telefono, PHONE);
  assertEquals(charge?.estado, "PENDING");
});

Deno.test("W-1: el cobro con pedido NO se sigue aquí (el API avisa: un solo mensaje para el cliente)", async () => {
  const { enrutador, ctx, seguimiento: tracking } = await montarEnrutador();
  await tracking.seguir({
    referencia: "PED-12345",
    iapp: "demo",
    telefono: PHONE,
    iconversacion: "conv-1",
    estado: "recibido",
    pago: "pendiente",
  });
  const r = await enrutador.enrutar(ctx("quiero pagar mi pedido PED-12345"));
  assertEquals(r.rama, "pago");
  const charges = (await tracking.abiertos()).filter((s) => s.tipo === "cobro");
  assertEquals(charges.length, 0, "con pedido avisa el API: el bot no lo sigue ni lo repite");
});

Deno.test("W-1: el cobro aprobado avisa al pagador con el texto del API (el comprobante)", async () => {
  const tracking = await montarTracking();
  const text = "Comprobante de pago COM-2026-0001\nTotal: $56.000\nEstado: APROBADO";
  const crm = crmClientFalse({ estadoPago: "APPROVED", comprobante: { texto: text } });
  await seguirCharge(tracking);
  const avisos: { texto: string; opciones?: NoticeOptions }[] = [];
  await reviewTracking(tracking, crm, async (_t, txt, options) => {
    avisos.push({ texto: txt, opciones: options });
    return true;
  });
  assertEquals(avisos.length, 1, "se avisa una vez");
  assertEquals(avisos[0]?.texto, text, "el texto sale del API tal cual");
  const query = crm.llamadas.find((c) => c.metodo === "estadoPagoReal");
  assertEquals(query?.datos["referencia"], "E1_P2_abc", "el cobro se consulta por su referencia");
  assert(crm.llamadas.some((c) => c.metodo === "comprobantePago"), "el comprobante se pide a la API");
  assertEquals((await tracking.abiertos()).length, 0, "APPROVED es final: se deja de seguir el cobro");
});

Deno.test("W-2: el comprobante en PDF sale como documento del aviso", async () => {
  const tracking = await montarTracking();
  const crm = crmClientFalse({ estadoPago: "APPROVED", comprobante: { texto: "Comprobante COM-1", pdf_base64: "JVBERi0xLjQK" } });
  await seguirCharge(tracking);
  const avisos: { texto: string; opciones?: NoticeOptions }[] = [];
  await reviewTracking(tracking, crm, async (_t, txt, options) => {
    avisos.push({ texto: txt, opciones: options });
    return true;
  });
  assertEquals(avisos[0]?.opciones?.documento?.contenido, "JVBERi0xLjQK");
  assertEquals(avisos[0]?.opciones?.documento?.mime, "application/pdf");
});

Deno.test("W-1: el cobro rechazado avisa con el texto del API", async () => {
  const tracking = await montarTracking();
  const crm = crmClientFalse({ estadoPago: "DECLINED", comprobante: { texto: "Comprobante COM-2\nEstado: RECHAZADO" } });
  await seguirCharge(tracking);
  const avisos: string[] = [];
  await reviewTracking(tracking, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 1);
  assert(avisos[0]!.includes("RECHAZADO"));
  assertEquals((await tracking.abiertos()).length, 0, "DECLINED es final: se deja de seguir el cobro");
});

Deno.test("W-2: sin comprobante, el aviso sale del mensaje de la API (el bot no inventa la factura)", async () => {
  const tracking = await montarTracking();
  const crm = crmClientFalse({ estadoPago: "APPROVED", mensajePago: "¡Gracias! Tu pago de $56.000 fue aprobado." });
  await seguirCharge(tracking);
  const avisos: string[] = [];
  await reviewTracking(tracking, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos[0], "¡Gracias! Tu pago de $56.000 fue aprobado.");
  assert(!/\bnit\b/i.test(avisos[0]!), "no inventa datos fiscales");
});

Deno.test("W-2: sin comprobante ni mensaje, el aviso dice solo el resultado (nada de factura inventada)", async () => {
  const tracking = await montarTracking();
  const crm = crmClientFalse({ estadoPago: "APPROVED", montoPago: 56000 });
  await seguirCharge(tracking);
  const avisos: string[] = [];
  await reviewTracking(tracking, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assert(avisos[0]!.includes("aprobado"), "el resultado se dice");
  assert(avisos[0]!.includes("$56.000"), "el importe lo dice la API");
  assert(avisos[0]!.includes("E1_P2_abc"), "con la referencia");
  assert(!/concepto|subtotal|comisi/i.test(avisos[0]!), "el bot no compone una factura");
});

Deno.test("W-3: el aviso que no se pudo entregar QUEDA EN COLA y se reintenta", async () => {
  const tracking = await montarTracking();
  const crm = crmClientFalse({ estadoPago: "APPROVED", comprobante: { texto: "Comprobante COM-3" } });
  await seguirCharge(tracking);
  let attempts = 0;
  const withoutWindow = async (): Promise<boolean> => {
    attempts++;
    return false; // fuera de la ventana de 24 h y sin plantilla: no se entrega
  };
  await reviewTracking(tracking, crm, withoutWindow);
  assertEquals(attempts, 1);
  const seguidos = await tracking.abiertos();
  assertEquals(seguidos.length, 1, "el cobro sigue seguido: el pago está cobrado");
  assertEquals(seguidos[0]?.aviso, "Comprobante COM-3", "el aviso queda en cola (no se pierde)");
  assertEquals(seguidos[0]?.notificado, null);
  // El ciclo siguiente lo reintenta (y no vuelve a componerlo).
  await reviewTracking(tracking, crm, withoutWindow);
  assertEquals(attempts, 2, "el aviso en cola se reintenta");
  // Cuando se entrega, el cobro se cierra.
  await reviewTracking(tracking, crm, async () => true);
  assertEquals((await tracking.abiertos()).length, 0, "entregado y APPROVED: se deja de seguir");
});

Deno.test("W-1: el estado del pago se compara sin distinguir mayúsculas (no se avisa dos veces)", async () => {
  const tracking = await montarTracking();
  // El bot guardó «aprobado»; la API lo dice «APPROVED»: es el MISMO estado.
  await tracking.seguir({
    referencia: "PED-1",
    iapp: "demo",
    telefono: PHONE,
    iconversacion: "conv-1",
    estado: "recibido",
    pago: "aprobado",
  });
  const crm = crmClientFalse({ pedido: { estado: "recibido", pago: { estado: "APPROVED" } } });
  const avisos: string[] = [];
  await reviewTracking(tracking, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 0, "«aprobado» y «APPROVED» son el mismo estado: no se vuelve a avisar");
});

Deno.test("W-1: el cobro con el estado en español tampoco se vuelve a avisar", async () => {
  const tracking = await montarTracking();
  // El bot guardó «aprobado» (el estado del plugin DER); la pasarela dice «APPROVED»: es el MISMO estado.
  await tracking.seguir({
    referencia: "LNK-9",
    iapp: "demo",
    telefono: PHONE,
    iconversacion: "conv-1",
    estado: "aprobado",
    pago: null,
    tipo: "cobro",
  });
  const crm = crmClientFalse({ estadoPago: "APPROVED" });
  const avisos: string[] = [];
  await reviewTracking(tracking, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 0, "«aprobado» y «APPROVED» son el mismo estado: no se vuelve a avisar");
  assertEquals((await tracking.abiertos()).length, 0, "el cobro está finalizado: se deja de seguir");
});

Deno.test("W-1: los estados de la pasarela se normalizan al español del plugin DER", () => {
  assertEquals(normalizaState("APPROVED"), "aprobado");
  assertEquals(normalizaState("aprobado"), "aprobado");
  assertEquals(normalizaState("PENDING"), "pendiente");
  assertEquals(normalizaState("DECLINED"), "rechazado");
  assertEquals(normalizaState("recibido"), "recibido", "un estado del CRM se deja tal cual");
  assert(mismoPayment("aprobado", "APPROVED"), "«aprobado» y «APPROVED» son el mismo estado");
  assert(!mismoPayment("aprobado", "pendiente"), "son estados distintos");
  assert(esPaymentFinal("APPROVED") && esPaymentFinal("rechazado"), "los finales se comparan igual");
  assert(!esPaymentFinal("PENDING"), "pendiente no es final");
});
