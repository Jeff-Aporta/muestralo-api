/**
 * PRUEBAS DE LOS DESCARTES (resolver, preguntar, confirmar y a quién no se le borra nada).
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  confirmarDescarte,
  fingerprintOfFolder,
  messagesQueAnuncian,
  normaliza,
  prepareDescarte,
  resolveDescarte,
  sha256Of,
} from "../../src/moderation/discards.ts";

const CATALOG = [
  { id: "cinco-secretos", titulo: "Cinco secretos de Android", slug: "cinco-secretos" },
  { id: "errores-web", titulo: "Errores web que nadie ve", slug: "errores-web" },
  { id: "errores-web-corto", titulo: "Errores web", slug: "errores-web-corto" },
  { id: "otro-video", titulo: "Un vídeo cualquiera", slug: "otro-video" },
];

Deno.test("se resuelve por el título (una coincidencia clara)", () => {
  const r = resolveDescarte({ catalogo: CATALOG, texto: "cinco secretos de android" });
  assert(r.ok);
  assertEquals(r.candidato.slug, "cinco-secretos");
});

Deno.test("si hay duda, se PREGUNTA (nunca se borra de más)", () => {
  const r = resolveDescarte({ catalogo: CATALOG, texto: "errores web" });
  assertFalse(r.ok);
  assertEquals(r.ok ? "" : r.motivo, "varios-candidatos");
});

Deno.test("nada se borra sin confirmar: el plan empieza PENDIENTE", () => {
  const r = resolveDescarte({ catalogo: CATALOG, texto: "cinco secretos" });
  const plan = prepareDescarte(r, "p1");
  assertEquals(plan.estado, "pendiente");
  assert(plan.pregunta.includes("confirma"), `la pregunta debe pedir la confirmación: ${plan.pregunta}`);
});

Deno.test("el autor confirma: el plan pasa a CONFIRMADO", () => {
  const plan = prepareDescarte(resolveDescarte({ catalogo: CATALOG, texto: "cinco secretos" }), "p1");
  const confirmado = confirmarDescarte(plan, true);
  assertEquals(confirmado.estado, "confirmado");
  assertEquals(confirmado.eleccion?.slug, "cinco-secretos");
});

Deno.test("el autor dice que no: se cancela (y no se borra nada)", () => {
  const plan = prepareDescarte(resolveDescarte({ catalogo: CATALOG, texto: "cinco secretos" }), "p1");
  const cancelado = confirmarDescarte(plan, false);
  assertEquals(cancelado.estado, "cancelado");
});

Deno.test("no hay nada que descartar: se dice, no se borra", () => {
  const plan = prepareDescarte(resolveDescarte({ catalogo: CATALOG, texto: "un vídeo que no existe" }), "p1");
  assertEquals(plan.eleccion, null);
  assert(plan.pregunta.length > 0);
});

Deno.test("los mensajes del AUTOR no se borran nunca", () => {
  const messages = [
    { texto: "cinco secretos de android", dir: "out" as const, msg_id: 10, chat: 1, usuario_id: 999 },
    { texto: "cinco secretos de android", dir: "in" as const, msg_id: 11, chat: 1, usuario_id: 8707019767 },
  ];
  const outside = messagesQueAnuncian({ mensajes: messages, slug: "cinco-secretos", idOwner: 8707019767 });
  assertEquals(outside.length, 1);
  assertEquals(outside[0].msg_id, 10);
});

Deno.test("la prueba queda antes de borrar: ruta, tamaño y sha256", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "muestralo-tg-prueba-"));
  try {
    const fichero = path.join(dir, "nota.txt");
    fs.writeFileSync(fichero, "hola");
    assertEquals(sha256Of(fichero), sha256Of(fichero));
    const huella = fingerprintOfFolder(dir);
    assertEquals(huella.ruta, dir);
    assert(huella.tamano > 0);
    assert(huella.ficheros?.some((f) => f.endsWith("nota.txt")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

Deno.test("normalizar quita acentos y signos (para comparar)", () => {
  assertEquals(normaliza("Cinco secretos de ÁNDROID"), "cinco secretos de android");
});
