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
import { huellaMensaje, normalizarUpdate, RegistroHuellas, textoDe } from "../../src/channel/reception.ts";

Deno.test("el texto de una foto llega en caption (no se pierde)", () => {
  const mensaje = normalizarUpdate({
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
  assertExists(mensaje);
  if (mensaje?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(mensaje.texto, "esta es la idea del autor");
  assertEquals(mensaje.tieneTexto, true);
  assertEquals(mensaje.tieneMedio, true);
  assertEquals(mensaje.descripcion, "una imagen");
});

Deno.test("el texto de un video tambien llega en caption", () => {
  const mensaje = normalizarUpdate({
    message: {
      message_id: 11,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Jeff" },
      caption: "idea con video",
      video: { file_id: "abc" },
    },
  });
  if (mensaje?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(mensaje.texto, "idea con video");
  assertEquals(mensaje.descripcion, "un video");
});

Deno.test("un mensaje normal trae su texto en text", () => {
  const mensaje = normalizarUpdate({
    message: {
      message_id: 12,
      date: 1730000001,
      chat: { id: 42, type: "private" },
      from: { id: 7, first_name: "Jeff", last_name: "Aporta" },
      text: "hola",
    },
  });
  if (mensaje?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(mensaje.texto, "hola");
  assertEquals(mensaje.usuarioId, 7);
  assertEquals(mensaje.usuario, "Jeff Aporta");
  assertEquals(mensaje.clave, "42:0");
  assertEquals(mensaje.mensajeId, 12);
  assertEquals(mensaje.fecha, 1730000001);
  assertEquals(mensaje.cita, null);
});

Deno.test("la huella lleva la clave del hilo: dos temas, dos mensajes", () => {
  const enTema5 = huellaMensaje("-100:5", 77, "hola");
  const enTema6 = huellaMensaje("-100:6", 77, "hola");
  assertNotEquals(enTema5, enTema6);
  // el mismo hilo y el mismo mensaje: la misma huella (no se repite)
  assertEquals(huellaMensaje("-100:5", 77, "hola"), enTema5);
  // el mismo id pero otro texto: es otro mensaje
  assertNotEquals(huellaMensaje("-100:5", 77, "hola otra vez"), enTema5);
});

Deno.test("la huella del mensaje normalizado lleva la clave de su hilo", () => {
  const enGrupo = normalizarUpdate({
    message: {
      message_id: 77,
      chat: { id: -100, type: "supergroup", is_forum: true },
      from: { id: 7 },
      message_thread_id: 5,
      text: "hola",
    },
  });
  const enOtroTema = normalizarUpdate({
    message: {
      message_id: 77,
      chat: { id: -100, type: "supergroup", is_forum: true },
      from: { id: 7 },
      message_thread_id: 6,
      text: "hola",
    },
  });
  if (enGrupo?.tipo !== "mensaje" || enOtroTema?.tipo !== "mensaje") throw new Error("esperaba mensajes");
  assertEquals(enGrupo.clave, "-100:5");
  assertEquals(enOtroTema.clave, "-100:6");
  assertNotEquals(enGrupo.huella, enOtroTema.huella);
});

Deno.test("una nota de voz se marca como tal", () => {
  const mensaje = normalizarUpdate({
    message: {
      message_id: 20,
      chat: { id: 42, type: "private" },
      from: { id: 7 },
      voice: { file_id: "abc", duration: 3 },
    },
  });
  if (mensaje?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertEquals(mensaje.esNotaVoz, true);
  assertEquals(mensaje.tieneTexto, false);
  assertEquals(mensaje.descripcion, "una nota de voz (sin transcribir)");
  // la marca "voz" hace que la huella no cambie cuando se transcribe
  assertNotEquals(huellaMensaje("42:0", 20, "", "voz"), huellaMensaje("42:0", 20, ""));
});

Deno.test("el mensaje de servicio del foro dice como se llama el tema nuevo", () => {
  const tema = normalizarUpdate({
    message: {
      message_id: 30,
      chat: { id: -100, type: "supergroup", is_forum: true },
      message_thread_id: 7,
      forum_topic_created: { name: "Ideas" },
    },
  });
  assertExists(tema);
  if (tema?.tipo !== "tema") throw new Error("esperaba un tema");
  assertEquals(tema.nombre, "Ideas");
  assertEquals(tema.threadId, 7);
  assertEquals(tema.clave, "-100:7");
});

Deno.test("un mensaje sin texto ni contenido no se atiende", () => {
  assertEquals(
    normalizarUpdate({ message: { message_id: 40, chat: { id: 42, type: "private" }, from: { id: 7 } } }),
    null,
  );
});

Deno.test("lo que no es un mensaje se ignora", () => {
  assertEquals(normalizarUpdate(null), null);
  assertEquals(normalizarUpdate("hola"), null);
  assertEquals(normalizarUpdate({ update_id: 1 }), null);
  assertEquals(normalizarUpdate({ callback_query: { id: "1" } }), null);
});

Deno.test("la cita del autor se queda en el mensaje normalizado", () => {
  const mensaje = normalizarUpdate({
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
  if (mensaje?.tipo !== "mensaje") throw new Error("esperaba un mensaje");
  assertExists(mensaje.cita);
  assertEquals(mensaje.cita?.origen, "reply_to_message");
  assertEquals(mensaje.cita?.esPropio, true);
});

Deno.test("el registro de huellas no deja pasar dos veces el mismo mensaje", () => {
  const registro = new RegistroHuellas(10, 5);
  assertEquals(registro.visto("abc"), false);
  assertEquals(registro.marcar("abc"), true);
  assertEquals(registro.visto("abc"), true);
  assertEquals(registro.marcar("abc"), false);
  assertEquals(registro.tamano(), 1);
  assertEquals(registro.listar(), ["abc"]);
});

Deno.test("el registro de huellas se queda con las ultimas cuando se llena", () => {
  const registro = new RegistroHuellas(4, 2);
  for (let i = 0; i < 4; i++) registro.marcar(`h${i}`);
  assertEquals(registro.tamano(), 4);
  // al pasar del maximo, se queda con las ultimas (no crece sin fin)
  registro.marcar("h4");
  assertEquals(registro.listar(), ["h3", "h4"]);
  assertEquals(registro.tamano(), 2);
});

Deno.test("el texto se lee de text o de caption", () => {
  assertEquals(textoDe({ text: "uno" }), "uno");
  assertEquals(textoDe({ caption: "dos" }), "dos");
  assertEquals(textoDe({ text: "", caption: "tres" }), "tres");
  assertEquals(textoDe({}), "");
  assertEquals(textoDe(null), "");
});
