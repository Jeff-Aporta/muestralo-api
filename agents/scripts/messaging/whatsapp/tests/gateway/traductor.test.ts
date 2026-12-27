/**
 * EL TRADUCTOR (Meta ↔ mensaje de DER): un ejemplo inventado de CADA tipo que Meta nos manda y de CADA tipo que enviamos,
 * y una prueba por cada regla (si se quita la regla, su prueba se pone en rojo).
 *
 * Los teléfonos, los ids y los textos son inventados (el repo es público).
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { ajustarA, CAPACIDADES, contenidoDe, estadoDeEntregas, ZMensaje } from "../../src/gateway/contrato.ts";
import type { Capacidades, Contenido } from "../../src/gateway/contrato.ts";
import { validateBody } from "../../src/gateway/meta-doble.ts";
import {
  adaptarAlCanal,
  toMessage,
  aMeta,
  fileOfRaw,
  cuerpoLeido,
  cuerpoPlantilla,
  deSolicitudCrm,
  stateOfMeta,
  metaTime,
  optionId,
  readOptionId,
  readSendAnswer,
  readWebhook,
  normalizarWebhook,
  splitText,
  traducirEntrante,
  translateState,
  variantes,
} from "../../src/gateway/traductor.ts";
import type { Entrante } from "../../src/gateway/traductor.ts";

const CUSTOMER = "573000001001";
const NEGOCIO = "573000001002";
const ISO = "2026-12-24T15:30:00.000Z";
const TS = String(Date.parse(ISO) / 1000);
const CTX = { id: "m-entrante-1", iempresa: "demo", ichat: "chat-1", fhcre: "2026-12-24T15:30:09.000Z" };
const PERFILES = [{ profile: { name: "Ana Inventada" }, wa_id: CUSTOMER }];

/** Un mensaje entrante como lo manda Meta (con lo propio del tipo encima). */
const entrante = (extra: Record<string, unknown>, id = "wamid.ENT1") => ({ from: CUSTOMER, id, timestamp: TS, ...extra });

/** Traduce un mensaje de Meta y comprueba que el mensaje de DER que sale VALIDA con `ZMensaje`. */
function traducir(m: Record<string, unknown>): { e: Entrante; mensaje: ReturnType<typeof toMessage> } {
  const e = traducirEntrante(m, PERFILES);
  assert(e, "el mensaje se tiene que poder identificar");
  const message = toMessage(e, CTX);
  const valida = ZMensaje.safeParse(message);
  assert(valida.success, valida.success ? "" : valida.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "));
  return { e, mensaje: message };
}

/** Lo que sale hacia Meta: todos los mensajes, y cada uno pasa por el doble estricto de Meta. */
function send(contenido: Contenido, options: Parameters<typeof aMeta>[2] = { idMensaje: "m1" }, destino = CUSTOMER) {
  const out = aMeta(contenido, destino, options);
  assert(out.ok, out.ok ? "" : out.error);
  for (const en of out.envios) {
    const juicio = validateBody(en.cuerpo);
    assert(juicio.ok, juicio.ok ? "" : `el doble de Meta lo rechaza: ${juicio.error.message} ${juicio.error.details}`);
  }
  return out;
}

/** Lo que Meta entregaría al cliente de un cuerpo que mandamos: el mismo mensaje, ahora como entrante. */
const comoLlegaria = (cuerpo: Record<string, unknown>, id = "wamid.IDA") => {
  const { messaging_product: _p, recipient_type: _r, to: _t, recipient: _re, context: _c, ...resto } = cuerpo;
  return entrante(resto, id);
};

// ───────────────────────────────────────────────────────── ENTRADA: cada tipo que Meta nos manda

Deno.test("entrada: texto", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "text", text: { body: "Hola, ¿tienen mesa para dos?" } }));
  assertEquals([e.tipo, e.texto, e.legible, e.tipoCanal, e.conocido, e.de, e.nombre, e.iexterno], ["texto", "Hola, ¿tienen mesa para dos?", "Hola, ¿tienen mesa para dos?", "text", true, CUSTOMER, "Ana Inventada", "wamid.ENT1"]);
  assertEquals([message.tipo, message.direccion, message.origen, message.estado, message.texto], ["texto", "entrante", "cliente", "recibido", "Hola, ¿tienen mesa para dos?"]);
});

Deno.test("entrada: botón de respuesta (interactive.button_reply) con el id que armamos", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "interactive", interactive: { type: "button_reply", button_reply: { id: "opn:m-saliente-7:2", title: "A domicilio" } } }));
  assertEquals([e.tipo, e.legible, e.eleccion?.via, e.eleccion?.idmensaje, e.eleccion?.orden], ["eleccion", "A domicilio", "boton", "m-saliente-7", 2]);
  // En el contrato: es la elección de la opción 2 del mensaje m-saliente-7.
  assertEquals(message.ireply, "m-saliente-7");
  assertEquals(message.opciones, [{ orden: 2, titulo: "A domicilio", descripcion: null, seccion: null, elegida: true, irespuesta: CTX.id, via: "boton", fheleccion: ISO }]);
});

Deno.test("entrada: fila de lista (interactive.list_reply) con su descripción", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "opn:m-saliente-8:5", title: "Bandeja paisa", description: "Con arepa y huevo" } } }));
  assertEquals([e.tipo, e.legible, e.eleccion?.via, e.eleccion?.orden], ["eleccion", "Bandeja paisa", "lista", 5]);
  assertEquals([message.opciones[0]?.descripcion, message.opciones[0]?.via, message.ireply], ["Con arepa y huevo", "lista", "m-saliente-8"]);
});

