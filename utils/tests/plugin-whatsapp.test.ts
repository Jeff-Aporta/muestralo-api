/**
 * EL PLUGIN DE WHATSAPP: qué guarda y qué se puede pedirle.
 *
 * Se prueba como una caja: se le dan apps, números y mensajes (como los que llegan de Meta) y se mira lo que
 * queda guardado y lo que devuelve. Lo que se comprueba es el COMPORTAMIENTO OBSERVABLE (la idempotencia, la
 * ventana de 24 h, los estados, el historial), no el cómo está hecho.
 *
 *   deno task test
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ValidationError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { fila } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { createWhatsapp } from "../plugins/whatsapp/server.ts";

/** El número de la app de prueba (un ejemplo, no un número real). */
const PH = "1522115044307992";
/** Otro número (el de otra empresa). */
const PH2 = "222222222222222";
/** El teléfono del cliente (un ejemplo). */
const WAID = "573001234567";

/** Monta el plugin sobre una base en memoria, con una app y un número ya sembrados. */
async function montar() {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "miapp", nombre: "Mi app", perfil: "dsh-chat-assistant", contrato: "# Contrato" }],
      numeros: [{ iphone: PH, app: "miapp" }],
    },
  });
  await wa.seed();
  return { db, wa };
}

/** Las filas de una entidad, como objetos planos. */
async function rows(
  wa: Awaited<ReturnType<typeof montar>>["wa"],
  entity: string,
): Promise<Record<string, unknown>[]> {
  const c = wa.controllers[entity];
  assert(c, `el plugin trae la entidad ${entity}`);
  return (await c.query()).map(fila);
}

Deno.test("plugin whatsapp: al sembrar quedan creadas las apps y los números que se le piden", async () => {
  const { db, wa } = await montar();
  const numbers = await wa.numeros();
  assertEquals(
    numbers.map((n) => [n.iphone, n.app, n.tipo]),
    [[PH, "miapp", "prueba"]],
    "el número queda vinculado a su app",
  );
  const app = await wa.appDeNumero(PH);
  assertEquals(app?.nombre, "Mi app", "la app que atiende el número");
  assertEquals(app?.perfil, "dsh-chat-assistant", "con su perfil de bot");
  assertEquals(await wa.appDeNumero(PH2), null, "un número sin vincular no tiene app");
  await db.destroy();
});

