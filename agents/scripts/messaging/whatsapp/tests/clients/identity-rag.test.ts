/**
 * LA IDENTIDAD (el mapa usuario↔apps y el nombre) Y EL RAG COMPARTIDO (preferencias e interacciones).
 *
 * QUÉ se verifica (el QUÉ está en `specs/prueba-app.md`):
 *   - el mapa de una persona dice su NOMBRE y las apps con su nombre (no solo el id);
 *   - cambiar el nombre lo actualiza en el perfil del CRM y en el índice compartido (y el bot dice a quién);
 *   - si la API no confirma, el bot NO dice que el nombre quedó guardado;
 *   - lo que la persona hace en la app y sus preferencias quedan indexados en el índice COMPARTIDO;
 *   - indexar NUNCA rompe la conversación;
 *   - el bot habla con el nombre de quien escribe y con el contexto que ya hay del índice.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sign } from "../../src/gateway/signature.ts";
import { createEnrutador } from "../../src/agent/router.ts";
import { createAttemptsRegistry } from "../../src/core/attempts.ts";
import { createStorageOtp } from "../../src/clients/otp.ts";
import { createPending } from "../../src/core/pending.ts";
import { createClientsStorage } from "../../src/clients/clients.ts";
import { createQueueErrors } from "../../src/core/errors.ts";
import { readRegistry } from "../../src/gateway/branches.ts";
import { loadRegistry } from "../../src/gateway/branches.ts";
import { fromFileUrl } from "@std/path";
import { createTracking } from "../../src/payments/tracking.ts";
import { createClientIdentity } from "../../src/clients/identity.ts";
import { validName } from "../../src/clients/identity.ts";
import { personOf } from "../../src/clients/identity.ts";
import { contextDelProfile } from "../../src/clients/profile.ts";
import { guardianFalse, crmClientFalse } from "../gateway/_helpers.ts";
import { configOfTest } from "../gateway/_helpers.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import { identidadFalse } from "../gateway/_helpers.ts";
import { launcherFalse } from "../gateway/_helpers.ts";
import { profileFalse } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";
import type { PersonSystem } from "../../src/clients/identity.ts";

/** Un registro mínimo con la rama del nombre. */
const REGISTRY_NAME = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: false",
  "ramas:",
  "  - id: nombre",
  "    titulo: La persona dice su nombre",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: actualizar_nombre",
  "    api: false",
].join("\n");

Deno.test("identidad: el nombre va primero y las apps del mapa traen su nombre", () => {
  const person = personOf({
    iusuario: "573100000000",
    nombre: "Ana Ruiz",
    rol: "usuario",
    apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }, { iapp: "inbox" }],
    empresas: [{ iempresa: "demo", nombre: "App de ejemplo", rol: "agente" }],
  });
  assert(person, "el mapa se lee");
  assertEquals(person!.nombre, "Ana Ruiz", "el nombre está");
  assertEquals(person!.apps.length, 2);
  assertEquals(person!.apps[0]?.nombre, "App de ejemplo", "cada app dice su nombre, no solo su id");
  assertEquals(person!.apps[1]?.nombre, "inbox", "la que no trae nombre usa su id");
  assertEquals(person!.rol, "usuario");
});

Deno.test("identidad: el mapa de una persona sale de la API (y quien no está no inventa apps)", async () => {
  const crm = crmClientFalse({
    personas: {
      "573100000000": {
        iusuario: "573100000000",
        nombre: "Ana Ruiz",
        rol: "usuario",
        apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }],
      },
    },
  });
  const identidad = createClientIdentity(crm);
  const person = await identidad.persona("573100000000");
  assert(person, "la persona está en el registro del sistema");
  assertEquals(person!.nombre, "Ana Ruiz");
  assertEquals(person!.apps[0]?.nombre, "App de ejemplo");
  // Quien no está en el registro del sistema no es nadie del sistema: no hay mapa (ni apps inventadas).
  const nadie = await identidad.persona("573999999999");
  assertEquals(nadie, null);
});

Deno.test("identidad: el registro real tiene la rama del nombre (la detecta el clasificador, sin patrones)", () => {
  const registry = loadRegistry(fromFileUrl(new URL("../../config/branches.yml", import.meta.url)));
  assertEquals(registry.ramas.find((r) => r.id === "nombre")?.accion, "actualizar_nombre");
});

Deno.test("identidad: el nombre se valida por su FORMA (la extracción la hace el sub-agente, en cualquier idioma)", () => {
  assertEquals(validName("ana"), "Ana");
  assertEquals(validName("Juan Pérez"), "Juan Pérez");
  assertEquals(validName("Jean-Pierre"), "Jean-Pierre");
  assertEquals(validName("Ελένη"), "Ελένη", "cualquier alfabeto");
  assertEquals(validName(null), null);
  assertEquals(validName(""), null);
  assertEquals(validName("uno dos tres cuatro"), null, "más de tres palabras no es un nombre");
  assertEquals(validName("Ana123"), null, "con números no es un nombre");
  assertEquals(validName("rm -rf /"), null);
});

