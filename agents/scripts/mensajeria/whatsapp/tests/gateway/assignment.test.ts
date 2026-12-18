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
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearAsignacion } from "../../src/gateway/assignment.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { firmar } from "../../src/gateway/signature.ts";
import type { AppDef, Config, Envio } from "../../src/core/schemas.ts";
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
function appDef(slug: string, nombre: string, extra: Partial<AppDef> = {}): AppDef {
  return {
    slug,
    nombre,
    descripcion: "",
    telefonos: [],
    perfil: `perfil-${slug}`,
    personalidad: `personalidad de ${nombre}`,
    capacidades: [],
    idioma: "es",
    autorespuesta: true,
    activo: true,
    duenos: [],
    plantillaFueraVentana: null,
    contrato: `# Contrato: ${nombre}`,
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
const OK = (): Envio => ({ ok: true, wamid: `wamid.OUT.${crypto.randomUUID().slice(0, 6)}`, error: null, codigo: null, intentos: 1, reintentable: false });

/** El webhook de un mensaje de texto. */
function payload(phone: string, id: string, texto: string) {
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
          messages: [{ from: WAID, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }],
        },
      }],
    }],
  };
}

/** Monta el bot con la tabla de asignación (como el proceso de verdad). */
async function montar() {
  const db = sqliteDatabase();
  const wa = crearWhatsapp({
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
  const asignacion = crearAsignacion({ wa, apps: APPS, appGenerica: "chat-assistant" });
  const enviados: { iphone: string; cuerpo: Record<string, unknown> }[] = [];
  const pedidosBot: { perfil: string; prompt: string }[] = [];
  const cola = crearCola(2);
  const gw = crearGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: APPS,
    cola,
    asignacion,
    enviar: (iphone, cuerpo) => {
      enviados.push({ iphone, cuerpo });
      return Promise.resolve(OK());
    },
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (perfil, prompt) => {
      pedidosBot.push({ perfil, prompt });
      return Promise.resolve("Hola, soy el bot.");
    },
  });
  const post = async (cuerpo: unknown) => {
    const crudo = JSON.stringify(cuerpo);
    const res = await gw.fetch(
      new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await firmar(crudo, "secreto") } }),
    );
    return { status: res.status, texto: await res.text() };
  };
  const admin = (ruta: string, metodo: "GET" | "POST" = "GET", cuerpo?: unknown) =>
    gw.fetch(new Request(`http://t${ruta}`, {
      method: metodo,
      headers: { "x-admin-token": "adm", ...(cuerpo === undefined ? {} : { "content-type": "application/json" }) },
      ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
    }));
  const drenar = () => cola.drenar(2000);
  return { db, wa, gw, post, admin, drenar, enviados, pedidosBot, asignacion };
}

/** Lo que el bot respondió (la primera línea de texto que salió). */
function respuestaDe(enviados: { cuerpo: Record<string, unknown> }[]): string {
  const texto = enviados.find((e) => e.cuerpo["type"] === "text");
  return String((texto?.cuerpo["text"] as { body: string } | undefined)?.body ?? "");
}

/** Los logs que se escribieron mientras se hacía la prueba. */
async function conLogs<T>(f: () => Promise<T>): Promise<{ resultado: T; logs: Record<string, any>[] }> {
  const original = console.log;
  const lineas: string[] = [];
  console.log = (...args: unknown[]) => {
    lineas.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
  };
  try {
    const resultado = await f();
    const logs = lineas.flatMap((l) => {
      try {
        const j = JSON.parse(l);
        return typeof j === "object" && j ? [j as Record<string, any>] : [];
      } catch {
        return [];
      }
    });
    return { resultado, logs };
  } finally {
    console.log = original;
  }
}

