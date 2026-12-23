/**
 * LA TABLA DE ASIGNACIÓN: qué número de WhatsApp atiende qué app (el «appid»).
 *
 * Lo que se comprueba es el COMPORTAMIENTO OBSERVABLE (el QUÉ), no el cómo:
 * - un número sin app asignada lo atiende el asistente genérico (la personalidad de «Jeff»);
 * - cambiar la app de un número se nota en el SIGUIENTE mensaje, sin reiniciar nada;
 * - una app puede atender varios números y un número pertenece como mucho a una app;
 * - una app que no existe o que está desactivada: ese número cae al genérico y queda en el log;
 * - al arrancar, la asignación guardada manda: el `app.yml` no pisa lo que se cambió en caliente;
 * - el cambio se pide con el token de administración y la vista de apps y números lo refleja al instante.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sign } from "../../src/gateway/signature.ts";
import type { AppDef, Config, Dispatch } from "../../src/core/schemas.ts";
import { extrasGateway } from "./_helpers.ts";

/** El número de pruebas. */
const PH1 = "1522115044307992";
/** El número de producción (+57 323 917 9004): el que cambia de appid con frecuencia. */
const PH2 = "1376983168842821";
/** El teléfono de quien escribe. */
const WAID = "573100000000";

const EXTRAS = await extrasGateway({ appSecret: "secreto", db: ":memory:" });
const CFG: Config = EXTRAS.cfg;

/** Una app del repo (el `app.yml` ya leído). */
function appDef(slug: string, name: string, extra: Partial<AppDef> = {}): AppDef {
  return {
    slug,
    nombre: name,
    descripcion: "",
    telefonos: [],
    perfil: `perfil-${slug}`,
    personalidad: `personalidad de ${name}`,
    carpeta: "",
    capacidades: [],
    idioma: "es",
    autorespuesta: true,
    activo: true,
    duenos: [],
    plantillaFueraVentana: null,
    contrato: `# Contrato: ${name}`,
    iapp: null,
    api: false,
    ...extra,
  };
}

const APPS: AppDef[] = [
  appDef("chat-assistant", "Chat Assistant"),
  appDef("demo", "App de ejemplo"),
  appDef("peon", "Peon"),
];

/** Lo que devuelve Meta cuando todo va bien. */
const OK = (): Dispatch => ({ ok: true, wamid: `wamid.OUT.${crypto.randomUUID().slice(0, 6)}`, error: null, codigo: null, intentos: 1, reintentable: false });

/** El webhook de un mensaje de texto. */
function payload(phone: string, id: string, text: string) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "+57 323 917 9004", phone_number_id: phone },
          contacts: [{ profile: { name: "Ana" }, wa_id: WAID }],
          messages: [{ from: WAID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
        },
      }],
    }],
  };
}