Deno.test("entrada: botón de plantilla (type button)", () => {
  const { e } = traducir(entrante({ type: "button", button: { text: "Confirmar", payload: "confirmar-1" } }));
  assertEquals([e.tipo, e.legible, e.eleccion?.id, e.eleccion?.idmensaje, e.eleccion?.orden], ["eleccion", "Confirmar", "confirmar-1", null, 1]);
});

Deno.test("entrada: imagen con pie", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "image", image: { id: "5550001", mime_type: "image/jpeg", sha256: "abc", caption: "Mi pedido" } }));
  assertEquals([e.tipo, e.legible, e.texto], ["imagen", "Mi pedido", null]);
  assertEquals(message.archivos, [{ orden: 1, iarchivo: "5550001", clase: "imagen", pie: "Mi pedido", segundos: null, nombre: null, mime: "image/jpeg", bytes: null }]);
});

Deno.test("entrada: nota de voz (audio con voice: true) es un audio", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "audio", audio: { id: "5550002", mime_type: "audio/ogg; codecs=opus", voice: true } }));
  assertEquals([e.tipo, e.legible, message.archivos[0]?.clase, message.archivos[0]?.iarchivo], ["audio", null, "audio", "5550002"]);
  assertEquals(fileOfRaw(e.crudo), { iarchivo: "5550002", clase: "audio" });
});

Deno.test("entrada: video con pie", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "video", video: { id: "5550003", mime_type: "video/mp4", caption: "Así quedó" } }));
  assertEquals([e.tipo, e.legible, message.archivos[0]?.clase, message.archivos[0]?.mime], ["video", "Así quedó", "video", "video/mp4"]);
});

Deno.test("entrada: documento con nombre y pie", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "document", document: { id: "5550004", mime_type: "application/pdf", filename: "comprobante.pdf", caption: "El soporte" } }));
  assertEquals([e.tipo, e.legible], ["documento", "El soporte"]);
  assertEquals([message.archivos[0]?.nombre, message.archivos[0]?.pie, message.archivos[0]?.clase], ["comprobante.pdf", "El soporte", "documento"]);
});

Deno.test("entrada: sticker", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "sticker", sticker: { id: "5550005", mime_type: "image/webp", animated: false } }));
  assertEquals([e.tipo, e.legible, message.archivos[0]?.clase], ["sticker", null, "sticker"]);
});

Deno.test("entrada: ubicación con nombre y dirección", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "location", location: { latitude: 6.2442, longitude: -75.5812, name: "Parque Inventado", address: "Calle 1 # 2-3" } }));
  assertEquals([e.tipo, e.legible], ["ubicacion", "Parque Inventado"]);
  assertEquals(message.ubicacion, { lat: 6.2442, lng: -75.5812, nombre: "Parque Inventado", direccion: "Calle 1 # 2-3" });
});

Deno.test("entrada: ubicación sin nombre (el texto legible queda vacío, como siempre)", () => {
  const { e, mensaje: message } = traducir(entrante({ type: "location", location: { latitude: 1, longitude: 2 } }));
  assertEquals([e.legible, message.ubicacion?.nombre], [null, null]);
});

Deno.test("entrada: tarjeta de contacto con dos teléfonos, y otro contacto sin teléfono", () => {
  const { e, mensaje: message } = traducir(entrante({
    type: "contacts",
    contacts: [
      { name: { formatted_name: "Luis Inventado", first_name: "Luis" }, phones: [{ phone: "+57 300 000 1003", wa_id: "573000001003", type: "CELL" }, { phone: "3000001004", type: "HOME" }] },
      { name: { formatted_name: "Sin Telefono" } },
    ],
  }));
  assertEquals([e.tipo, e.legible], ["contacto", null]);
  assertEquals(message.contactos, [
    { orden: 1, nombre: "Luis Inventado", telefono: "573000001003" },
    { orden: 2, nombre: "Luis Inventado", telefono: "3000001004" },
    { orden: 3, nombre: "Sin Telefono", telefono: "" },
  ]);
});

Deno.test("entrada: reacción con emoji, y quitarla (sin emoji)", () => {
  const puesta = traducir(entrante({ type: "reaction", reaction: { message_id: "wamid.NUESTRO", emoji: "👍" } }));
  assertEquals([puesta.e.tipo, puesta.e.legible, puesta.mensaje.reaccion], ["reaccion", "👍", { idestino: "wamid.NUESTRO", emoji: "👍" }]);
  const quitada = traducir(entrante({ type: "reaction", reaction: { message_id: "wamid.NUESTRO" } }, "wamid.ENT2"));
  assertEquals([quitada.e.legible, quitada.mensaje.reaccion?.emoji], [null, ""]);
});

Deno.test("entrada: una respuesta citando un mensaje guarda el wamid citado", () => {
  const { e } = traducir(entrante({ type: "text", text: { body: "sí" }, context: { from: NEGOCIO, id: "wamid.CITADO" } }));
  assertEquals(e.citaExterna, "wamid.CITADO");
});

Deno.test("entrada: sin id o sin remitente no es un mensaje que se pueda contestar", () => {
  assertEquals(traducirEntrante({ type: "text", text: { body: "x" } }), null);
  assertEquals(traducirEntrante({ id: "wamid.X", type: "text", text: { body: "x" } }), null);
  assertEquals(traducirEntrante("no soy un mensaje"), null);
  assertEquals(traducirEntrante(null), null);
});