Deno.test("asignacion: un número SIN appid lo atiende el asistente genérico (no se queda mudo)", async () => {
  const { post, drenar, pedidosBot, enviados, db } = await montar();
  // Un número que no está en la tabla: no tiene appid propia.
  await post(payload("9999", "wamid.SIN", "hola"));
  await drenar();
  assertEquals(pedidosBot.length, 1, "el número sin appid también recibe respuesta");
  assertEquals(pedidosBot[0]?.perfil, "perfil-chat-assistant", "lo atiende el asistente genérico");
  assert(pedidosBot[0]?.prompt.startsWith("# Contrato: Chat Assistant"), "con el contrato del genérico");
  assertEquals(respuestaDe(enviados), "Hola, soy el bot.");
  await db.destroy();
});

Deno.test("asignacion: un número nuevo se registra y se le puede asignar appid de inmediato", async () => {
  const { post, drenar, admin, asignacion, db } = await montar();
  await post(payload("9999", "wamid.NUEVO", "hola"));
  await drenar();
  const fila = (await asignacion.listar()).find((f) => f.iphone === "9999");
  assert(fila, "el número nuevo aparece en la tabla");
  assertEquals(fila?.appEfectiva, "chat-assistant", "mientras no se le asigne appid, lo atiende el genérico");
  // Y se le puede asignar una app en caliente, sin esperar a ningún arranque.
  const cambio = await admin("/asignaciones", "POST", { iphone: "9999", app: "peon" });
  assertEquals(cambio.status, 200);
  const despues = (await asignacion.listar()).find((f) => f.iphone === "9999");
  assertEquals(despues?.app, "peon", "el número nuevo ya tiene su appid");
  assertEquals(despues?.appEfectiva, "peon");
  await db.destroy();
});

Deno.test("asignacion: cambiar la app de un número se nota en el SIGUIENTE mensaje (sin reiniciar)", async () => {
  const { post, admin, drenar, pedidosBot, db } = await montar();
  await post(payload(PH2, "wamid.1", "hola"));
  await drenar();
  assertEquals(pedidosBot[0]?.perfil, "perfil-demo", "el número de producción lo atendía la app de ejemplo");

  // EL CAMBIO EN CALIENTE: se pide por la ruta de administración, con su token.
  const cambio = await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  assertEquals(cambio.status, 200, "el cambio se acepta con el token de administración");

  await post(payload(PH2, "wamid.2", "hola otra vez"));
  await drenar();
  assertEquals(pedidosBot.length, 2);
  assertEquals(pedidosBot[1]?.perfil, "perfil-peon", "el siguiente mensaje lo atiende la app nueva");
  assert(pedidosBot[1]?.prompt.startsWith("# Contrato: Peon"), "con el contrato de la app nueva");
  await db.destroy();
});

Deno.test("asignacion: quitar la app devuelve el número al asistente genérico", async () => {
  const { post, admin, drenar, pedidosBot, db } = await montar();
  const cambio = await admin("/asignaciones", "POST", { iphone: PH2, app: null });
  assertEquals(cambio.status, 200);
  await post(payload(PH2, "wamid.3", "hola"));
  await drenar();
  assertEquals(pedidosBot[0]?.perfil, "perfil-chat-assistant", "sin appid propia lo atiende el genérico");
  await db.destroy();
});

Deno.test("asignacion: una app puede atender varios números y un número solo una app", async () => {
  const { admin, asignacion, db } = await montar();
  await admin("/asignaciones", "POST", { iphone: PH1, app: "demo" });
  await admin("/asignaciones", "POST", { iphone: PH2, app: "demo" });
  const filas = await asignacion.listar();
  const deRio = filas.filter((f) => f.appEfectiva === "demo").map((f) => f.iphone);
  assertEquals(deRio.length, 2, "la misma app atiende los dos números");
  assert(deRio.includes(PH1) && deRio.includes(PH2), "los dos números están en la misma app");

  // Un número que se mueve a otra app: el otro no se toca.
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  const tras = await asignacion.listar();
  assertEquals(tras.find((f) => f.iphone === PH1)?.appEfectiva, "demo", "el primero sigue con la app que tenía");
  assertEquals(tras.find((f) => f.iphone === PH2)?.appEfectiva, "peon", "el segundo se movió");
  await db.destroy();
});

