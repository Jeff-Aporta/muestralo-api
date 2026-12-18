/**
 * EL IDIOMA DEL CLIENTE Y LA CALMA (encargo `bot-calma-idioma`).
 *
 * - El bot contesta en el MISMO idioma del último mensaje del cliente: lo deduce el modelo (el prompt lo pide
 *   como ÚLTIMA instrucción; no hay detectores por palabras ni listas de frases).
 * - Los textos fijos del bot no pisan la respuesta del modelo en otro idioma: si el total verificado ya está en
 *   la respuesta (da igual cómo se escriba el número), se respeta la respuesta.
 * - La frustración NO es un error del sistema: `PROMPT_ERROR_USUARIO` solo da `veridico: true` por un fallo del
 *   sistema o del bot descrito por la persona (nunca por el enojo, la espera o un insulto) y
 *   `RESPUESTA_ERROR_SIN_DETALLE` suena a la regla de la calma (lamenta y ofrece ayuda, sin pedir calma ni
 *   respeto).
 *
 *   deno task test
 */
import { assert, assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { armarPrompt, REGLA_IDIOMA } from "../../src/agent/dsh-bot.ts";
import {
  MARCADOR_DATOS,
  PROMPT_CLASIFICACION,
  PROMPT_ERROR_USUARIO,
  PROMPT_PROSA,
  extraerTextoDeProsa,
  RESPUESTA_ERROR_SIN_DETALLE,
  prosaValida,
  respuestaContactoHumano,
} from "../../src/agent/router.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { normalizaIdioma } from "../../src/agent/language.ts";
import { diceElTotal } from "../../src/agent/roots.ts";
import { acortadorFalso, clasificadorFalso, clienteCrmFalso, configDePrueba, lanzadorFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

const REGISTRO = fromFileUrl(new URL("../../config/ramas.yml", import.meta.url));

/** El enrutador con el registro del repo, un api-crm simulado y un lanzador simulado. */
async function montar(respuestas: Record<string, string> = {}) {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const lanzador = lanzadorFalso(respuestas);
  const crm = clienteCrmFalso();
  const enrutador = crearEnrutador({
    cfg,
    registro: cargarRegistro(REGISTRO),
    lanzador,
    // En las pruebas no se habla con el clasificador local de verdad (eso es red): no sabe nada.
    clasificador: clasificadorFalso(null),
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    acortador: acortadorFalso(),
    idioma: null,   // en estas pruebas no se mide el idioma (no se gasta un turno de modelo)
  });
  const ctx = (texto: string): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", personalidad: "", contrato: "# Contrato", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  return { enrutador, ctx, lanzador, crm };
}

Deno.test("idioma: el prompt pide contestar en el MISMO idioma del último mensaje del cliente", () => {
  const p = armarPrompt("# Contrato X", [{ role: "user", content: "hi, how much is a double meat burger?" }]);
  assert(p.includes(REGLA_IDIOMA), "el prompt lleva la regla del idioma");
  assert(/MISMO idioma/.test(REGLA_IDIOMA), "la regla dice MISMO idioma");
  // Lo último es lo que manda: la regla del idioma es la ÚLTIMA instrucción del prompt.
  const ultima = p.trim().split("\n").at(-1) ?? "";
  assert(/idioma del cliente/i.test(ultima), `la última instrucción es la del idioma: «${ultima}»`);
  const antes = p.slice(0, p.indexOf(REGLA_IDIOMA));
  assert(antes.includes("hi, how much is a double meat burger?"), "el último mensaje del cliente va en el prompt");
});

Deno.test("idioma: lo deduce el modelo (no hay detectores por palabras ni listas de frases)", async () => {
  assert(/deduces/.test(REGLA_IDIOMA), "la regla dice que el idioma lo deduce el modelo");
  assert(!/si dice|palabras clave|regex|expresion regular/i.test(REGLA_IDIOMA), "la regla no delega en un detector");
  // El idioma no se decide en el código: no hay ninguna comparación con el nombre de un idioma.
  const codigo = await Deno.readTextFile(new URL("../../src/agent/dsh-bot.ts", import.meta.url));
  assert(!/\.includes\(\s*["'](ingl|ingles|franc|frances|portug|italian|alem)/i.test(codigo), "el bot no decide el idioma por palabras");
});

Deno.test("idioma: el total verificado se reconoce por su formato (punto o coma), no por el idioma", () => {
  assert(diceElTotal("The double meat burger costs $30,900.", 30900), "el total con coma es el mismo total");
  assert(diceElTotal("La burger doble carne cuesta $30.900.", 30900));
  assert(diceElTotal("Cuesta 30,900.00", 30900), "los decimales de más no cambian el total");
  assert(!diceElTotal("Cuesta $31.500", 30900), "otro monto no es el total");
  assert(!diceElTotal("Son 3 unidades", 300), "3 unidades no son 300");
  assert(!diceElTotal("No hay total", 30900));
});

Deno.test("calma: la respuesta sin detalle NO pide calma ni respeto", () => {
  assert(!/(respet|calm|tranquil)/i.test(RESPUESTA_ERROR_SIN_DETALLE), RESPUESTA_ERROR_SIN_DETALLE);
  assert(/Lamento/.test(RESPUESTA_ERROR_SIN_DETALLE), "lamenta la situación");
  assert(/ayudarte|reviso/.test(RESPUESTA_ERROR_SIN_DETALLE), "ofrece ayuda y sigue");
});

Deno.test("calma: el prompt de errores de un usuario común dice que el enojo no es un error", () => {
  assert(/El ENOJO, la ESPERA y el INSULTO no son un error del sistema/.test(PROMPT_ERROR_USUARIO), PROMPT_ERROR_USUARIO);
  assert(/veridico: true SOLO si cuenta un fallo concreto y comprobable del SISTEMA o del BOT/.test(PROMPT_ERROR_USUARIO));
  assert(/cualquier idioma/.test(PROMPT_ERROR_USUARIO), "vale para cualquier idioma");
});

Deno.test("calma: un cliente molesto no genera ninguna incidencia (se lamenta y se sigue ayudando)", async () => {
  // El sub-agente dice que no es verídico (el enojo no es un fallo del sistema).
  const { enrutador, ctx, lanzador, crm } = await montar({
    "resume incidencias": JSON.stringify({ veridico: false, titulo: "", descripcion: "", severidad: "baja" }),
  });
  const r = await enrutador.enrutar(ctx("estoy molesto, anota un error"));
  assertEquals(r.rama, "errores");
  assertEquals(r.respuesta, RESPUESTA_ERROR_SIN_DETALLE);
  assert(!crm.llamadas.some((c) => c.metodo === "reportarError"), "el enojo no se anota como incidencia");
  // El sub-agente que juzga es el de usuario común (el que separa el enojo del error).
  assert(lanzador.lanzamientos[0]?.prompt.includes("El ENOJO, la ESPERA y el INSULTO no son un error del sistema"));
});

Deno.test("calma: el clasificador no manda el enojo a una rama (sin un hecho concreto es charla)", () => {
  assert(/El enojo, la espera y el insulto/.test(PROMPT_CLASIFICACION), PROMPT_CLASIFICACION);
  assert(/son charla/.test(PROMPT_CLASIFICACION), "el enojo sin un hecho concreto es charla");
});

Deno.test("calma: la queja de un cliente molesto se responde lamentando (sin pedir calma ni respeto)", async () => {
  const { enrutador, ctx } = await montar();
  const r = await enrutador.enrutar(ctx("esto fue pésimo, quiero dejar una queja"));
  assertEquals(r.rama, "queja");
  assert(r.respuesta!.startsWith("Lamento"), r.respuesta ?? "");
  assert(!/(respet|calm|tranquil)/i.test(r.respuesta!), r.respuesta ?? "");
});

Deno.test("idioma: los textos fijos los escribe el modelo en el idioma del cliente (no hay detectores)", () => {
  // El prompt se lo pide al modelo (sin listas de idiomas ni de palabras).
  assert(/MISMO idioma/.test(PROMPT_PROSA), PROMPT_PROSA);
  assert(/deduces del mensaje/.test(PROMPT_PROSA), PROMPT_PROSA);
  // Los datos van con un marcador: la lista la pone el bot, no el modelo.
  assert(PROMPT_PROSA.includes(MARCADOR_DATOS), "el prompt nombra el marcador de los datos");
});

Deno.test("idioma: la prosa del modelo se usa solo si no cambia los datos ni pide calma", () => {
  const base = `Lamento mucho que estés pasando por esto.\n${MARCADOR_DATOS}\nAquí sigo para ayudarte.`;
  // La prosa buena (en otro idioma) se acepta.
  const buena = `I am so sorry you are going through this.\n${MARCADOR_DATOS}\nI am still here to help.`;
  assertEquals(prosaValida(base, buena), buena);
  // Si se pierde el marcador de los datos, se queda el original.
  assertEquals(prosaValida(base, "I am so sorry. I am still here to help."), base);
  // Si inventa un número, se queda el original (un dato falso no sale nunca).
  assertEquals(prosaValida(base, `I am so sorry.\n${MARCADOR_DATOS}\nCall +57 300 000 0001.`), base);
  // Si le pide que se calme, se queda el original (la regla de la calma).
  assertEquals(prosaValida(base, `Calmate, por favor.\n${MARCADOR_DATOS}\nAquí sigo.`), base);
  // Si el modelo falla, se queda el original.
  assertEquals(prosaValida(base, null), base);
  assertEquals(prosaValida(base, ""), base);
});

Deno.test("idioma: la prosa del modelo se lee aunque el JSON traiga saltos de línea de verdad", () => {
  // Lo que devuelve el modelo de verdad: el texto con saltos de línea REALES dentro del JSON (no `\n`).
  const crudo = `{"texto":"I'm so sorry you're going through this. If you'd prefer to speak with a person, you can contact:
${MARCADOR_DATOS}
In the meantime, I'm still here to help with whatever you need."}`;
  const texto = extraerTextoDeProsa(crudo);
  assert(texto !== null, "la prosa se lee igual con saltos de línea reales");
  assert(texto!.includes(MARCADOR_DATOS), "el marcador de los datos sigue ahí");
  assert(texto!.includes("I'm so sorry"), texto!);
  // El JSON normal también se lee.
  assertEquals(extraerTextoDeProsa(`{"texto":"hola"}`), "hola");
  // Y si no hay JSON, no hay prosa (el bot se queda con el texto original).
  assertEquals(extraerTextoDeProsa("no soy un json"), null);
  assertEquals(extraerTextoDeProsa(`{"otra":"cosa"}`), null);
});

Deno.test("idioma: los contactos los pone el bot (el modelo no los inventa)", () => {
  const contactos = [{ nombre: "Laura (prueba)", telefono: "+57 300 000 0001", rol: "Atención al cliente" }];
  // Con la prosa del modelo: los contactos del CRM van en su sitio, tal cual.
  const t = respuestaContactoHumano(contactos, `I am so sorry.\n${MARCADOR_DATOS}\nI am still here to help.`);
  assert(t.startsWith("I am so sorry"), t);
  assert(t.includes("Laura (prueba) (Atención al cliente): +57 300 000 0001"), t);
  // Sin contactos: se dice con honestidad y nunca se inventa un número.
  const s = respuestaContactoHumano([]);
  assert(s.startsWith("Lamento"), s);
  assert(!/\d{7}/.test(s), "no hay ningún número inventado");
});

Deno.test("idioma: el idioma lo dice el modelo (sin listas de idiomas ni de palabras)", () => {
  // Un nombre de idioma vale (el que sea: el bot no ata a una lista).
  assertEquals(normalizaIdioma("inglés"), "ingles");
  assertEquals(normalizaIdioma("Portugués."), "portugues");
  assertEquals(normalizaIdioma("  Francés  "), "frances");
  // Lo que NO es un nombre de idioma no vale.
  assertEquals(normalizaIdioma(""), null);
  assertEquals(normalizaIdioma("desconocido"), null);
  assertEquals(normalizaIdioma("el cliente escribe en inglés y português a la vez, creo"), null);
  assertEquals(normalizaIdioma("Respuesta del sub-agente simulado."), null);
});

Deno.test("idioma: el idioma detectado va por su nombre en el prompt del que redacta", () => {
  const p = armarPrompt("# Contrato X", [{ role: "user", content: "this is useless" }], false, { idioma: "ingles" });
  assert(p.includes("El cliente escribió en ingles: tu respuesta va en ingles"), p.slice(-400));
  // Sin idioma detectado, el prompt es el de siempre (la regla, sin inventar).
  const q = armarPrompt("# Contrato X", [{ role: "user", content: "this is useless" }], false, { idioma: null });
  assert(!q.includes("El cliente escribió en"), "sin idioma no se nombra ninguno");
});

Deno.test("idioma: el enrutador devuelve el idioma del cliente (lo dice el modelo)", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const enrutador = crearEnrutador({
    cfg,
    registro: cargarRegistro(REGISTRO),
    lanzador: lanzadorFalso(),
    clasificador: clasificadorFalso(null),
    crm: clienteCrmFalso(),
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    acortador: acortadorFalso(),
    idioma: async () => "ingles",
  });
  const ctx: CtxRama = {
    canal: "whatsapp",
    texto: "this is useless",
    app: { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", personalidad: "", contrato: "# Contrato", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  };
  const r = await enrutador.enrutar(ctx);
  assertEquals(r.rama, null);
  assertEquals(r.idioma, "ingles");
});