Deno.test("plugin whatsapp: un número no se puede vincular a una app que no existe", async () => {
  const { db, wa } = await montar();
  let failure = "";
  try {
    await wa.vincularNumero({ iphone: PH2, app: "no-existe" });
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  assert(failure.includes("no-existe"), "se dice qué app falta");
  assertEquals((await wa.numeros()).length, 1, "el número no queda vinculado");
  await db.destroy();
});

Deno.test("plugin whatsapp: el mismo mensaje de Meta no se guarda dos veces", async () => {
  const { db, wa } = await montar();
  const incoming = { iphone: PH, waid: WAID, wamid: "wamid.1", texto: "hola" };
  const first = await wa.registrarEntrante(incoming);
  const segundo = await wa.registrarEntrante(incoming);
  assertEquals(first.nuevo, true, "el primero es nuevo");
  assertEquals(segundo.nuevo, false, "el reintento de Meta no es nuevo");
  assertEquals(segundo.mensaje.id, first.mensaje.id, "es el mismo mensaje");
  assertEquals((await rows(wa, "mensajes")).length, 1, "queda un solo mensaje");
  await db.destroy();
});

Deno.test("plugin whatsapp: el entrante abre la conversación con la ventana de 24 h abierta", async () => {
  const { db, wa } = await montar();
  const e = await wa.registrarEntrante({ iphone: PH, waid: WAID, wamid: "wamid.2", texto: "hola" });
  assertEquals(e.conversacion.estado, "abierta");
  assertEquals(await wa.ventanaAbierta(e.conversacion.id), true, "dentro de la ventana se puede escribir");
  const inside = new Date(Date.now() + 23 * 3600_000).toISOString();
  assertEquals(await wa.ventanaAbierta(e.conversacion.id, inside), true, "a las 23 h sigue abierta");
  const outside = new Date(Date.now() + 25 * 3600_000).toISOString();
  assertEquals(await wa.ventanaAbierta(e.conversacion.id, outside), false, "a las 25 h ya no");
  await db.destroy();
});

Deno.test("plugin whatsapp: vencida la ventana, el siguiente entrante abre otra conversación", async () => {
  const { db, wa } = await montar();
  const first = await wa.registrarEntrante({ iphone: PH, waid: WAID, wamid: "wamid.3", texto: "hola" });
  const despues = new Date(Date.now() + 25 * 3600_000).toISOString();
  const segundo = await wa.registrarEntrante({
    iphone: PH,
    waid: WAID,
    wamid: "wamid.4",
    texto: "sigo aquí",
    fh: despues,
  });
  assert(first.conversacion.id !== segundo.conversacion.id, "es otra conversación");
  const closed = await rows(wa, "conversaciones");
  assertEquals(closed.map((c) => c["estado"]).sort(), ["abierta", "cerrada"], "la vieja queda cerrada");
  await db.destroy();
});

Deno.test("plugin whatsapp: el estado de Meta se guarda en español y no retrocede", async () => {
  const { db, wa } = await montar();
  const e = await wa.registrarEntrante({ iphone: PH, waid: WAID, wamid: "wamid.5", texto: "hola" });
  await wa.guardarSaliente({ iconversacion: e.conversacion.id, texto: "respuesta", wamid: "wamid.SALIDA" });
  const enviado = await wa.actualizarEstado({ wamid: "wamid.SALIDA", status: "sent" });
  assertEquals(enviado?.estado, "enviado", "«sent» es «enviado»");
  const read = await wa.actualizarEstado({ wamid: "wamid.SALIDA", status: "read" });
  assertEquals(read?.estado, "leido", "«read» es «leido»");
  const tarde = await wa.actualizarEstado({ wamid: "wamid.SALIDA", status: "delivered" });
  assertEquals(tarde?.estado, "leido", "un «delivered» tardío no pisa el «leido»");
  assertEquals(
    await wa.actualizarEstado({ wamid: "wamid.NO-NUESTRO", status: "sent" }),
    null,
    "un id que no es nuestro no se toca",
  );
  await db.destroy();
});

Deno.test("plugin whatsapp: el historial sale en orden y con quién habló cada turno", async () => {
  const { db, wa } = await montar();
  const e = await wa.registrarEntrante({ iphone: PH, waid: WAID, wamid: "wamid.6", texto: "quiero un pizza" });
  await wa.guardarSaliente({ iconversacion: e.conversacion.id, texto: "te llevo una pizza" });
  const turns = await wa.historial(e.conversacion.id);
  assertEquals(turns.map(({ role, content }) => ({ role, content })), [
    { role: "user", content: "quiero un pizza" },
    { role: "assistant", content: "te llevo una pizza" },
  ]);
  await db.destroy();
});

Deno.test("plugin whatsapp: procesar el webhook guarda el evento crudo, el entrante y el estado", async () => {
  const { db, wa } = await montar();
  const webhook = {
    entry: [{
      changes: [{
        field: "messages",
        value: {
          metadata: { phone_number_id: PH },
          contacts: [{ wa_id: WAID, profile: { name: "Ana" } }],
          messages: [{ from: WAID, id: "wamid.7", type: "text", timestamp: "1700000000", text: { body: "hola" } }],
        },
      }],
    }],
  };
  const r = await wa.procesarWebhook(webhook);
  assertEquals([r.entrantes, r.nuevos.length, r.eventos], [1, 1, 1], "un entrante nuevo y un evento");
  assertEquals((await rows(wa, "eventos")).length, 1, "el evento crudo queda guardado");
  assertEquals(
    (await rows(wa, "mensajes")).filter((m) => m["direccion"] === "entrante").length,
    1,
    "el mensaje entrante queda guardado",
  );
  const contacts = await rows(wa, "contactos");
  assertEquals(contacts.map((c) => [c["waid"], c["nombre"]]), [[WAID, "Ana"]], "el contacto con su nombre");
  await db.destroy();
});

Deno.test("plugin whatsapp: un payload que no es un webhook de Meta se rechaza y no guarda nada", async () => {
  const { db, wa } = await montar();
  await assertRejects(() => wa.procesarWebhook({ entry: "no-es-una-lista" }), ValidationError);
  await assertRejects(() => wa.procesarWebhook(null), ValidationError);
  assertEquals((await rows(wa, "eventos")).length, 0, "no se guarda ningún evento");
  assertEquals((await rows(wa, "mensajes")).length, 0, "ni ningún mensaje");
  await db.destroy();
});

Deno.test("plugin whatsapp: el listado de una app sale con sus datos públicos (sin el contrato ni su configuración)", async () => {
  const { db, wa } = await montar();
  const apps = wa.controllers["apps"];
  assert(apps, "el plugin trae la tabla de apps");
  const listing = (await apps.list()).map(fila);
  assertEquals(listing.length, 1);
  const primera = listing[0];
  assert(primera, "el listado trae la app");
  const keys = Object.keys(primera);
  assert(keys.includes("slug") && keys.includes("nombre"), "el listado trae los datos públicos");
  assert(!keys.includes("contrato"), "el contrato no sale en el listado");
  assert(!keys.includes("jconfig"), "la configuración de la app no sale en el listado");
  await db.destroy();
});