// ───────────────────────────────────────────────────────── REGLA 1: lo desconocido se guarda crudo y no rompe

Deno.test("regla 1: un tipo que no conocemos se guarda crudo, sin contenido y sin romper", () => {
  const crudo = entrante({ type: "order", order: { catalog_id: "cat-1", product_items: [{ product_retailer_id: "p1", quantity: 2 }] } }, "wamid.RARO");
  const { e, mensaje: message } = traducir(crudo);
  assertEquals([e.conocido, e.tipoCanal, e.legible, e.contenido], [false, "order", null, {}]);
  assertEquals(e.crudo, crudo);
  assertEquals([message.tipo, message.texto, message.entregas[0]?.iexterno], ["texto", null, "wamid.RARO"]);
});

Deno.test("regla 1: un tipo conocido con el cuerpo roto tampoco rompe (se guarda crudo)", () => {
  for (const roto of [{ type: "text" }, { type: "image", image: {} }, { type: "location", location: { latitude: "x" } }, { type: "interactive", interactive: { type: "nfm_reply" } }, { type: "contacts", contacts: [] }, { type: "reaction", reaction: {} }]) {
    const { e } = traducir(entrante(roto, "wamid.ROTO"));
    assertEquals(e.conocido, false, JSON.stringify(roto));
  }
});

Deno.test("regla 1: en un webhook, un mensaje raro no impide leer los demás", () => {
  const payload = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111", display_phone_number: "15550000001" }, contacts: PERFILES, messages: [entrante({ type: "system", system: { body: "x" } }, "wamid.A"), 7, entrante({ type: "text", text: { body: "hola" } }, "wamid.B")] } }, { field: "raro", value: "no es un objeto" }, "tampoco"] }, null] };
  const cambios = readWebhook(payload);
  assertEquals(cambios.map((c) => c.campo), ["messages", "raro"]);
  assertEquals(cambios[0]?.entrantes.map((m) => [m.iexterno, m.conocido]), [["wamid.A", false], ["wamid.B", true]]);
  assertEquals([cambios[0]?.iphone, cambios[0]?.display], ["111", "15550000001"]);
  assertEquals(readWebhook("nada"), []);
  assertEquals(readWebhook({ entry: "x" }), []);
});

// ───────────────────────────────────────────────────────── REGLA 3: la hora y el estado son los de Meta

Deno.test("regla 3: la hora del mensaje es la que registró Meta, no la nuestra", () => {
  const { mensaje: message } = traducir(entrante({ type: "text", text: { body: "hola" } }));
  assertEquals([message.fhenvio, message.hora, message.entregas[0]?.fhenviado], [ISO, ISO, ISO]);
  assertNotEquals(message.hora, CTX.fhcre);
  assertEquals(metaTime(Number(TS)), ISO);
});

Deno.test("regla 3: sin hora de Meta no se inventa una: queda vacía y solo `hora` cae a la de llegada", () => {
  for (const without of [undefined, "0", "nada", -5, "99999999999999999"]) {
    const m = { from: CUSTOMER, id: "wamid.SIN", type: "text", text: { body: "hola" }, ...(without === undefined ? {} : { timestamp: without }) };
    const { e, mensaje: message } = traducir(m);
    assertEquals([e.hora, message.fhenvio, message.entregas[0]?.fhenviado, message.hora], [null, null, null, CTX.fhcre], String(without));
  }
});

Deno.test("regla 3: el estado del mensaje sale de sus entregas (el contrato), no de lo que creamos", () => {
  const { mensaje: message } = traducir(entrante({ type: "text", text: { body: "hola" } }));
  assertEquals(estadoDeEntregas(message.entregas), "recibido");
  assertEquals(message.estado, estadoDeEntregas(message.entregas));
});

Deno.test("regla 3: un aviso de estado trae el estado y la hora de Meta", () => {
  const aviso = (status: string, extra: Record<string, unknown> = {}) => translateState({ id: "wamid.SAL1", status, timestamp: TS, recipient_id: CUSTOMER, ...extra });
  assertEquals([aviso("sent")?.estado, aviso("delivered")?.estado, aviso("read")?.estado, aviso("failed")?.estado], ["enviado", "entregado", "leido", "fallido"]);
  assertEquals([aviso("read")?.hora, aviso("read")?.iexterno, aviso("read")?.destinatario], [ISO, "wamid.SAL1", CUSTOMER]);
  assertEquals(aviso("read", { timestamp: undefined })?.hora, null);
});

Deno.test("regla 3: un estado que Meta estrene (deleted, warning) no es un fallo", () => {
  assertEquals(stateOfMeta("deleted"), null);
  assertEquals(stateOfMeta("warning"), null);
  assertEquals(translateState({ id: "wamid.X", status: "deleted", timestamp: TS })?.estado, null);
  assertEquals(translateState({ id: "wamid.X" }), null);
  assertEquals(translateState(5), null);
});

Deno.test("regla 3: un fallido trae el error de Meta y su motivo en el contrato", () => {
  const withIt = (code: number) => translateState({ id: "wamid.F", status: "failed", timestamp: TS, errors: [{ code, title: "Titulo de Meta" }] });
  assertEquals(withIt(131047)?.error, "131047 Titulo de Meta");
  assertEquals([withIt(131047)?.motivo, withIt(131026)?.motivo, withIt(131000)?.motivo], ["ventana_cerrada", "destinatario_invalido", "rechazado"]);
  assertEquals(translateState({ id: "wamid.F", status: "read" })?.motivo, null);
});