Deno.test("identidad: cambiar el nombre lo actualiza en el perfil del CRM y en el índice compartido", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const crm = crmClientFalse();
  const identidad = createClientIdentity(crm);
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: readRegistry(REGISTRY_NAME),
    lanzador: launcherFalse(),
    crm,
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: createTracking(cfg.archivoSeguimiento),
    identidad,
  });
  const ctx: CtxRama = {
    canal: "whatsapp",
    texto: "me llamo Ana",
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  };
  const r = await enrutador.enrutar(ctx);
  assert(r.respuesta, "el bot responde");
  assert(r.respuesta.includes("Ana"), "confirma con el nombre");
  const action = r.acciones.find((a) => a.tipo === "nombre_actualizado");
  assert(action, "se actualizó el nombre");
  assertEquals(action?.detalle?.["crm"], true, "llegó al perfil del CRM");
  assertEquals(action?.detalle?.["rag"], true, "llegó al índice compartido");
  assert(crm.llamadas.some((c) => String(c.datos["ruta"]).startsWith("/sistema/usuarios/")), "se lo pidió a la API");
});

Deno.test("identidad: si la API no confirma, el bot NO dice que el nombre quedó guardado", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const crm = crmClientFalse();
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: readRegistry(REGISTRY_NAME),
    lanzador: launcherFalse(),
    crm,
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: createTracking(cfg.archivoSeguimiento),
    identidad: identidadFalse({ nombre: { ok: false, error: "no tiene permiso" } }),
  });
  const r = await enrutador.enrutar({
    canal: "whatsapp",
    texto: "me llamo Ana",
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  assert(r.respuesta, "el bot responde");
  assert(!r.respuesta.includes("Anotado"), "no dice que quedó guardado si la API no lo confirmó");
  assert(r.respuesta.includes("Ana"), "pero lo usa en la conversación");
});

Deno.test("perfil: el contexto lleva lo que se sabe de la persona y lo que les gusta a los parecidos, sin lo interno", () => {
  const lines = contextDelProfile({
    preferencias: { favorito: "pizza hawaiana", riesgo: { intentos: 1 }, ultima_app: "demo" },
    parecidos: [{ score: 0.8, preferencias: { bebida: "limonada", riesgo: { intentos: 3 } } }],
  });
  assertEquals(lines.length, 2);
  assert(lines[0]!.includes("pizza hawaiana"));
  assert(lines[1]!.includes("limonada"));
  assert(lines.every((l) => !l.includes("riesgo") && !l.includes("ultima_app")), "lo interno no va al prompt");
  assertEquals(contextDelProfile(null), []);
  assertEquals(contextDelProfile({ preferencias: {}, parecidos: [] }), []);
});

/**
 * EL GATEWAY con la identidad y el índice: el bot habla con el nombre de quien escribe, con el contexto que
 * ya hay del índice, y lo que pasa en la conversación queda indexado.
 */
const SECRET = "app-secret-de-prueba";
const PH = "1522115044307992";

async function montarGateway() {
  const extras = await extrasGateway({ appSecret: SECRET, db: ":memory:" });
  const cfg = extras.cfg;
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato: la app de ejemplo" }],
      numeros: [{ iphone: PH, app: "demo" }],
    },
  });
  await wa.seed();
  const prompts: string[] = [];
  const queue = createQueue(2);
  const identidad = identidadFalse({
    personas: {
      "573100000000": {
        iusuario: "573100000000",
        nombre: "Ana Ruiz",
        rol: "usuario",
        apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }],
      } as PersonSystem,
    },
  });
  const profile = profileFalse({ preferencias: { aviso: "Prefiere que le avisen de los pedidos por WhatsApp" }, parecidos: [] });
  const gw = createGateway({
    ...extras,
    cfg,
    wa,
    apps: [],
    cola: queue,
    enviar: () => Promise.resolve({ ok: true, wamid: "wamid.OUT", error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (_perfil, prompt) => {
      prompts.push(prompt);
      return Promise.resolve("Hola, Ana.");
    },
    identidad,
    perfil: profile,
  });
  const post = async (body: unknown) => {
    const crudo = JSON.stringify(body);
    return await gw.fetch(
      new Request("http://t/webhook", {
        method: "POST",
        body: crudo,
        headers: { "x-hub-signature-256": await sign(crudo, SECRET) },
      }),
    );
  };
  return { db, gw, post, prompts, identidad, perfil: profile, cola: queue, drenar: () => queue.drenar(2000) };
}

function payload(from: string, id: string, text: string) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15551833219", phone_number_id: PH },
          contacts: [{ profile: { name: "Ana" }, wa_id: from }],
          messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
        },
      }],
    }],
  };
}

Deno.test("gateway: el bot habla con el nombre de quien escribe y con el contexto del perfil embebido", async () => {
  const { post, prompts, drenar, db } = await montarGateway();
  await post(payload("573100000000", "wamid.N", "hola"));
  await drenar();
  assertEquals(prompts.length, 1);
  assert(prompts[0]!.includes("Se llama Ana Ruiz"), "el prompt lleva el nombre (el nombre va primero)");
  assert(prompts[0]!.includes("Prefiere que le avisen de los pedidos"), "el prompt lleva el contexto del índice");
});

Deno.test("gateway: cada mensaje alimenta el perfil embebido de la persona (en el idioma que sea)", async () => {
  const { post, perfil: profile, drenar } = await montarGateway();
  await post(payload("573100000000", "wamid.I", "je voudrais deux pizzas"));
  await drenar();
  const a = profile.alimentados.find((x) => x.textos?.length);
  assert(a, "el perfil se alimenta");
  assertEquals(a.telefono, "573100000000");
  assertEquals(a.textos, ["je voudrais deux pizzas"]);
});
