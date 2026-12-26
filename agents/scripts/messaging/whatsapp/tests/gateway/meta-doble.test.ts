/**
 * EL DOBLE DE META: valida el cuerpo como lo haría Meta (obligatorios, tipos y largos) y devuelve SUS errores
 * reales (131008, 131009, 131051, 131026, 131047, 131053, 132000, 130429). La tabla de casos completa, con la
 * cadena CRM → petición → cuerpo del bot → doble, está en `agents/specs/meta-doble.md`.
 */
import { assert, assertEquals } from "@std/assert";
import { respond, validateBody, validateMedia } from "../../src/gateway/meta-doble.ts";
import { createEnviador } from "../../src/gateway/graph.ts";
import { aMeta } from "../../src/gateway/traductor.ts";
import { cuerpoTexto } from "./_helpers.ts";

/** El cuerpo de un texto que vale (el caso bueno de la tabla). */
const BODY_TEXT_OK = { messaging_product: "whatsapp", to: "573001112233", type: "text", text: { body: "hola" } };

/** El cuerpo de un mensaje de botones. */
function buttonsBody(botones: { id?: string; titulo: string }[]): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    to: "573001112233",
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: "elige" },
      action: { buttons: botones.map((b, i) => ({ type: "reply", reply: { id: b.id ?? String(i + 1), title: b.titulo } })) },
    },
  };
}

/** El cuerpo de una lista de opciones. */
function listBody(action: Record<string, unknown>): Record<string, unknown> {
  return {
    messaging_product: "whatsapp",
    to: "573001112233",
    type: "interactive",
    interactive: { type: "list", body: { text: "elige" }, action: action },
  };
}

/** El código del error que devuelve el doble (o 0 si el cuerpo vale). */
function codeOf(body: unknown): number {
  const result = validateBody(body);
  return result.ok ? 0 : result.error.code;
}

Deno.test("el doble: un texto normal vale", () => {
  assertEquals(validateBody(BODY_TEXT_OK).ok, true);
});

Deno.test("el doble: un texto de más de 4096 caracteres no vale (131009)", () => {
  const body = { ...BODY_TEXT_OK, text: { body: "x".repeat(4097) } };
  assertEquals(codeOf(body), 131009);
  assertEquals(codeOf({ ...BODY_TEXT_OK, text: { body: "x".repeat(4096) } }), 0);
});

Deno.test("el doble: sin destinatario no vale (131008)", () => {
  const body = { messaging_product: "whatsapp", type: "text", text: { body: "hola" } };
  assertEquals(codeOf(body), 131008);
});

Deno.test("el doble: sin `messaging_product` no vale (131008)", () => {
  const body = { to: "573001112233", type: "text", text: { body: "hola" } };
  assertEquals(codeOf(body), 131008);
});

Deno.test("el doble: sin texto no vale (131008)", () => {
  const body = { messaging_product: "whatsapp", to: "573001112233", type: "text" };
  assertEquals(codeOf(body), 131008);
});

Deno.test("el doble: un tipo de mensaje que no existe no vale (131051)", () => {
  const body = { messaging_product: "whatsapp", to: "573001112233", type: "telegram" };
  assertEquals(codeOf(body), 131051);
});

Deno.test("el doble: cuatro botones no valen (131009)", () => {
  assertEquals(codeOf(buttonsBody([{ titulo: "a" }, { titulo: "b" }, { titulo: "c" }, { titulo: "d" }])), 131009);
  assertEquals(codeOf(buttonsBody([{ titulo: "a" }, { titulo: "b" }, { titulo: "c" }])), 0);
});

Deno.test("el doble: el texto de un botón de más de 20 caracteres no vale (131009)", () => {
  assertEquals(codeOf(buttonsBody([{ titulo: "x".repeat(21) }])), 131009);
  assertEquals(codeOf(buttonsBody([{ titulo: "x".repeat(20) }])), 0);
});

Deno.test("el doble: una lista sin el botón que la abre no vale (131008)", () => {
  const body = listBody({ sections: [{ rows: [{ id: "1", title: "a" }] }] });
  assertEquals(codeOf(body), 131008);
});

Deno.test("el doble: once secciones no valen (131009)", () => {
  const sections = Array.from({ length: 11 }, (_, i) => ({ title: `s${i}`, rows: [{ id: String(i), title: "a" }] }));
  assertEquals(codeOf(listBody({ button: "Ver", sections: sections })), 131009);
  assertEquals(codeOf(listBody({ button: "Ver", sections: sections.slice(0, 10) })), 0);
});

Deno.test("el doble: once filas en total no valen (131009), aunque quepan en dos secciones", () => {
  const sections = [
    { title: "una", rows: [{ id: "1", title: "a" }, { id: "2", title: "b" }, { id: "3", title: "c" }] },
    { title: "dos", rows: Array.from({ length: 8 }, (_, i) => ({ id: `x${i}`, title: "a" })) },
  ];
  assertEquals(codeOf(listBody({ button: "Ver", sections: sections })), 131009);
});