Deno.test("asignacion: la app asignada que no existe se rechaza; la que está desactivada, cae al genérico y queda en el log", async () => {
  const { admin, post, drenar, pedidosBot, asignacion, wa, db } = await montar();
  const mala = await admin("/asignaciones", "POST", { iphone: PH2, app: "no-existe" });
  assertEquals(mala.status, 400, "no se puede asignar una app que no existe");

  // La app existe pero está desactivada: el número cae al genérico (no se queda mudo) y queda en el log.
  await wa.vincularApp({ slug: "demo", bactivo: false });
  const { resultado, logs } = await conLogs(async () => {
    await post(payload(PH2, "wamid.4", "hola"));
    await drenar();
    return await asignacion.resolver(PH2);
  });
  assertEquals(resultado.slug, "chat-assistant", "el número cae al asistente genérico");
  assertEquals(resultado.motivo, 'la app "demo" esta desactivada', "y se dice por qué");
  assert(logs.some((l) => l["evento"] === "asignacion_caida"), "queda registrado en el log");
  assertEquals(pedidosBot.length, 1, "el número sigue recibiendo respuesta");
  assertEquals(pedidosBot[0]?.perfil, "perfil-chat-assistant");
  await db.destroy();
});

Deno.test("asignacion: al arrancar manda la asignación guardada (el app.yml no pisa lo cambiado en caliente)", async () => {
  const { db, wa, asignacion, admin } = await montar();
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  // EL ARRANQUE: se vuelve a sembrar con la misma configuración (lo que dice el app.yml).
  await wa.seed();
  const fila = (await asignacion.listar()).find((f) => f.iphone === PH2);
  assertEquals(fila?.app, "peon", "la asignación guardada manda: el app.yml no la pisa");
  assertEquals(fila?.appEfectiva, "peon");
  await db.destroy();
});

Deno.test("asignacion: el estado se ve al instante (qué números hay, con qué app y con qué teléfono)", async () => {
  const { admin, post, drenar, db } = await montar();
  await post(payload(PH2, "wamid.5", "hola"));
  await drenar();
  const vista = await (await admin("/asignaciones")).json() as { app_generica: string; numeros: { iphone: string; app: string | null; appEfectiva: string | null; display: string | null }[] };
  assertEquals(vista.app_generica, "chat-assistant");
  const fila = vista.numeros.find((n) => n.iphone === PH2);
  assertEquals([fila?.app, fila?.appEfectiva], ["demo", "demo"], "el número con su app");
  assertEquals(fila?.display, "+57 323 917 9004", "y con su teléfono visible");

  // Y la vista de apps y números lo refleja al instante.
  const apps = await (await admin("/apps")).json() as { slug: string; numeros: { iphone: string }[] }[];
  assertEquals(apps.find((a) => a.slug === "demo")?.numeros.map((n) => n.iphone), [PH2], "la app sale con su número");
  await admin("/asignaciones", "POST", { iphone: PH2, app: "peon" });
  const despues = await (await admin("/apps")).json() as { slug: string; numeros: { iphone: string }[] }[];
  assertEquals(despues.find((a) => a.slug === "demo")?.numeros, [], "el número ya no está en la app de ejemplo");
  assertEquals(despues.find((a) => a.slug === "peon")?.numeros.map((n) => n.iphone), [PH2], "y ya está en la app nueva");
  await db.destroy();
});

Deno.test("asignacion: el cambio de app pide el token de administración", async () => {
  const { gw, db } = await montar();
  const sinToken = await gw.fetch(new Request("http://t/asignaciones", { method: "POST", body: JSON.stringify({ iphone: PH2, app: "peon" }) }));
  assertEquals(sinToken.status, 401, "sin token no se cambia nada");
  const sinTokenListado = await gw.fetch(new Request("http://t/asignaciones"));
  assertEquals(sinTokenListado.status, 401, "ni se ve el estado");
  await db.destroy();
});
