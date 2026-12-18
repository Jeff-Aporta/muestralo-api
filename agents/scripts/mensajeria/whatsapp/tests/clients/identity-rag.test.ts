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
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { firmar } from "../../src/gateway/signature.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { fromFileUrl } from "@std/path";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { crearClienteIdentidad } from "../../src/clients/identity.ts";
import { nombreValido } from "../../src/clients/identity.ts";
import { personaDe } from "../../src/clients/identity.ts";
import { contextoDelPerfil } from "../../src/clients/profile.ts";
import { clienteCrmFalso } from "../gateway/_helpers.ts";
import { configDePrueba } from "../gateway/_helpers.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import { identidadFalso } from "../gateway/_helpers.ts";
import { lanzadorFalso } from "../gateway/_helpers.ts";
import { perfilFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";
import type { PersonaSistema } from "../../src/clients/identity.ts";

/** Un registro mínimo con la rama del nombre. */
const REGISTRO_NOMBRE = [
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
  const persona = personaDe({
    iusuario: "573100000000",
    nombre: "Ana Ruiz",
    rol: "usuario",
    apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }, { iapp: "inbox" }],
    empresas: [{ iempresa: "demo", nombre: "App de ejemplo", rol: "agente" }],
  });
  assert(persona, "el mapa se lee");
  assertEquals(persona!.nombre, "Ana Ruiz", "el nombre está");
  assertEquals(persona!.apps.length, 2);
  assertEquals(persona!.apps[0]?.nombre, "App de ejemplo", "cada app dice su nombre, no solo su id");
  assertEquals(persona!.apps[1]?.nombre, "inbox", "la que no trae nombre usa su id");
  assertEquals(persona!.rol, "usuario");
});

Deno.test("identidad: el mapa de una persona sale de la API (y quien no está no inventa apps)", async () => {
  const crm = clienteCrmFalso({
    personas: {
      "573100000000": {
        iusuario: "573100000000",
        nombre: "Ana Ruiz",
        rol: "usuario",
        apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }],
      },
    },
  });
  const identidad = crearClienteIdentidad(crm);
  const persona = await identidad.persona("573100000000");
  assert(persona, "la persona está en el registro del sistema");
  assertEquals(persona!.nombre, "Ana Ruiz");
  assertEquals(persona!.apps[0]?.nombre, "App de ejemplo");
  // Quien no está en el registro del sistema no es nadie del sistema: no hay mapa (ni apps inventadas).
  const nadie = await identidad.persona("573999999999");
  assertEquals(nadie, null);
});

Deno.test("identidad: el registro real tiene la rama del nombre (la detecta el clasificador, sin patrones)", () => {
  const registro = cargarRegistro(fromFileUrl(new URL("../../config/ramas.yml", import.meta.url)));
  assertEquals(registro.ramas.find((r) => r.id === "nombre")?.accion, "actualizar_nombre");
});

Deno.test("identidad: el nombre se valida por su FORMA (la extracción la hace el sub-agente, en cualquier idioma)", () => {
  assertEquals(nombreValido("ana"), "Ana");
  assertEquals(nombreValido("Juan Pérez"), "Juan Pérez");
  assertEquals(nombreValido("Jean-Pierre"), "Jean-Pierre");
  assertEquals(nombreValido("Ελένη"), "Ελένη", "cualquier alfabeto");
  assertEquals(nombreValido(null), null);
  assertEquals(nombreValido(""), null);
  assertEquals(nombreValido("uno dos tres cuatro"), null, "más de tres palabras no es un nombre");
  assertEquals(nombreValido("Ana123"), null, "con números no es un nombre");
  assertEquals(nombreValido("rm -rf /"), null);
});