Deno.test("regla 3: el webhook entrega los estados con la hora de Meta", () => {
  const payload = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, statuses: [{ id: "wamid.SAL1", status: "delivered", timestamp: TS, recipient_id: CUSTOMER }, { id: "wamid.SAL1", status: "read", timestamp: String(Number(TS) + 60) }] } }] }] };
  const [cambio] = readWebhook(payload);
  assertEquals(cambio?.estados.map((s) => [s.estado, s.hora]), [["entregado", ISO], ["leido", "2026-12-24T15:31:00.000Z"]]);
});

// ───────────────────────────────────────────────────────── SALIDA: cada tipo que enviamos, y la ida y vuelta

/** Los contenidos de ejemplo de cada tipo que enviamos. */
const EJEMPLOS: Record<string, Contenido> = {
  texto: { texto: "Su pedido sale en 20 minutos." },
  imagen: { archivos: [{ iarchivo: "7770001", clase: "imagen", pie: "La carta de hoy" }] },
  audio: { archivos: [{ iarchivo: "7770002", clase: "audio" }] },
  video: { archivos: [{ iarchivo: "7770003", clase: "video", pie: "Así lo preparamos" }] },
  documento: { archivos: [{ iarchivo: "7770004", clase: "documento", nombre: "carta.pdf", pie: "Catálogo" }] },
  sticker: { archivos: [{ iarchivo: "7770005", clase: "sticker" }] },
  ubicacion: { ubicacion: { lat: 6.2442, lng: -75.5812, nombre: "Sede Inventada", direccion: "Calle 1 # 2-3" } },
  contacto: { contactos: [{ nombre: "Caja Inventada", telefono: "573000001005" }, { nombre: "Caja Inventada", telefono: "3000001006" }] },
  reaccion: { reaccion: { idestino: "wamid.DEL.CLIENTE", emoji: "❤️" } },
};

Deno.test("salida + ida y vuelta: cada tipo que enviamos llega como lo mandamos, sin perder datos", () => {
  for (const [nombre, contenido] of Object.entries(EJEMPLOS)) {
    const out = send(contenido);
    assertEquals(out.envios.length, 1, nombre);
    // Lo que Meta entregaría al cliente, leído de vuelta: el mismo contenido.
    const vuelta = traducirEntrante(comoLlegaria(out.envios[0]!.cuerpo));
    assert(vuelta?.conocido, nombre);
    assertEquals(vuelta.contenido, contenido, nombre);
  }
});

Deno.test("salida: el texto y su tipo guardado", () => {
  const s = send(EJEMPLOS["texto"]!);
  assertEquals(s.envios.map((e) => [e.tipo, e.texto, e.cuerpo["to"]]), [["text", "Su pedido sale en 20 minutos.", CUSTOMER]]);
  assertEquals((s.envios[0]!.cuerpo["text"] as Record<string, unknown>)["preview_url"], false);
});

Deno.test("salida: un archivo lleva su media_id, su pie y su nombre", () => {
  const doc = send(EJEMPLOS["documento"]!).envios[0]!.cuerpo;
  assertEquals([doc["type"], doc["document"]], ["document", { id: "7770004", caption: "Catálogo", filename: "carta.pdf" }]);
  assertEquals(send(EJEMPLOS["imagen"]!).envios[0]!.tipo, "image");
});

Deno.test("salida: el id del archivo se traduce al media_id de Meta cuando hace falta", () => {
  const s = send(EJEMPLOS["imagen"]!, { idMensaje: "m1", mediaDe: (id) => `META-${id}` });
  assertEquals((s.envios[0]!.cuerpo["image"] as { id: string }).id, "META-7770001");
  const without = aMeta(EJEMPLOS["imagen"]!, CUSTOMER, { idMensaje: "m1", mediaDe: () => null });
  assertEquals(without.ok, false);
});

Deno.test("salida: el texto es el pie del primer archivo que lo admite; un audio no lleva pie y no se pierde", () => {
  const imagen = send({ texto: "Mire la carta", archivos: [{ iarchivo: "1", clase: "imagen" }] });
  assertEquals(imagen.envios.map((e) => e.tipo), ["image"]);
  assertEquals((imagen.envios[0]!.cuerpo["image"] as Record<string, unknown>)["caption"], "Mire la carta");
  // Un sticker con texto: el sticker y luego el texto (el sticker no admite pie).
  const sticker = send({ texto: "Gracias", archivos: [{ iarchivo: "2", clase: "sticker" }] });
  assertEquals(sticker.envios.map((e) => e.tipo), ["sticker", "text"]);
  // Un audio con pie: el audio y su pie aparte.
  const audio = send({ archivos: [{ iarchivo: "3", clase: "audio", pie: "Nota para usted" }] });
  assertEquals(audio.envios.map((e) => [e.tipo, e.texto]), [["audio", ""], ["text", "Nota para usted"]]);
});

Deno.test("salida: dos archivos son dos mensajes y van en orden", () => {
  const s = send({ archivos: [{ iarchivo: "1", clase: "imagen", pie: "uno" }, { iarchivo: "2", clase: "video", pie: "dos" }] });
  assertEquals(s.envios.map((e) => [e.orden, e.tipo]), [[1, "image"], [2, "video"]]);
});

