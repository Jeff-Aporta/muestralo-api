/**
 * LA ASISTENCIA HUMANA Y LA CALMA.
 *
 * - «Quiero hablar con una persona» (en cualquier idioma: lo decide el clasificador, no una lista de frases) → se
 *   lamenta la situación y se pasan los contactos de asistencia humana que el CRM registró para la app.
 * - Sin contactos registrados, se dice con honestidad y se sigue ayudando.
 * - Nunca se pide calma ni respeto: la regla va en el prompt de cada turno, y las groserías no son «fuera de tema».
 *
 * Los ENSAYOS CON EL MODELO DE VERDAD (insultos, descontento, otros idiomas) no van aquí porque cuestan: se hacen a
 * mano y se anotan en `runbooks/ensayos.md`.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { crearEnrutador, respuestaContactoHumano, MARCADOR_DATOS } from "../../src/agent/router.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { REGLA_CALMA, REGLAS_CANAL } from "../../src/agent/dsh-bot.ts";
import { PROMPT_TEMA } from "../../src/agent/topic-filter.ts";
import { acortadorFalso, clasificadorFalso, clienteCrmFalso, configDePrueba, lanzadorFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";
import type { RespuestaClasificador } from "../gateway/_helpers.ts";

const REGISTRO = fromFileUrl(new URL("../../config/ramas.yml", import.meta.url));
const CONTACTOS = [{ nombre: "Laura (prueba)", telefono: "+57 300 000 0001", rol: "Atención al cliente" }, { nombre: "Pedro (prueba)", telefono: "+57 300 000 0002" }];

/** El clasificador local: «humano» para la tarea del enrutador; «normal» para la de seguridad. */
const local: RespuestaClasificador = (_t, etiquetas) =>
  etiquetas.includes("manipulacion")
    ? { etiqueta: "normal", confianza: 0.95, probabilidades: {}, umbral: 0.45, seguro: true, ms: 1 }
    : { etiqueta: "humano", confianza: 0.9, probabilidades: {}, umbral: 0.45, seguro: true, ms: 1 };

async function montar(contactos = CONTACTOS, respuestas: Record<string, string> = {}) {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const crm = clienteCrmFalso({ contactos });
  const enrutador = crearEnrutador({
    cfg,
    registro: cargarRegistro(REGISTRO),
    lanzador: lanzadorFalso(respuestas),
    clasificador: clasificadorFalso(local),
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
  return { enrutador, ctx };
}

Deno.test("humano: quien pide una persona (en otro idioma) recibe los contactos del CRM y se le sigue ayudando", async () => {
  const { enrutador, ctx } = await montar();
  const r = await enrutador.enrutar(ctx("I want to talk to a human, this is useless"));
  assertEquals(r.rama, "humano");
  assertEquals(r.bloqueado, false, "el enojo no es un ataque");
  assert(r.respuesta!.startsWith("Lamento"), "lamenta la situación");
  assert(r.respuesta!.includes("Laura (prueba) (Atención al cliente): +57 300 000 0001"));
  assert(r.respuesta!.includes("Pedro (prueba): +57 300 000 0002"));
  assert(r.respuesta!.includes("aquí sigo para ayudarte"));
});

Deno.test("humano: sin contactos registrados lo dice con honestidad (nunca inventa un número)", () => {
  const t = respuestaContactoHumano([]);
  assert(t.startsWith("Lamento"));
  assert(!/\d{7}/.test(t), "no hay ningún número inventado");
  assert(t.includes("aquí sigo para ayudarte"));
});

Deno.test("humano: el texto va en el idioma del cliente y los contactos son los del CRM", async () => {
  // El modelo escribe el texto fijo en el idioma del cliente (el bot pone los contactos, no el modelo).
  const enIngles = `I am so sorry you are going through this. If you prefer to talk to a person, you can contact:
${MARCADOR_DATOS}
Meanwhile, I am still here to help you with whatever you need.`;
  const { enrutador, ctx } = await montar(CONTACTOS, { redactor: JSON.stringify({ texto: enIngles }) });
  const r = await enrutador.enrutar(ctx("I want to talk to a human, this is useless"));
  assertEquals(r.rama, "humano");
  assert(r.respuesta!.startsWith("I am so sorry"), r.respuesta ?? "");
  assert(r.respuesta!.includes("Laura (prueba) (Atención al cliente): +57 300 000 0001"), r.respuesta ?? "");
  assert(r.respuesta!.includes("Pedro (prueba): +57 300 000 0002"), r.respuesta ?? "");
  assert(!/(respet|calm|tranquil)/i.test(r.respuesta!), r.respuesta ?? "");
});

Deno.test("humano: si el modelo inventa un número, se queda el texto original (nunca un dato falso)", async () => {
  const conNumero = `I am so sorry you are going through this. Call +57 300 000 9999 right now.`;
  const { enrutador, ctx } = await montar(CONTACTOS, { redactor: JSON.stringify({ texto: conNumero }) });
  const r = await enrutador.enrutar(ctx("I want to talk to a human, this is useless"));
  assertEquals(r.rama, "humano");
  assert(r.respuesta!.startsWith("Lamento"), r.respuesta ?? "");
  assert(!r.respuesta!.includes("9999"), "el número inventado no sale");
  assert(r.respuesta!.includes("+57 300 000 0001"), "los contactos del CRM sí salen");
});

Deno.test("calma: la respuesta nunca pide respeto ni calma", () => {
  for (const t of [respuestaContactoHumano(CONTACTOS), respuestaContactoHumano([])]) {
    assert(!/(respet|calm|tranquil)/i.test(t), t);
  }
});

Deno.test("calma: la regla va en el prompt de cada turno y el enojo no es «fuera de tema»", () => {
  assert(REGLAS_CANAL.includes(REGLA_CALMA));
  assert(REGLA_CALMA.includes("no le pidas respeto"));
  assert(/groserias/.test(PROMPT_TEMA));
});
