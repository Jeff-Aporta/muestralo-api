/**
 * PRUEBAS DE LA RECEPCION.
 *
 * Lo que se comprueba aqui (son fallos reales del bot):
 *   · el texto de una foto o de un video llega en `caption`, no en `text`: sin mirar ahi, la idea
 *     del autor se perdia (fallo del 18-nov-2026);
 *   · la huella del mensaje lleva la clave del hilo: no se pierde ni se repite nada de ningun
 *     tema;
 *   · el mensaje de servicio del foro (`forum_topic_created`) dice como se llama el tema nuevo;
 *   · lo que se normaliza es lo que el bot necesita: chat, hilo, autor, texto y huella.
 */

import { assertEquals, assertExists, assertNotEquals } from "@std/assert";
import { huellaMessage, normalizeUpdate, FingerprintRegistry, textOf } from "../../src/channel/reception.ts";

Deno.test("el texto de una foto llega en caption (no se pierde)", () => {
  const message = normalizeUpdate({
    update_id: 1,
    message: {
      message_id: 10,
      date: 1730000000,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Jeff" },
      caption: "esta es la idea del autor",
      photo: [{ file_id: "abc" }],
    },
  });
  assertExists(message);
  if (message?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(message.texto, "esta es la idea del autor");
  assertEquals(message.tieneTexto, true);
  assertEquals(message.tieneMedio, true);
  assertEquals(message.descripcion, "una imagen");
});

Deno.test("el texto de un video tambien llega en caption", () => {
  const message = normalizeUpdate({
    message: {
      message_id: 11,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Jeff" },
      caption: "idea con video",
      video: { file_id: "abc" },
    },
  });
  if (message?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(message.texto, "idea con video");
  assertEquals(message.descripcion, "un video");
});

Deno.test("un mensaje normal trae su texto en text", () => {
  const message = normalizeUpdate({
    message: {
      message_id: 12,
      date: 1730000001,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Jeff", last_name: "Aporta" },
      text: "hola",
    },
  });
  if (message?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(message.texto, "hola");
  assertEquals(message.usuarioId, 7);
  assertEquals(message.usuario, "Jeff Aporta");
  assertEquals(message.clave, "42:0");
  assertEquals(message.mensajeId, 12);
  assertEquals(message.fecha, 1730000001);
  assertEquals(message.cita, null);
});

Deno.test("la huella lleva la clave del hilo: dos temas, dos mensajes", () => {
  const enTema5 = huellaMessage("-100:5", 77, "hola");
  const enTema6 = huellaMessage("-100:6", 77, "hola");
  assertNotEquals(enTema5, enTema6);
  // el mismo hilo y el mismo mensaje: la misma huella (no se repite)
  assertEquals(huellaMessage("-100:5", 77, "hola"), enTema5);
  // el mismo id pero otro texto: es otro mensaje
  assertNotEquals(huellaMessage("-100:5", 77, "hola otra vez"), enTema5);
});

Deno.test("la huella del mensaje normalizado lleva la clave de su hilo", () => {
  const enGroup = normalizeUpdate({
    message: {
      message_id: 77,
      chat: { id: -100, type: "supergroup", is_forum: true },
      from: { id: 7 },
      message_thread_id: 5,
      text: "hola",
    },
  });
  const enOtherTopic = normalizeUpdate({
    message: {
      message_id: 77,
      chat: { id: -100, type: "supergroup", is_forum: true },
      from: { id: 7 },
      message_thread_id: 6,
      text: "hola",
    },
  });
  if (enGroup?.tipo !== "mensaje" || enOtherTopic?.tipo !== "mensaje") throw new Error("esperaba mensajes");
  assertEquals(enGroup.clave, "-100:5");
  assertEquals(enOtherTopic.clave, "-100:6");
  assertNotEquals(enGroup.huella, enOtherTopic.huella);
});

Deno.test("una nota de voz se marca como tal", () => {
  const message = normalizeUpdate({
    message: {
      message_id: 20,
      chat: { id: 42, type: "private" },
      from: { id: 7 },
      voice: { file_id: "abc", duration: 3 },
    },
  });
  if (message?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(message.esNotaVoz, true);
  assertEquals(message.tieneTexto, false);
  assertEquals(message.descripcion, "una nota de voz (sin transcribir)");
  // la marca "voz" hace que la huella no cambie cuando se transcribe
  assertNotEquals(huellaMessage("42:0", 20, "", "voz"), huellaMessage("42:0", 20, ""));
});

Deno.test("el mensaje de servicio del foro dice como se llama el tema nuevo", () => {
  const topic = normalizeUpdate({
    message: {
      message_id: 30,
      chat: { id: -100, type: "supergroup", is_forum: true },
      message_thread_id: 7,
      forum_topic_created: { name: "Ideas" },
    },
  });
  assertExists(topic);
  if (topic?.tipo !== "tema") throw new Error("esperaba un tema");
  assertEquals(topic.nombre, "Ideas");
  assertEquals(topic.threadId, 7);
  assertEquals(topic.clave, "-100:7");
});

Deno.test("un mensaje sin texto ni contenido no se atiende", () => {
  assertEquals(
    normalizeUpdate({ message: { message_id: 40, chat: { id: 42, type: "private" }, from: { id: 7 } } }),
    null,
  );
});

Deno.test("lo que no es un mensaje se ignora", () => {
  assertEquals(normalizeUpdate(null), null);
  assertEquals(normalizeUpdate("hola"), null);
  assertEquals(normalizeUpdate({ update_id: 1 }), null);
  assertEquals(normalizeUpdate({ callback_query: { id: "1" } }), null);
});

Deno.test("la cita del autor se queda en el mensaje normalizado", () => {
  const message = normalizeUpdate({
    message: {
      message_id: 50,
      chat: { id: 42, type: "private" },
      from: { id: 7 },
      text: "como te dije",
      reply_to_message: {
        message_id: 49,
        chat: { id: 42, type: "private" },
        from: { id: 999, first_name: "Jeff" },
        text: "el texto anterior",
      },
    },
  }, { botId: 999 });
  if (message?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertExists(message.cita);
  assertEquals(message.cita?.origen, "reply_to_message");
  assertEquals(message.cita?.esPropio, true);
});

Deno.test("el registro de huellas no deja pasar dos veces el mismo mensaje", () => {
  const registry = new FingerprintRegistry(10, 5);
  assertEquals(registry.visto("abc"), false);
  assertEquals(registry.marcar("abc"), true);
  assertEquals(registry.visto("abc"), true);
  assertEquals(registry.marcar("abc"), false);
  assertEquals(registry.tamano(), 1);
  assertEquals(registry.listar(), ["abc"]);
});

Deno.test("el registro de huellas se queda con las ultimas cuando se llena", () => {
  const registry = new FingerprintRegistry(4, 2);
  for (let i = 0; i < 4; i++) registry.marcar(`h${i}`);
  assertEquals(registry.tamano(), 4);
  // al pasar del maximo, se queda con las ultimas (no crece sin fin)
  registry.marcar("h4");
  assertEquals(registry.listar(), ["h3", "h4"]);
  assertEquals(registry.tamano(), 2);
});

Deno.test("el texto se lee de text o de caption", () => {
  assertEquals(textOf({ text: "uno" }), "uno");
  assertEquals(textOf({ caption: "dos" }), "dos");
  assertEquals(textOf({ text: "", caption: "tres" }), "tres");
  assertEquals(textOf({}), "");
  assertEquals(textOf(null), "");
});