Deno.test("salida: la ubicación y los contactos (una tarjeta por persona, con todos sus teléfonos)", () => {
  assertEquals(send(EJEMPLOS["ubicacion"]!).envios[0]!.cuerpo["location"], { latitude: 6.2442, longitude: -75.5812, name: "Sede Inventada", address: "Calle 1 # 2-3" });
  const tarjeta = send(EJEMPLOS["contacto"]!).envios[0]!.cuerpo["contacts"];
  assertEquals(tarjeta, [{
    name: { formatted_name: "Caja Inventada", first_name: "Caja Inventada" },
    phones: [{ phone: "+573000001005", type: "CELL", wa_id: "573000001005" }, { phone: "3000001006", type: "CELL" }],
  }]);
  const dos = send({ contactos: [{ nombre: "A", telefono: "1" }, { nombre: "B", telefono: "2" }] }).envios[0]!.cuerpo["contacts"] as unknown[];
  assertEquals(dos.length, 2);
});

Deno.test("salida: la reacción va sola, apunta al wamid y quitarla (emoji vacío) vale", () => {
  const s = send(EJEMPLOS["reaccion"]!, { idMensaje: "m1", wamidDe: (id) => id === "m-cliente-3" ? "wamid.CLIENTE3" : null });
  assertEquals((s.envios[0]!.cuerpo["reaction"] as Record<string, unknown>)["message_id"], "wamid.DEL.CLIENTE");
  const traducida = send({ reaccion: { idestino: "m-cliente-3", emoji: "" } }, { idMensaje: "m1", wamidDe: (id) => id === "m-cliente-3" ? "wamid.CLIENTE3" : null });
  assertEquals(traducida.envios[0]!.cuerpo["reaction"], { message_id: "wamid.CLIENTE3", emoji: "" });
  // Una reacción con texto no es un contenido válido.
  assertEquals(aMeta({ reaccion: { idestino: "x", emoji: "👍" }, texto: "hola" }, CUSTOMER).ok, false);
});

Deno.test("salida: la reacción que pide el CRM llega con el id de Meta entero, que pasa de 40 caracteres", () => {
  const wamid = `wamid.${"HBgMNTczMDAwMDAxMDA1".repeat(3)}`;
  const p = deSolicitudCrm({ tipo: "reaccion", idMensaje: wamid, emoji: "👍" });
  if (p.tipo !== "contenido") throw new Error(p.tipo);
  assertEquals(send(p.contenido, { idMensaje: "m1", ...p.opciones }).envios[0]!.cuerpo["reaction"], { message_id: wamid, emoji: "👍" });
});

Deno.test("salida: citar un mensaje pone su wamid en el contexto del primer envío", () => {
  const s = send({ texto: "Claro que sí", ireply: "m-cliente-3" }, { idMensaje: "m1", wamidDe: () => "wamid.CLIENTE3" });
  assertEquals(s.envios[0]!.cuerpo["context"], { message_id: "wamid.CLIENTE3" });
  const literal = send({ texto: "Claro que sí" }, { citar: "wamid.ENT9" });
  assertEquals(literal.envios[0]!.cuerpo["context"], { message_id: "wamid.ENT9" });
  assertEquals(send({ texto: "sin cita" }).envios[0]!.cuerpo["context"], undefined);
});

Deno.test("salida: un usuario con username (BSUID) se contesta por `recipient`", () => {
  const s = send({ texto: "hola" }, { idMensaje: "m1" }, "CO.2067729293934085");
  assertEquals([s.envios[0]!.cuerpo["recipient"], s.envios[0]!.cuerpo["to"]], ["CO.2067729293934085", undefined]);
  const [primera, segunda] = variantes(s.envios[0]!.cuerpo);
  assertEquals([primera?.["recipient"], segunda?.["to"], segunda?.["recipient"]], ["CO.2067729293934085", "CO.2067729293934085", undefined]);
  assertEquals(variantes(send({ texto: "hola" }).envios[0]!.cuerpo).length, 1);
});

Deno.test("salida: un texto más largo de lo que Meta admite sale en trozos", () => {
  const largo = `${"a".repeat(3000)}\n\n${"b".repeat(3000)}`;
  const s = send({ texto: largo });
  assertEquals(s.envios.length, 2);
  assert(s.envios.every((e) => e.texto.length <= 4000));
  assertEquals(splitText(`${"a".repeat(30)}\n\n${"b".repeat(30)}`, 40), ["a".repeat(30), "b".repeat(30)]);
});

Deno.test("salida: el cobro con enlace es un botón de enlace; sin enlace dice cuánto es", () => {
  const withIt = send({ texto: "Su pedido está listo", cobro: { ipedido: "PED-1", valor: 50000, moneda: "COP", asume: "cliente", enlace: "https://pagos.ejemplo/abc" } });
  const interactivo = withIt.envios[0]!.cuerpo["interactive"] as { type: string; body: { text: string }; action: { parameters: { url: string; display_text: string } } };
  assertEquals([interactivo.type, interactivo.action.parameters.url, interactivo.action.parameters.display_text], ["cta_url", "https://pagos.ejemplo/abc", "Abrir el link"]);
  assert(interactivo.body.text.includes("50000 COP"));
  const without = send({ cobro: { ipedido: "PED-1", valor: 50000, moneda: "COP", asume: "empresa" } });
  assertEquals(without.envios[0]!.tipo, "text");
  assert(without.envios[0]!.texto.includes("50000 COP"));
});