Deno.test("identidad: cambiar el nombre lo actualiza en el perfil del CRM y en el índice compartido", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const crm = clienteCrmFalso();
  const identidad = crearClienteIdentidad(crm);
  const enrutador = crearEnrutador({
    cfg,
    registro: leerRegistro(REGISTRO_NOMBRE),
    lanzador: lanzadorFalso(),
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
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
  const accion = r.acciones.find((a) => a.tipo === "nombre_actualizado");
  assert(accion, "se actualizó el nombre");
  assertEquals(accion?.detalle?.["crm"], true, "llegó al perfil del CRM");
  assertEquals(accion?.detalle?.["rag"], true, "llegó al índice compartido");
  assert(crm.llamadas.some((c) => String(c.datos["ruta"]).startsWith("/sistema/usuarios/")), "se lo pidió a la API");
});

Deno.test("identidad: si la API no confirma, el bot NO dice que el nombre quedó guardado", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const crm = clienteCrmFalso();
  const enrutador = crearEnrutador({
    cfg,
    registro: leerRegistro(REGISTRO_NOMBRE),
    lanzador: lanzadorFalso(),
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    identidad: identidadFalso({ nombre: { ok: false, error: "no tiene permiso" } }),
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
  const lineas = contextoDelPerfil({
    preferencias: { favorito: "pizza hawaiana", riesgo: { intentos: 1 }, ultima_app: "demo" },
    parecidos: [{ score: 0.8, preferencias: { bebida: "limonada", riesgo: { intentos: 3 } } }],
  });
  assertEquals(lineas.length, 2);
  assert(lineas[0]!.includes("pizza hawaiana"));
  assert(lineas[1]!.includes("limonada"));
  assert(lineas.every((l) => !l.includes("riesgo") && !l.includes("ultima_app")), "lo interno no va al prompt");
  assertEquals(contextoDelPerfil(null), []);
  assertEquals(contextoDelPerfil({ preferencias: {}, parecidos: [] }), []);
});

/**
 * EL GATEWAY con la identidad y el índice: el bot habla con el nombre de quien escribe, con el contexto que
 * ya hay del índice, y lo que pasa en la conversación queda indexado.
 */
const SECRETO = "app-secret-de-prueba";
const PH = "1522115044307992";

async function montarGateway() {
  const extras = await extrasGateway({ appSecret: SECRETO, db: ":memory:" });
  const cfg = extras.cfg;
  const db = sqliteDatabase();
  const wa = crearWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato: la app de ejemplo" }],
      numeros: [{ iphone: PH, app: "demo" }],
    },
  });
  await wa.seed();
  const prompts: string[] = [];
  const cola = crearCola(2);
  const identidad = identidadFalso({
    personas: {
      "573100000000": {
        iusuario: "573100000000",
        nombre: "Ana Ruiz",
        rol: "usuario",
        apps: [{ iapp: "demo", nombre: "App de ejemplo", alcance: "todo" }],
      } as PersonaSistema,
    },
  });
  const perfil = perfilFalso({ preferencias: { aviso: "Prefiere que le avisen de los pedidos por WhatsApp" }, parecidos: [] });
  const gw = crearGateway({
    ...extras,
    cfg,
    wa,
    apps: [],
    cola,
    enviar: () => Promise.resolve({ ok: true, wamid: "wamid.OUT", error: null, codigo: null, intentos: 1, reintentable: false }),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (_perfil, prompt) => {
      prompts.push(prompt);
      return Promise.resolve("Hola, Ana.");
    },
    identidad,
    perfil,
  });
  const post = async (cuerpo: unknown) => {
    const crudo = JSON.stringify(cuerpo);
    return await gw.fetch(
      new Request("http://t/webhook", {
        method: "POST",
        body: crudo,
        headers: { "x-hub-signature-256": await firmar(crudo, SECRETO) },
      }),
    );
  };
  return { db, gw, post, prompts, identidad, perfil, cola, drenar: () => cola.drenar(2000) };
}

function payload(from: string, id: string, texto: string) {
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
          messages: [{ from, id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: texto } }],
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
  const { post, perfil, drenar } = await montarGateway();
  await post(payload("573100000000", "wamid.I", "je voudrais deux pizzas"));
  await drenar();
  const a = perfil.alimentados.find((x) => x.textos?.length);
  assert(a, "el perfil se alimenta");
  assertEquals(a.telefono, "573100000000");
  assertEquals(a.textos, ["je voudrais deux pizzas"]);
});
