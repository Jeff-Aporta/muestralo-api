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
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { revisarSeguimiento } from "../../src/payments/tracking.ts";
import { esPagoFinal, mismoPago, normalizaEstado } from "../../src/payments/payment-states.ts";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { clienteCrmFalso } from "../gateway/_helpers.ts";
import { acortadorFalso } from "../gateway/_helpers.ts";
import { clasificadorFalso } from "../gateway/_helpers.ts";
import { configDePrueba } from "../gateway/_helpers.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import { lanzadorFalso } from "../gateway/_helpers.ts";
import type { AppDef } from "../../src/core/schemas.ts";
import type { CtxRama } from "../../src/agent/router.ts";
import type { Envio } from "../../src/core/schemas.ts";
import type { OpcionesAviso } from "../../src/core/schemas.ts";
import type { Seguimiento } from "../../src/payments/tracking.ts";

const REGISTRO = fromFileUrl(new URL("../../config/ramas.yml", import.meta.url));

/** El número de la empresa (demo) y el de OTRA empresa: los dos están vinculados en el bot. */
const PH_EMPRESA = "111111111111111";
const PH_OTRA = "222222222222222";
const TELEFONO = "573100000000";

const APP_EMPRESA: AppDef = {
  slug: "demo",
  nombre: "App de ejemplo",
  descripcion: "",
  telefonos: [PH_EMPRESA],
  perfil: "dsh-whatsapp-publico",
  personalidad: "",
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
const APP_OTRA: AppDef = { ...APP_EMPRESA, slug: "otra", nombre: "Otra empresa", telefonos: [PH_OTRA], iapp: "otra" };

const OK = (): Envio => ({ ok: true, wamid: "wamid.OK", error: null, codigo: null, intentos: 1, reintentable: false });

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
  const wa = crearWhatsapp({
    db,
    cfg: {
      apps: [
        { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" },
        { slug: "otra", nombre: "Otra", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" },
      ],
      numeros: [{ iphone: PH_EMPRESA, app: "demo" }, { iphone: PH_OTRA, app: "otra" }],
    },
  });
  await wa.seed();
  const enviados: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const gw = crearGateway({
    ...extras,
    cfg,
    wa,
    apps: [APP_EMPRESA, APP_OTRA],
    cola: crearCola(2),
    enviar: (iphone, cuerpo) => {
      enviados.push({ iphone, cuerpo });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: () => Promise.resolve("hola"),
  });
  const abrirVentana = async (telefono: string, iphone: string): Promise<void> => {
    const c = wa.controllers["contactos"]!;
    const contacto = { id: `c-${telefono}`, waid: telefono, nombre: null, fhcre: new Date().toISOString(), fhult: null };
    await c.post(c.pojo(contacto));
    await wa.abrirConversacion(`c-${telefono}`, iphone, true);
  };
  const post = async (cuerpo: unknown): Promise<number> => {
    const res = await gw.fetch(
      new Request("http://t/enviar", {
        method: "POST",
        headers: { "content-type": "application/json", "x-admin-token": cfg.adminToken },
        body: JSON.stringify(cuerpo),
      }),
    );
    return res.status;
  };
  return { gw, wa, db, cfg, enviados, abrirVentana, post };
}

/** El enrutador con el registro del repo y un api-crm simulado (para la rama de pagos). */
async function montarEnrutador() {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const registro = cargarRegistro(REGISTRO);
  const crm = clienteCrmFalso();
  const seguimiento = crearSeguimiento(cfg.archivoSeguimiento);
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador: lanzadorFalso(),
    clasificador: clasificadorFalso(null),
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento,
    // El bot manda siempre enlaces cortos: sin acortador no saldría ningún link de pago.
    acortador: acortadorFalso(),
  });
  const ctx = (texto: string): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: {
      slug: "demo",
      nombre: "App de ejemplo",
      perfil: "dsh-whatsapp-publico",
      personalidad: "",
      contrato: "# Contrato",
      iapp: "demo",
    },
    esDueno: false,
    telefono: TELEFONO,
    iconversacion: "conv-1",
  });
  return { cfg, crm, seguimiento, enrutador, ctx };
}

/** El seguimiento (con su fichero) para probar los cobros sueltos. */
async function montarSeguimiento(): Promise<Seguimiento> {
  const dir = await Deno.makeTempDir();
  return crearSeguimiento(configDePrueba(dir).archivoSeguimiento);
}