Deno.test("salida: la plantilla y el acuse de lectura (fuera del contrato)", () => {
  const p = cuerpoPlantilla(CUSTOMER, "aviso_pago", "es", ["E1"]);
  assertEquals([p["type"], p["to"]], ["template", CUSTOMER]);
  assertEquals(validateBody(p).ok, true);
  assertEquals(cuerpoPlantilla(CUSTOMER, "aviso", "es")["template"], { name: "aviso", language: { code: "es" }, components: [] });
  const leido = cuerpoLeido("wamid.ENT1");
  assertEquals([leido["status"], leido["message_id"]], ["read", "wamid.ENT1"]);
  assertEquals(validateBody(leido).ok, true);
});

Deno.test("salida: un contenido que no cumple el contrato se rechaza con su ruta", () => {
  const without = aMeta({ opciones: [{ titulo: "Sí" }] }, CUSTOMER, { idMensaje: "m1" });
  assert(!without.ok && without.error.startsWith("texto:"), JSON.stringify(without));
  const empty = aMeta({}, CUSTOMER);
  assert(!empty.ok && empty.error.startsWith("texto:"));
  const withoutId = aMeta({ texto: "Elige", opciones: [{ titulo: "Sí" }] }, CUSTOMER);
  assert(!withoutId.ok && withoutId.error.startsWith("opciones:"));
});

// ───────────────────────────────────────────────────────── REGLA 2: lo que el canal no admite, antes de enviar

const theOptions = (n: number, extra: Partial<{ descripcion: string; seccion: string }> = {}) => Array.from({ length: n }, (_, i) => ({ titulo: `Opción ${i + 1}`, ...extra }));

Deno.test("regla 2: hasta 3 opciones cortas van como BOTONES", () => {
  const s = send({ texto: "¿Cómo lo recibe?", opciones: theOptions(3) });
  assertEquals(s.forma, "botones");
  const interactivo = s.envios[0]!.cuerpo["interactive"] as { type: string; action: { buttons: { reply: { id: string; title: string } }[] } };
  assertEquals(interactivo.type, "button");
  assertEquals(interactivo.action.buttons.map((b) => b.reply), [{ id: "opn:m1:1", title: "Opción 1" }, { id: "opn:m1:2", title: "Opción 2" }, { id: "opn:m1:3", title: "Opción 3" }]);
  assertEquals(adaptarAlCanal({ texto: "x", opciones: theOptions(1) }).forma, "botones");
});

Deno.test("regla 2: más de 3 opciones pasan a LISTA, con su botón y sus ids", () => {
  const s = send({ texto: "¿Qué plato?", opciones: theOptions(4) });
  assertEquals(s.forma, "lista");
  const i = s.envios[0]!.cuerpo["interactive"] as { type: string; action: { button: string; sections: { title: string; rows: { id: string }[] }[] } };
  assertEquals([i.type, i.action.button, i.action.sections.length], ["list", "Ver opciones", 1]);
  assertEquals(i.action.sections[0]!.rows.map((r) => r.id), ["opn:m1:1", "opn:m1:2", "opn:m1:3", "opn:m1:4"]);
});

Deno.test("regla 2: con descripción, con sección o con un título de más de 20 caracteres también va lista (el botón no los lleva)", () => {
  assertEquals(adaptarAlCanal({ texto: "x", opciones: theOptions(2, { descripcion: "con detalle" }) }).forma, "lista");
  assertEquals(adaptarAlCanal({ texto: "x", opciones: theOptions(2, { seccion: "Platos" }) }).forma, "lista");
  assertEquals(adaptarAlCanal({ texto: "x", opciones: [{ titulo: "Quiero recoger mi pedido" }] }).forma, "lista");
  assertEquals(adaptarAlCanal({ texto: "x", opciones: [{ titulo: "Veinte caracteres ok" }] }).forma, "botones");
});

Deno.test("regla 2: las secciones de la lista siguen el orden de las opciones y los ids son seguidos entre secciones", () => {
  const s = send({
    texto: "Elige",
    opciones: [{ titulo: "Sopa", seccion: "Entradas" }, { titulo: "Pollo", seccion: "Fuertes" }, { titulo: "Ensalada", seccion: "Entradas" }, { titulo: "Arroz" }],
  });
  const secciones = (s.envios[0]!.cuerpo["interactive"] as { action: { sections: { title: string; rows: { id: string; title: string }[] }[] } }).action.sections;
  assertEquals(secciones.map((x) => [x.title, x.rows.map((r) => `${r.id}:${r.title}`)]), [
    ["Entradas", ["opn:m1:1:Sopa", "opn:m1:3:Ensalada"]],
    ["Fuertes", ["opn:m1:2:Pollo"]],
    ["Opciones", ["opn:m1:4:Arroz"]],
  ]);
});

Deno.test("regla 2: más opciones de las que admite el canal van como TEXTO NUMERADO", () => {
  const s = send({ texto: "Elige un plato", opciones: theOptions(11) });
  assertEquals([s.forma, s.envios.length, s.envios[0]!.tipo], ["texto", 1, "text"]);
  const cuerpo = (s.envios[0]!.cuerpo["text"] as { body: string }).body;
  assert(cuerpo.startsWith("Elige un plato\n\n1. Opción 1\n2. Opción 2"));
  assert(cuerpo.endsWith("11. Opción 11"));
  assertEquals(s.faltas, []);
});