/** Monta el bot con la tabla de asignación (como el proceso de verdad). */
async function montar() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      // LA APP GENÉRICA: la que atiende a los números sin appid propia (así se registra un número nuevo).
      appGenerica: "chat-assistant",
      apps: APPS.map((a) => ({
        slug: a.slug,
        nombre: a.nombre,
        perfil: a.perfil,
        contrato: a.contrato,
        jconfig: { duenos: a.duenos },
        bactivo: true,
      })),
      numeros: [{ iphone: PH1, app: "chat-assistant" }, { iphone: PH2, app: "demo" }],
    },
  });
  await wa.seed();
  const asignacion = createAssignment({ wa, apps: APPS, appGenerica: "chat-assistant" });
  const sent: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const botOrders: { perfil: string; prompt: string }[] = [];
  const queue = createQueue(2);
  const gw = createGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: APPS,
    cola: queue,
    asignacion,
    enviar: (iphone, body) => {
      sent.push({ iphone, cuerpo: body });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (profile, prompt) => {
      botOrders.push({ perfil: profile, prompt });
      return Promise.resolve("Hola, soy el bot.");
    },
  });
  const post = async (body: unknown) => {
    const crudo = JSON.stringify(body);
    const res = await gw.fetch(
      new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo, "secreto") } }),
    );
    return { status: res.status, texto: await res.text() };
  };
  const admin = (route: string, method: "GET" | "POST" = "GET", body?: unknown) =>
    gw.fetch(new Request(`http://t${route}`, {
      method: method,
      headers: { "x-admin-token": "adm", ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
  const drenar = () => queue.drenar(2000);
  return { db, wa, gw, post, admin, drenar, enviados: sent, pedidosBot: botOrders, asignacion };
}

/** Lo que el bot respondió (la primera línea de texto que salió). */
function responseOf(sent: { cuerpo: Record<string, unknown> }[]): string {
  const text = sent.find((e) => e.cuerpo["type"] === "text");
  return String((text?.cuerpo["text"] as { body: string } | undefined)?.body ?? "");
}

/** Los logs que se escribieron mientras se hacía la prueba. */
async function withLogs<T>(f: () => Promise<T>): Promise<{ resultado: T; logs: Record<string, any>[] }> {
  const original = console.log;
  const lines: string[] = [];
  console.log = (...args: unknown[]) => {
    lines.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  try {
    const result = await f();
    const logs = lines.flatMap((l) => {
      try {
        const j = JSON.parse(l);
        return typeof j === "object" && j ? [j as Record<string, any>] : [];
      } catch {
        return [];
      }
    });
    return { resultado: result, logs };
  } finally {
    console.log = original;
  }
}

Deno.test("asignacion: un número SIN appid lo atiende el asistente genérico (no se queda mudo)", async () => {
  const { post, drenar, pedidosBot: botOrders, enviados: sent, db } = await montar();
  // Un número que no está en la tabla: no tiene appid propia.
  await post(payload("9999", "wamid.SIN", "hola"));
  await drenar();
  assertEquals(botOrders.length, 1, "el número sin appid también recibe respuesta");
  assertEquals(botOrders[0]?.perfil, "perfil-chat-assistant", "lo atiende el asistente genérico");
  assert(botOrders[0]?.prompt.startsWith("# Contrato: Chat Assistant"), "con el contrato del genérico");
  assertEquals(responseOf(sent), "Hola, soy el bot.");
  await db.destroy();
});

Deno.test("asignacion: un número nuevo se registra y se le puede asignar appid de inmediato", async () => {
  const { post, drenar, admin, asignacion, db } = await montar();
  await post(payload("9999", "wamid.NUEVO", "hola"));
  await drenar();
  const row = (await asignacion.listar()).find((f) => f.iphone === "9999");
  assert(row, "el número nuevo aparece en la tabla");
  assertEquals(row?.appEfectiva, "chat-assistant", "mientras no se le asigne appid, lo atiende el genérico");
  // Y se le puede asignar una app en caliente, sin esperar a ningún arranque.
  const cambio = await admin("/asignaciones", "POST", { iphone: "9999", app: "peon" });
  assertEquals(cambio.status, 200);
  const afterwards = (await asignacion.listar()).find((f) => f.iphone === "9999");
  assertEquals(afterwards?.app, "peon", "el número nuevo ya tiene su appid");
  assertEquals(afterwards?.appEfectiva, "peon");
  await db.destroy();
});

Deno.test("asignacion: cambiar la app de un número se nota en el SIGUIENTE mensaje (sin reiniciar)", async () => {
  const { post, admin, drenar, pedidosBot: botOrders, db } = await montar();
  await post(payload(PH2, "wamid.1", "hola"));
  await drenar();
  assertEquals(botOrders[0]?.perfil, "perfil-demo", "el número de producción lo atendía la app de ejemplo");

  // EL CAMBIO EN CALIENTE: se pide por la ruta de administración, con su token.
  const cambio = await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  assertEquals(cambio.status, 200, "el cambio se acepta con el token de administración");

  await post(payload(PH2, "wamid.2", "hola otra vez"));
  await drenar();
  assertEquals(botOrders.length, 2);
  assertEquals(botOrders[1]?.perfil, "perfil-peon", "el siguiente mensaje lo atiende la app nueva");
  assert(botOrders[1]?.prompt.startsWith("# Contrato: Peon"), "con el contrato de la app nueva");
  await db.destroy();
});

Deno.test("asignacion: quitar la app devuelve el número al asistente genérico", async () => {
  const { post, admin, drenar, pedidosBot: botOrders, db } = await montar();
  const cambio = await admin("/asignaciones", "POST", { iphone: PH2, app: null });
  assertEquals(cambio.status, 200);
  await post(payload(PH2, "wamid.3", "hola"));
  await drenar();
  assertEquals(botOrders[0]?.perfil, "perfil-chat-assistant", "sin appid propia lo atiende el genérico");
  await db.destroy();
});

Deno.test("asignacion: una app puede atender varios números y un número solo una app", async () => {
  const { admin, asignacion, db } = await montar();
  await admin("/asignaciones", "POST", { iphone: PH1, app: "demo" });
  await admin("/asignaciones", "POST", { iphone: PH2, app: "demo" });
  const rows = await asignacion.listar();
  const ofRio = rows.filter((f) => f.appEfectiva === "demo").map((f) => f.iphone);
  assertEquals(ofRio.length, 2, "la misma app atiende los dos números");
  assert(ofRio.includes(PH1) && ofRio.includes(PH2), "los dos números están en la misma app");

  // Un número que se mueve a otra app: el otro no se toca.
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  const after = await asignacion.listar();
  assertEquals(after.find((f) => f.iphone === PH1)?.appEfectiva, "demo", "el primero sigue con la app que tenía");
  assertEquals(after.find((f) => f.iphone === PH2)?.appEfectiva, "peon", "el segundo se movió");
  await db.destroy();
});

Deno.test("asignacion: la app asignada que no existe se rechaza; la que está desactivada, cae al genérico y queda en el log", async () => {
  const { admin, post, drenar, pedidosBot: botOrders, asignacion, wa, db } = await montar();
  const mala = await admin("/asignaciones", "POST", { iphone: PH2, app: "no-existe" });
  assertEquals(mala.status, 400, "no se puede asignar una app que no existe");

  // La app existe pero está desactivada: el número cae al genérico (no se queda mudo) y queda en el log.
  await wa.vincularApp({ slug: "demo", bactivo: false });
  const { resultado: result, logs } = await withLogs(async () => {
    await post(payload(PH2, "wamid.4", "hola"));
    await drenar();
    return await asignacion.resolver(PH2);
  });
  assertEquals(result.slug, "chat-assistant", "el número cae al asistente genérico");
  assertEquals(result.motivo, 'la app "demo" esta desactivada', "y se dice por qué");
  assert(logs.some((l) => l["evento"] === "asignacion_caida"), "queda registrado en el log");
  assertEquals(botOrders.length, 1, "el número sigue recibiendo respuesta");
  assertEquals(botOrders[0]?.perfil, "perfil-chat-assistant");
  await db.destroy();
});

Deno.test("asignacion: al arrancar manda la asignación guardada (el app.yml no pisa lo cambiado en caliente)", async () => {
  const { db, wa, asignacion, admin } = await montar();
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  // EL ARRANQUE: se vuelve a sembrar con la misma configuración (lo que dice el app.yml).
  await wa.seed();
  const row = (await asignacion.listar()).find((f) => f.iphone === PH2);
  assertEquals(row?.app, "peon", "la asignación guardada manda: el app.yml no la pisa");
  assertEquals(row?.appEfectiva, "peon");
  await db.destroy();
});

Deno.test("asignacion: el estado se ve al instante (qué números hay, con qué app y con qué teléfono)", async () => {
  const { admin, post, drenar, db } = await montar();
  await post(payload(PH2, "wamid.5", "hola"));
  await drenar();
  const view = await (await admin("/asignaciones")).json() as { app_generica: string; numeros: { iphone: string; app: string | null; appEfectiva: string | null; display: string | null }[] };
  assertEquals(view.app_generica, "chat-assistant");
  const row = view.numeros.find((n) => n.iphone === PH2);
  assertEquals([row?.app, row?.appEfectiva], ["demo", "demo"], "el número con su app");
  assertEquals(row?.display, "+57 323 917 9004", "y con su teléfono visible");

  // Y la vista de apps y números lo refleja al instante.
  const apps = await (await admin("/apps")).json() as { slug: string; numeros: { iphone: string }[] }[];
  assertEquals(apps.find((a) => a.slug === "demo")?.numeros.map((n) => n.iphone), [PH2], "la app sale con su número");
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  const afterwards = await (await admin("/apps")).json() as { slug: string; numeros: { iphone: string }[] }[];
  assertEquals(afterwards.find((a) => a.slug === "demo")?.numeros, [], "el número ya no está en la app de ejemplo");
  assertEquals(afterwards.find((a) => a.slug === "peon")?.numeros.map((n) => n.iphone), [PH2], "y ya está en la app nueva");
  await db.destroy();
});

Deno.test("asignacion: el cambio de app pide el token de administración", async () => {
  const { gw, db } = await montar();
  const withoutToken = await gw.fetch(new Request("http://t/asignaciones", { method: "POST", body: JSON.stringify({ iphone: PH2, app: "peon" }) }));
  assertEquals(withoutToken.status, 401, "sin token no se cambia nada");
  const withoutTokenListing = await gw.fetch(new Request("http://t/asignaciones"));
  assertEquals(withoutTokenListing.status, 401, "ni se ve el estado");
  await db.destroy();
});