/** Registra un COBRO SUELTO (sin pedido) en el seguimiento. */
async function seguirCobro(seguimiento: Seguimiento): Promise<void> {
  await seguimiento.seguir({
    referencia: "E1_P2_abc",
    iapp: "demo",
    telefono: TELEFONO,
    iconversacion: "conv-1",
    estado: "PENDING",
    pago: null,
    tipo: "cobro",
  });
}

// ===================================================================================== W-4: el número

Deno.test("W-4: un iapp desconocido NO manda por el número de otra empresa", async () => {
  const { gw, enviados, db } = await montarGateway();
  const ok = await gw.avisar(TELEFONO, "empresa-que-no-existe", "Este mensaje es de otra empresa");
  assertEquals(ok, false, "sin app no se avisa");
  assertEquals(enviados.length, 0, "no sale ningún mensaje (y menos por el número de otra)");
  await db.destroy();
});

Deno.test("W-4: el aviso sale por el número de SU empresa", async () => {
  const { gw, enviados, abrirVentana, db } = await montarGateway();
  await abrirVentana(TELEFONO, PH_EMPRESA);
  const ok = await gw.avisar(TELEFONO, "demo", "Tu pago está aprobado");
  assertEquals(ok, true);
  assertEquals(enviados.length, 1);
  assertEquals(enviados[0]?.iphone, PH_EMPRESA, "sale por el número de la empresa del iapp");
  assertEquals((enviados[0]?.cuerpo["text"] as { body: string }).body, "Tu pago está aprobado");
  await db.destroy();
});