Deno.test("regla 2: un canal sin opciones (o sin botones) manda el texto numerado, con la descripción", () => {
  const withoutButtons: Capacidades = { ...CAPACIDADES.whatsapp, opciones: { maximo: 0, titulo: 0, descripcion: 0 } };
  const adaptado = adaptarAlCanal({ texto: "¿Cuál?", opciones: [{ titulo: "Uno", descripcion: "el primero" }, { titulo: "Dos" }] }, withoutButtons);
  assertEquals([adaptado.forma, adaptado.contenido.texto, adaptado.contenido.opciones], ["texto", "¿Cuál?\n\n1. Uno — el primero\n2. Dos", undefined]);
  assertEquals(adaptado.faltas, []);
  const s = send({ texto: "¿Cuál?", opciones: theOptions(2) }, { idMensaje: "m1", canal: withoutButtons });
  assertEquals(s.envios[0]!.tipo, "text");
});

Deno.test("regla 2: lo que no cabe se decide con `ajustarA` ANTES de enviar y se informa", () => {
  const largo = "x".repeat(1100);
  const contenido: Contenido = { texto: largo, opciones: theOptions(2) };
  // `ajustarA` dice que el texto de un mensaje con opciones pasa del tope...
  assertEquals(ajustarA(contenido, CAPACIDADES.whatsapp).map((f) => f.ruta), ["texto"]);
  // ...el traductor lo devuelve en `faltas` (y el mensaje sale recortado a lo que Meta admite).
  const s = send(contenido);
  assertEquals(s.faltas.map((f) => f.ruta), ["texto"]);
  assertEquals(([...(s.envios[0]!.cuerpo["interactive"] as { body: { text: string } }).body.text]).length, 1024);
  // Un contenido que cabe no informa nada.
  assertEquals(send({ texto: "corto", opciones: theOptions(2) }).faltas, []);
});

Deno.test("regla 2: el título largo se recorta al de la fila y el cuerpo de un botón al límite de Meta", () => {
  const s = send({ texto: "Elige", opciones: [{ titulo: "x".repeat(30) }, { titulo: "y" }] });
  const rows = (s.envios[0]!.cuerpo["interactive"] as { action: { sections: { rows: { title: string; description?: string }[] }[] } }).action.sections[0]!.rows;
  assertEquals(rows.map((r) => [[...r.title].length, r.description?.length]), [[24, 30], [1, undefined]]);
});

// ───────────────────────────────────────────────────────── REGLA 4: los ids de opción `opn:<mensaje>:<n>`

Deno.test("regla 4: el id de una opción se arma y se lee de vuelta", () => {
  assertEquals(optionId("m-12", 3), "opn:m-12:3");
  assertEquals(readOptionId("opn:m-12:3"), { idmensaje: "m-12", orden: 3 });
  assertEquals(readOptionId("1"), { idmensaje: null, orden: 1 });
  assertEquals(readOptionId("opn:sin-numero"), { idmensaje: null, orden: 1 });
});

Deno.test("regla 4: la opción que el cliente toca vuelve como la elección de ESE mensaje y ESA opción", () => {
  const s = send({ texto: "¿Qué plato?", opciones: [{ titulo: "Sopa" }, { titulo: "Pollo", descripcion: "con arroz" }, { titulo: "Pasta" }, { titulo: "Pizza" }] }, { idMensaje: "m-saliente-9" });
  const rows = (s.envios[0]!.cuerpo["interactive"] as { action: { sections: { rows: { id: string; title: string }[] }[] } }).action.sections[0]!.rows;
  // El cliente toca la fila 2: Meta devuelve su id y su título.
  const tocada = rows[1]!;
  const { e, mensaje: message } = traducir(entrante({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: tocada.id, title: tocada.title } } }));
  assertEquals([e.eleccion?.idmensaje, e.eleccion?.orden, e.eleccion?.titulo], ["m-saliente-9", 2, "Pollo"]);
  assertEquals([message.ireply, message.opciones[0]?.orden], ["m-saliente-9", 2]);
});

Deno.test("regla 4: los ids que decide el CRM se respetan tal cual en botones y en lista", () => {
  const buttons = send({ texto: "¿Sí?", opciones: [{ titulo: "Sí" }, { titulo: "No" }] }, { idsOpcion: { 1: "opn:m5:1", 2: "opn:m5:2" } });
  assertEquals((buttons.envios[0]!.cuerpo["interactive"] as { action: { buttons: { reply: { id: string } }[] } }).action.buttons.map((b) => b.reply.id), ["opn:m5:1", "opn:m5:2"]);
  const listOf = send({ texto: "Elige", opciones: theOptions(4) }, { idsOpcion: { 3: "opn:m5:3" }, idMensaje: "m5" });
  const ids = (listOf.envios[0]!.cuerpo["interactive"] as { action: { sections: { rows: { id: string }[] }[] } }).action.sections[0]!.rows.map((r) => r.id);
  assertEquals(ids, ["opn:m5:1", "opn:m5:2", "opn:m5:3", "opn:m5:4"]);
});

// ───────────────────────────────────────────────────────── EL CABLE DEL CRM (WaRequest)