Deno.test("el doble: el texto de una fila de más de 24 caracteres y la descripción de más de 72 no valen (131009)", () => {
  const rows = [{ id: "1", title: "x".repeat(25), descripcion: "y".repeat(73) }];
  assertEquals(codeOf(listBody({ button: "Ver", sections: [{ rows: rows }] })), 131009);
  assertEquals(codeOf(listBody({ button: "Ver", sections: [{ rows: [{ id: "1", title: "x".repeat(24) }] }] })), 0);
});

Deno.test("el doble: un enlace sin dirección no vale (131008) y con el texto largo tampoco (131009)", () => {
  const base = {
    messaging_product: "whatsapp",
    to: "573001112233",
    type: "interactive",
    interactive: { type: "cta_url", body: { text: "paga" }, action: { name: "cta_url", parameters: { display_text: "Abrir", url: "https://x.test" } } },
  };
  assertEquals(codeOf(base), 0);
  const withoutUrl = {
    ...base,
    interactive: { ...base.interactive, action: { name: "cta_url", parameters: { display_text: "Abrir" } } },
  };
  assertEquals(codeOf(withoutUrl), 131008);
  const largo = {
    ...base,
    interactive: { ...base.interactive, action: { name: "cta_url", parameters: { display_text: "x".repeat(21), url: "https://x.test" } } },
  };
  assertEquals(codeOf(largo), 131009);
});

Deno.test("el doble: una ubicación sin latitud, una tarjeta sin nombre, una reacción sin emoji y una plantilla sin idioma no valen (131008)", () => {
  const ubicacion = { messaging_product: "whatsapp", to: "573001112233", type: "location", location: { longitude: -75, name: "x" } };
  assertEquals(codeOf(ubicacion), 131008);
  const tarjeta = { messaging_product: "whatsapp", to: "573001112233", type: "contacts", contacts: [{ name: { first_name: "x" } }] };
  assertEquals(codeOf(tarjeta), 131008);
  const reaccion = { messaging_product: "whatsapp", to: "573001112233", type: "reaction", reaction: { message_id: "wamid.1" } };
  assertEquals(codeOf(reaccion), 131008);
  const plantilla = { messaging_product: "whatsapp", to: "573001112233", type: "template", template: { name: "aviso" } };
  assertEquals(codeOf(plantilla), 131008);
});

Deno.test("el doble: fuera de la ventana de 24 h responde 131047", () => {
  const r = respond(BODY_TEXT_OK, { windowOpen: false });
  assertEquals([r.ok, r.http], [false, 400]);
  assertEquals(r.ok ? 0 : r.error.code, 131047);
});

Deno.test("el doble: una plantilla sí sale fuera de la ventana", () => {
  const body = {
    messaging_product: "whatsapp",
    to: "573001112233",
    type: "template",
    template: { name: "aviso", language: { code: "es" }, components: [] },
  };
  const r = respond(body, { windowOpen: false });
  assertEquals(r.ok, true);
});

Deno.test("el doble: un destinatario que no es de WhatsApp responde 131026", () => {
  const r = respond(BODY_TEXT_OK, { recipientIsWhatsapp: false });
  assertEquals(r.ok ? 0 : r.error.code, 131026);
});

Deno.test("el doble: sin cuota responde 130429", () => {
  const r = respond(BODY_TEXT_OK, { quotaExhausted: true });
  assertEquals([r.ok, r.http], [false, 429]);
  assertEquals(r.ok ? 0 : r.error.code, 130429);
});

Deno.test("el doble: una plantilla con los parámetros que no cuadran responde 132000", () => {
  const body = {
    messaging_product: "whatsapp",
    to: "573001112233",
    type: "template",
    template: { name: "aviso", language: { code: "es" }, components: [{ type: "body", parameters: [{ type: "text", text: "E1" }] }] },
  };
  assertEquals(respond(body, { templateParameters: 1 }).ok, true);
  const r = respond(body, { templateParameters: 2 });
  assertEquals(r.ok ? 0 : r.error.code, 132000);
});

Deno.test("el doble: si todo va bien, responde con el wamid", () => {
  const r = respond(BODY_TEXT_OK);
  assertEquals([r.ok, r.http], [true, 200]);
  assert(r.ok && r.wamid.startsWith("wamid.doble."));
});

Deno.test("el doble: el error trae el formato de Meta (código, mensaje, tipo y traza)", () => {
  const r = respond(BODY_TEXT_OK, { windowOpen: false });
  assert(!r.ok);
  assertEquals(r.error.type, "OAuthException");
  assert(r.error.message.includes("131047"));
  assert(r.error.fbtrace_id.startsWith("doble-"));
});