Deno.test("W-4: /enviar sin phoneId ni app NO deduce el número (400) y no manda nada", async () => {
  const { enviados, post, db } = await montarGateway();
  const status = await post({ para: TELEFONO, texto: "hola" });
  assertEquals(status, 400, "sin número explícito no se deduce ninguno");
  assertEquals(enviados.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con una app que no existe no sale por el número de otra", async () => {
  const { enviados, post, db } = await montarGateway();
  const status = await post({ para: TELEFONO, texto: "hola", app: "empresa-que-no-existe" });
  assertEquals(status, 400);
  assertEquals(enviados.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con un phoneId que no es de la app indicada se rechaza", async () => {
  const { enviados, post, db } = await montarGateway();
  const status = await post({ para: TELEFONO, texto: "hola", app: "demo", phoneId: PH_OTRA });
  assertEquals(status, 400, "el phoneId de otra empresa no vale para esa app");
  assertEquals(enviados.length, 0);
  await db.destroy();
});

Deno.test("W-4: /enviar con phoneId sale por ESE número", async () => {
  const { enviados, post, abrirVentana, db } = await montarGateway();
  await abrirVentana(TELEFONO, PH_EMPRESA);
  const status = await post({ para: TELEFONO, texto: "hola", phoneId: PH_EMPRESA });
  assertEquals(status, 200);
  assertEquals(enviados.length, 1);
  assertEquals(enviados[0]?.iphone, PH_EMPRESA);
  await db.destroy();
});

Deno.test("W-4: /otp con varios números y sin phoneId no deduce (400)", async () => {
  const { gw, enviados, db } = await montarGateway();
  const res = await gw.fetch(
    new Request("http://t/otp", {
      method: "POST",
      headers: { "x-admin-token": "adm" },
      body: JSON.stringify({ para: TELEFONO }),
    }),
  );
  assertEquals(res.status, 400, "con varios números hay que decir de cuál sale el código");
  assertEquals(enviados.length, 0);
  await db.destroy();
});

// ===================================================================================== W-1: seguir el cobro

Deno.test("W-1: el cobro que crea el bot queda en seguimiento (aunque no tenga pedido)", async () => {
  const { enrutador, ctx, seguimiento } = await montarEnrutador();
  // El monto libre es solo del root (o del dueño): un cliente común no dicta el importe.
  const r = await enrutador.enrutar({ ...ctx("quiero pagar 56000"), rol: "root" });
  assertEquals(r.rama, "pago");
  const seguidos = await seguimiento.abiertos();
  const cobro = seguidos.find((s) => s.tipo === "cobro");
  assert(cobro, "el cobro queda seguido");
  assertEquals(cobro?.referencia, "LNK-1", "con la referencia del link de la API");
  assertEquals(cobro?.iapp, "demo");
  assertEquals(cobro?.telefono, TELEFONO);
  assertEquals(cobro?.estado, "PENDING");
});

Deno.test("W-1: el cobro con pedido NO se sigue aquí (el API avisa: un solo mensaje para el cliente)", async () => {
  const { enrutador, ctx, seguimiento } = await montarEnrutador();
  await seguimiento.seguir({
    referencia: "PED-12345",
    iapp: "demo",
    telefono: TELEFONO,
    iconversacion: "conv-1",
    estado: "recibido",
    pago: "pendiente",
  });
  const r = await enrutador.enrutar(ctx("quiero pagar mi pedido PED-12345"));
  assertEquals(r.rama, "pago");
  const cobros = (await seguimiento.abiertos()).filter((s) => s.tipo === "cobro");
  assertEquals(cobros.length, 0, "con pedido avisa el API: el bot no lo sigue ni lo repite");
});

Deno.test("W-1: el cobro aprobado avisa al pagador con el texto del API (el comprobante)", async () => {
  const seguimiento = await montarSeguimiento();
  const texto = "Comprobante de pago COM-2026-0001\nTotal: $56.000\nEstado: APROBADO";
  const crm = clienteCrmFalso({ estadoPago: "APPROVED", comprobante: { texto } });
  await seguirCobro(seguimiento);
  const avisos: { texto: string; opciones?: OpcionesAviso }[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt, opciones) => {
    avisos.push({ texto: txt, opciones });
    return true;
  });
  assertEquals(avisos.length, 1, "se avisa una vez");
  assertEquals(avisos[0]?.texto, texto, "el texto sale del API tal cual");
  const consulta = crm.llamadas.find((c) => c.metodo === "estadoPagoReal");
  assertEquals(consulta?.datos["referencia"], "E1_P2_abc", "el cobro se consulta por su referencia");
  assert(crm.llamadas.some((c) => c.metodo === "comprobantePago"), "el comprobante se pide a la API");
  assertEquals((await seguimiento.abiertos()).length, 0, "APPROVED es final: se deja de seguir el cobro");
});

Deno.test("W-2: el comprobante en PDF sale como documento del aviso", async () => {
  const seguimiento = await montarSeguimiento();
  const crm = clienteCrmFalso({ estadoPago: "APPROVED", comprobante: { texto: "Comprobante COM-1", pdf_base64: "JVBERi0xLjQK" } });
  await seguirCobro(seguimiento);
  const avisos: { texto: string; opciones?: OpcionesAviso }[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt, opciones) => {
    avisos.push({ texto: txt, opciones });
    return true;
  });
  assertEquals(avisos[0]?.opciones?.documento?.contenido, "JVBERi0xLjQK");
  assertEquals(avisos[0]?.opciones?.documento?.mime, "application/pdf");
});

Deno.test("W-1: el cobro rechazado avisa con el texto del API", async () => {
  const seguimiento = await montarSeguimiento();
  const crm = clienteCrmFalso({ estadoPago: "DECLINED", comprobante: { texto: "Comprobante COM-2\nEstado: RECHAZADO" } });
  await seguirCobro(seguimiento);
  const avisos: string[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 1);
  assert(avisos[0]!.includes("RECHAZADO"));
  assertEquals((await seguimiento.abiertos()).length, 0, "DECLINED es final: se deja de seguir el cobro");
});

Deno.test("W-2: sin comprobante, el aviso sale del mensaje de la API (el bot no inventa la factura)", async () => {
  const seguimiento = await montarSeguimiento();
  const crm = clienteCrmFalso({ estadoPago: "APPROVED", mensajePago: "¡Gracias! Tu pago de $56.000 fue aprobado." });
  await seguirCobro(seguimiento);
  const avisos: string[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos[0], "¡Gracias! Tu pago de $56.000 fue aprobado.");
  assert(!/\bnit\b/i.test(avisos[0]!), "no inventa datos fiscales");
});