Deno.test("cable del CRM: cada petición se traduce a contenido y llega a Meta como antes", () => {
  const como = (p: Parameters<typeof deSolicitudCrm>[0]) => {
    const r = deSolicitudCrm(p);
    assertEquals(r.tipo, "contenido", JSON.stringify(p));
    if (r.tipo !== "contenido") throw new Error("no es contenido");
    const out = aMeta(r.contenido, CUSTOMER, r.opciones);
    assert(out.ok, out.ok ? "" : out.error);
    for (const en of out.envios) assert(validateBody(en.cuerpo).ok);
    return out.envios;
  };
  assertEquals(como({ tipo: "texto", texto: "hola", citar: "wamid.A" })[0]!.cuerpo["context"], { message_id: "wamid.A" });
  const buttons = como({ tipo: "botones", texto: "¿Sí?", botones: [{ id: "opn:m1:1", titulo: "Sí" }, { id: "opn:m1:2", titulo: "No" }] })[0]!;
  assertEquals((buttons.cuerpo["interactive"] as { type: string }).type, "button");
  // Cuatro botones del CRM ya no se recortan a tres: pasan a lista.
  const cuatro = como({ tipo: "botones", texto: "x", botones: [1, 2, 3, 4].map((n) => ({ id: `opn:m1:${n}`, titulo: `B${n}` })) })[0]!;
  assertEquals((cuatro.cuerpo["interactive"] as { type: string }).type, "list");
  const listOf = como({ tipo: "lista", texto: "Elige", boton: "Ver el menú completo de hoy", secciones: [{ titulo: "Platos", filas: [{ id: "opn:m1:1", titulo: "Sopa", descripcion: "caliente" }] }, { filas: [{ titulo: "Postre" }] }] })[0]!;
  const i = listOf.cuerpo["interactive"] as { action: { button: string; sections: { title: string; rows: { id: string; description?: string }[] }[] } };
  assertEquals([i.action.button.length, i.action.sections.map((s) => s.title), i.action.sections[0]!.rows[0]!.id, i.action.sections[0]!.rows[0]!.description], [20, ["Platos", "Opciones"], "opn:m1:1", "caliente"]);
  assertEquals((como({ tipo: "enlace", texto: "paga", botones: [{ titulo: "", url: "https://x.test" }] })[0]!.cuerpo["interactive"] as { type: string }).type, "cta_url");
  assertEquals(como({ tipo: "ubicacion", latitud: 1, longitud: 2, nombre: "Sede" })[0]!.cuerpo["type"], "location");
  assertEquals(como({ tipo: "contacto", nombre: "Caja", telefonos: ["573000001005"] })[0]!.cuerpo["type"], "contacts");
  assertEquals(como({ tipo: "reaccion", idMensaje: "wamid.A", emoji: "👍" })[0]!.texto, "reaccion 👍");
});

Deno.test("cable del CRM: la plantilla, el archivo y lo que no se entiende", () => {
  assertEquals(deSolicitudCrm({ tipo: "plantilla", nombre: "aviso", idioma: "es", parametros: ["a"] }), { tipo: "plantilla", nombre: "aviso", idioma: "es", parametros: ["a"] });
  const medio = deSolicitudCrm({ tipo: "imagen", pie: "qr", mime: "image/png", contenido: "AAAA", citar: "wamid.B" });
  assertEquals([medio.tipo, medio.tipo === "medio" ? medio.clase : null, medio.tipo === "medio" ? medio.citar : null], ["medio", "imagen", "wamid.B"]);
  assertEquals(deSolicitudCrm({ tipo: "enlace", texto: "x", botones: [] }), { tipo: "error", error: "la peticion de enlace no trae url" });
  assertEquals(deSolicitudCrm({ tipo: "inventado" } as never), { tipo: "error", error: "tipo de peticion desconocido: inventado" });
});

// ───────────────────────────────────────────────────────── LO DE META QUE NO ES UN MENSAJE

Deno.test("la respuesta de Meta a un envío: el wamid o su error", () => {
  assertEquals(readSendAnswer({ messages: [{ id: "wamid.OK" }] }), { wamid: "wamid.OK", codigo: null, mensaje: null });
  assertEquals(readSendAnswer({ error: { code: 131047, message: "fuera de ventana" } }), { wamid: null, codigo: 131047, mensaje: "fuera de ventana" });
  assertEquals(readSendAnswer("nada"), { wamid: null, codigo: null, mensaje: null });
});

Deno.test("BSUID: al usuario con username se le pone su BSUID de remitente y se puede leer y contestar", () => {
  const withoutFrom = { entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "111" }, contacts: [{ profile: { name: "Sin Telefono" }, user_id: "CO.2067729293934085" }], messages: [{ id: "wamid.U", timestamp: TS, type: "text", text: { body: "hola" }, from_user_id: "CO.2067729293934085" }] } }] }] };
  assertEquals(readWebhook(withoutFrom)[0]?.entrantes, []);
  const { payload, bsuid } = normalizarWebhook(withoutFrom);
  assertEquals(bsuid, 1);
  const [e] = readWebhook(payload)[0]!.entrantes;
  assertEquals([e?.de, e?.nombre], ["CO.2067729293934085", "Sin Telefono"]);
  // Los que ya traen teléfono no se tocan.
  const normal = { entry: [{ changes: [{ value: { messages: [entrante({ type: "text", text: { body: "x" } })] } }] }] };
  assertEquals(normalizarWebhook(normal).bsuid, 0);
});

Deno.test("el contenido de un mensaje ya traducido se puede volver a enviar igual (contenidoDe)", () => {
  const { mensaje: message } = traducir(entrante({ type: "image", image: { id: "5550001", mime_type: "image/jpeg", caption: "Mi pedido" } }));
  assertEquals(contenidoDe(message), { archivos: [{ iarchivo: "5550001", clase: "imagen", pie: "Mi pedido", mime: "image/jpeg" }] });
  const reenviado = send(contenidoDe(message));
  assertEquals((reenviado.envios[0]!.cuerpo["image"] as Record<string, unknown>), { id: "5550001", caption: "Mi pedido" });
});
