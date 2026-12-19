/**
 * EL EMISOR DEL REPO SALE POR EL BUS (no por una llamada directa al servicio).
 *
 * - El emisor (`scripts/enviar.ts`) pide al BUS que mande el mensaje, y solo al bus.
 * - De punta a punta: el bus DE VERDAD (la CLI del perfil) contra un SERVICIO FALSO (nunca a Meta): el
 *   servicio recibe el `POST /enviar` con el `app` de la app, y el mensaje queda registrado en la base de la
 *   app (con su `wamid` y su `hash`).
 */
import { assert, assertEquals } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "@std/path";
import { enviarConBus } from "../../scripts/send.ts";

/** El registro del sistema de la prueba: una app y la identidad del destinatario (nada de números de verdad). */
function registroDePrueba(ruta: string, baseApp: string, destino: string): void {
  const db = new DatabaseSync(ruta);
  db.exec(`
CREATE TABLE IF NOT EXISTS sis_apps (iapp TEXT PRIMARY KEY, nombre TEXT NOT NULL, repo TEXT, rutas TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'activa', fhcre TEXT NOT NULL, fhact TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sis_identidades (iidentidad TEXT PRIMARY KEY, canal TEXT NOT NULL, tipo TEXT NOT NULL, id_externo TEXT NOT NULL, iusuario TEXT, iapp TEXT, activo INTEGER NOT NULL DEFAULT 1, fhcre TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sis_accesos (iacceso TEXT PRIMARY KEY, iusuario TEXT, canal TEXT NOT NULL, id_externo TEXT NOT NULL, iapp TEXT, alcance TEXT NOT NULL DEFAULT 'inbox', fhdesde TEXT NOT NULL, fhhasta TEXT NOT NULL, estado TEXT NOT NULL DEFAULT 'activo', fhrevocado TEXT, motivo TEXT, concedido_por TEXT, fhcre TEXT NOT NULL);
`);
  const ahora = new Date().toISOString();
  db.prepare("INSERT OR REPLACE INTO sis_apps (iapp, nombre, repo, rutas, estado, fhcre, fhact) VALUES (?,?,?,?,?,?,?)")
    .run("chat-assistant", "Chat Assistant", ".", JSON.stringify({ base: dirname(baseApp), db: baseApp }), "activa", ahora, ahora);
  db.prepare("INSERT OR REPLACE INTO sis_identidades (iidentidad, canal, tipo, id_externo, iusuario, iapp, activo, fhcre) VALUES (?,?,?,?,?,?,?,?)")
    .run("id-de-prueba", "wpp", "usuario", destino, "usr_jeff", null, 1, ahora);
  db.close();
}

Deno.test("enviar: el emisor del repo pide al BUS que mande el mensaje (y a nadie más)", async () => {
  const llamadas: string[][] = [];
  const r = await enviarConBus(["573000000000", "hola", "desde", "la", "prueba"], {
    env: { WA_APP: "chat-assistant" },
    corredor: async (args) => {
      llamadas.push(args);
      return { codigo: 0, stdout: JSON.stringify({ ok: true, iapp: "chat-assistant", id_externo: "wamid.TEST.1" }), stderr: "" };
    },
  });
  assert(r.ok, r.error ?? "el bus debería haber answered");
  assertEquals(llamadas.length, 1, "el emisor llama al bus UNA vez");
  assertEquals(llamadas[0], [
    "enviar",
    "--canal=wpp",
    "--appid=chat-assistant",
    "--a=573000000000",
    "--texto=hola desde la prueba",
  ]);
});

Deno.test("enviar: el emisor NO habla con el servicio (no hay ninguna llamada propia)", async () => {
  // La ruta va con el fichero (no con el cwd): las pruebas se pueden lanzar desde el repo o desde el bot.
  const fuente = await Deno.readTextFile(new URL("../../scripts/send.ts", import.meta.url));
  assert(fuente.includes("enviarPorBus"), "el emisor sale por el bus");
  assert(!fuente.includes("fetch("), "el emisor no hace peticiones HTTP propias");
  assert(!fuente.includes('"x-admin-token"'), "el emisor no llama al servicio con el token de administración");
});

Deno.test("enviar: de punta a punta, el bus llama al servicio y el mensaje queda en la base de la app", async () => {
  const tmp = await Deno.makeTempDir({ prefix: "bus-prueba-" });
  const crm = join(tmp, "sistema.sqlite");
  const baseApp = join(tmp, "db", "chat-assistant.sqlite");
  const destino = "573000000000"; // un número inventado: nada sale de esta máquina
  registroDePrueba(crm, baseApp, destino);
  // EL SERVICIO FALSO (el transporte del bus): anota lo que le llega y responde «enviado».
  const recibidas: { ruta: string; cuerpo: Record<string, unknown> }[] = [];
  const servidor = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, async (req) => {
    const cuerpo = await req.json() as Record<string, unknown>;
    recibidas.push({ ruta: new URL(req.url).pathname, cuerpo });
    return Response.json({ ok: true, wamid: "wamid.TEST.1" });
  });
  const url = `http://127.0.0.1:${(servidor.addr as { port: number }).port}`;
  const antes = ["MESSAGE_BUS_CRM_BASE", "WA_SERVICIO_URL", "WA_ADMIN_TOKEN"].map((k) => [k, Deno.env.get(k)] as const);
  try {
    Deno.env.set("MESSAGE_BUS_CRM_BASE", crm);
    Deno.env.set("WA_SERVICIO_URL", url);
    Deno.env.set("WA_ADMIN_TOKEN", "token-de-prueba");
    const r = await enviarConBus([destino, "hola desde la prueba"], { env: { WA_APP: "chat-assistant" } });
    assert(r.ok, r.error ?? "el bus debería haber enviado");
    // EL SERVICIO RECIBIÓ EL `POST /enviar` (el bus es el que llama; el emisor no).
    assertEquals(recibidas.length, 1, "el servicio recibe UNA llamada");
    assertEquals(recibidas[0].ruta, "/enviar");
    assertEquals(recibidas[0].cuerpo["para"], destino);
    assertEquals(recibidas[0].cuerpo["texto"], "hola desde la prueba");
    assertEquals(recibidas[0].cuerpo["app"], "chat-assistant", "el número de salida lo decide la app");
    // Y EL MENSAJE QUEDÓ REGISTRADO en la base de la app (con el `wamid` y su `hash`).
    const db = new DatabaseSync(baseApp, { readOnly: true });
    const mensajes = db.prepare("SELECT tdespacio, iref, id_externo, estado FROM com_mensajes").all() as Record<string, unknown>[];
    assertEquals(mensajes.length, 1, "el mensaje queda en `com_mensajes`");
    assertEquals(mensajes[0]!["tdespacio"], "chat-assistant");
    assertEquals(mensajes[0]!["id_externo"], "wamid.TEST.1");
    assertEquals(mensajes[0]!["estado"], "enviado");
    const companion = db.prepare("SELECT clave, wamid, hash, estado FROM whatsapp_mensajes").all() as Record<string, unknown>[];
    assertEquals(companion.length, 1, "y en su companion `whatsapp_mensajes`");
    assertEquals(companion[0]!["wamid"], "wamid.TEST.1");
    assert(String(companion[0]!["hash"] ?? "").length > 0, "el companion lleva su `hash` de idempotencia");
    assertEquals(companion[0]!["estado"], "enviado");
    db.close();
  } finally {
    servidor.shutdown();
    for (const [k, v] of antes) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
    await Deno.remove(tmp, { recursive: true });
  }
});