Deno.test("W-2: sin comprobante ni mensaje, el aviso dice solo el resultado (nada de factura inventada)", async () => {
  const seguimiento = await montarSeguimiento();
  const crm = clienteCrmFalso({ estadoPago: "APPROVED", montoPago: 56000 });
  await seguirCobro(seguimiento);
  const avisos: string[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assert(avisos[0]!.includes("aprobado"), "el resultado se dice");
  assert(avisos[0]!.includes("$56.000"), "el importe lo dice la API");
  assert(avisos[0]!.includes("E1_P2_abc"), "con la referencia");
  assert(!/concepto|subtotal|comisi/i.test(avisos[0]!), "el bot no compone una factura");
});

Deno.test("W-3: el aviso que no se pudo entregar QUEDA EN COLA y se reintenta", async () => {
  const seguimiento = await montarSeguimiento();
  const crm = clienteCrmFalso({ estadoPago: "APPROVED", comprobante: { texto: "Comprobante COM-3" } });
  await seguirCobro(seguimiento);
  let intentos = 0;
  const sinVentana = async (): Promise<boolean> => {
    intentos++;
    return false; // fuera de la ventana de 24 h y sin plantilla: no se entrega
  };
  await revisarSeguimiento(seguimiento, crm, sinVentana);
  assertEquals(intentos, 1);
  const seguidos = await seguimiento.abiertos();
  assertEquals(seguidos.length, 1, "el cobro sigue seguido: el pago está cobrado");
  assertEquals(seguidos[0]?.aviso, "Comprobante COM-3", "el aviso queda en cola (no se pierde)");
  assertEquals(seguidos[0]?.notificado, null);
  // El ciclo siguiente lo reintenta (y no vuelve a componerlo).
  await revisarSeguimiento(seguimiento, crm, sinVentana);
  assertEquals(intentos, 2, "el aviso en cola se reintenta");
  // Cuando se entrega, el cobro se cierra.
  await revisarSeguimiento(seguimiento, crm, async () => true);
  assertEquals((await seguimiento.abiertos()).length, 0, "entregado y APPROVED: se deja de seguir");
});

Deno.test("W-1: el estado del pago se compara sin distinguir mayúsculas (no se avisa dos veces)", async () => {
  const seguimiento = await montarSeguimiento();
  // El bot guardó «aprobado»; la API lo dice «APPROVED»: es el MISMO estado.
  await seguimiento.seguir({
    referencia: "PED-1",
    iapp: "demo",
    telefono: TELEFONO,
    iconversacion: "conv-1",
    estado: "recibido",
    pago: "aprobado",
  });
  const crm = clienteCrmFalso({ pedido: { estado: "recibido", pago: { estado: "APPROVED" } } });
  const avisos: string[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 0, "«aprobado» y «APPROVED» son el mismo estado: no se vuelve a avisar");
});

Deno.test("W-1: el cobro con el estado en español tampoco se vuelve a avisar", async () => {
  const seguimiento = await montarSeguimiento();
  // El bot guardó «aprobado» (el estado del plugin DER); la pasarela dice «APPROVED»: es el MISMO estado.
  await seguimiento.seguir({
    referencia: "LNK-9",
    iapp: "demo",
    telefono: TELEFONO,
    iconversacion: "conv-1",
    estado: "aprobado",
    pago: null,
    tipo: "cobro",
  });
  const crm = clienteCrmFalso({ estadoPago: "APPROVED" });
  const avisos: string[] = [];
  await revisarSeguimiento(seguimiento, crm, async (_t, txt) => {
    avisos.push(txt);
    return true;
  });
  assertEquals(avisos.length, 0, "«aprobado» y «APPROVED» son el mismo estado: no se vuelve a avisar");
  assertEquals((await seguimiento.abiertos()).length, 0, "el cobro está finalizado: se deja de seguir");
});

Deno.test("W-1: los estados de la pasarela se normalizan al español del plugin DER", () => {
  assertEquals(normalizaEstado("APPROVED"), "aprobado");
  assertEquals(normalizaEstado("aprobado"), "aprobado");
  assertEquals(normalizaEstado("PENDING"), "pendiente");
  assertEquals(normalizaEstado("DECLINED"), "rechazado");
  assertEquals(normalizaEstado("recibido"), "recibido", "un estado del CRM se deja tal cual");
  assert(mismoPago("aprobado", "APPROVED"), "«aprobado» y «APPROVED» son el mismo estado");
  assert(!mismoPago("aprobado", "pendiente"), "son estados distintos");
  assert(esPagoFinal("APPROVED") && esPagoFinal("rechazado"), "los finales se comparan igual");
  assert(!esPagoFinal("PENDING"), "pendiente no es final");
});