Deno.test("el doble: un medio de un tipo que no vale responde 131053 y uno que pesa demasiado también", () => {
  const malo = validateMedia("imagen", "application/pdf", 1024);
  assertEquals(malo.ok ? 0 : malo.error.code, 131053);
  const pesado = validateMedia("imagen", "image/png", 6 * 1024 * 1024);
  assertEquals(pesado.ok ? 0 : pesado.error.code, 131053);
  assertEquals(validateMedia("imagen", "image/png", 2 * 1024 * 1024).ok, true);
  assertEquals(validateMedia("audio", "audio/ogg", 16 * 1024 * 1024).ok, true);
});

/** El primer cuerpo de Meta de un contenido (lo arma el traductor). */
function cuerpoDe(contenido: Parameters<typeof aMeta>[0], opciones?: Parameters<typeof aMeta>[2]): Record<string, unknown> {
  const salida = aMeta(contenido, "573001112233", opciones);
  if (!salida.ok) throw new Error(salida.error);
  return salida.envios[0]!.cuerpo;
}

Deno.test("el doble: juzga el cuerpo que arma el traductor (la cadena del CRM: contenido → cuerpo → doble)", () => {
  const body = cuerpoDe({ texto: "hola" });
  assertEquals(body["type"], "text");
  assertEquals(body["to"], "573001112233");
  assertEquals(validateBody(body).ok, true);
});

Deno.test("el doble: el cuerpo con todo recortado a los límites de Meta sigue valiendo", () => {
  const body = cuerpoDe({ texto: "elige", opciones: [{ titulo: "x".repeat(30) }] }, { idMensaje: "m1" });
  assertEquals(validateBody(body).ok, true);
});

Deno.test("el bot: un cuerpo que Meta rechazaría NO llega a Meta (un intento, sin red)", async () => {
  const calls: string[] = [];
  const f = ((url: string | URL | Request) => {
    calls.push(String(url));
    return Promise.resolve(new Response(JSON.stringify({ messages: [{ id: "wamid.OK" }] }), { status: 200 }));
  }) as typeof fetch;
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0 })("PH1", { messaging_product: "whatsapp", to: "57300", type: "text", text: { body: "x".repeat(5000) } });
  assertEquals([r.ok, r.codigo, r.intentos], [false, 131009, 1]);
  assertEquals(calls.length, 0);
  assert(r.error?.includes("131009"));
});

Deno.test("el bot: un error PASAJERO de Meta se reintenta (y al segundo intento sale)", async () => {
  const responses: [number, unknown][] = [
    [500, { error: { code: 131016, message: "temporal" } }],
    [200, { messages: [{ id: "wamid.OK" }] }],
  ];
  const calls: string[] = [];
  const f = ((url: string | URL | Request) => {
    calls.push(String(url));
    const [status, json] = responses.shift() ?? [500, {}];
    return Promise.resolve(new Response(JSON.stringify(json), { status: status }));
  }) as typeof fetch;
  const r = await createEnviador("v25.0", () => "tok", { fetch: f, msEntreEnvios: 0, intentos: 3 })("PH1", cuerpoTexto("57300", "hola"));
  assertEquals([r.ok, r.wamid, r.intentos], [true, "wamid.OK", 2]);
  assertEquals(calls.length, 2);
});

Deno.test("el doble: un acuse de lectura no es un mensaje y no se juzga", () => {
  const body = { messaging_product: "whatsapp", status: "read", message_id: "wamid.1", typing_indicator: { type: "text" } };
  assertEquals(validateBody(body).ok, true);
});

Deno.test("el bot: el texto del botón del enlace cabe ya en los 20 caracteres que admite Meta", () => {
  const body = cuerpoDe({ texto: "paga" }, { enlace: "https://x.test" });
  const action = (body["interactive"] as Record<string, unknown>)["action"] as Record<string, unknown>;
  const parameters = action["parameters"] as Record<string, unknown>;
  assert((String(parameters["display_text"])).length <= 20);
  assertEquals(validateBody(body).ok, true);
});

Deno.test("meta-doble: una nota de voz con su codec en el tipo («audio/ogg; codecs=opus») se admite", () => {
  assertEquals(validateMedia("audio", "audio/ogg; codecs=opus", 1024).ok, true);
  assertEquals(validateMedia("audio", "Audio/OGG;codecs=opus", 1024).ok, true);
  assertEquals(validateMedia("audio", "audio/wav; codecs=1", 1024).ok, false);
});

Deno.test("meta-doble: quitar una reacción (emoji vacío) vale; una reacción sin el campo, no", () => {
  const base = { messaging_product: "whatsapp", to: "573001112233", type: "reaction" };
  assertEquals(validateBody({ ...base, reaction: { message_id: "wamid.1", emoji: "" } }).ok, true);
  const missing = validateBody({ ...base, reaction: { message_id: "wamid.1" } });
  assertEquals(missing.ok ? 0 : missing.error.code, 131008);
});
