/**
 * PRUEBAS DE LAS CITAS.
 *
 * Lo que se comprueba aqui:
 *   · Telegram entrega la cita de tres maneras (`reply_to_message`, `quote`, `external_reply`) y las
 *     tres se atienden;
 *   · si el autor cita al propio bot, se dice;
 *   · si el mensaje citado no tiene texto, se DESCRIBE (no se omite);
 *   · si es de otro chat o de otro tema, se dice (el bot no puede saber de mas);
 *   · si no esta en el historial del bot, se dice con honestidad.
 */

import { assertEquals, assertExists, assertStringIncludes } from "@std/assert";
import { bloqueDeCita, extraerCita, recortar, textoDe } from "../../src/moderation/citations.ts";

Deno.test("la cita completa: el autor responde a un mensaje anterior", () => {
  const cita = extraerCita({
    message_id: 10,
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "como te dije",
    reply_to_message: {
      message_id: 9,
      date: 1729999999,
      chat: { id: 42, type: "private" },
      from: { id: 999, first_name: "Jeff", last_name: "Aporta" },
      text: "el texto anterior",
    },
  }, { botId: 999 });
  assertExists(cita);
  assertEquals(cita?.origen, "reply_to_message");
  assertEquals(cita?.autor, "Jeff Aporta");
  assertEquals(cita?.autorId, 999);
  assertEquals(cita?.mensajeId, 9);
  assertEquals(cita?.chatId, 42);
  assertEquals(cita?.texto, "el texto anterior");
  assertEquals(cita?.tieneTexto, true);
  assertEquals(cita?.esPropio, true);
});

Deno.test("la cita de solo texto: Telegram no da autor ni id", () => {
  const cita = extraerCita({
    message_id: 11,
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "esto",
    quote: { text: "lo citado" },
  });
  assertExists(cita);
  assertEquals(cita?.origen, "quote");
  assertEquals(cita?.autor, null);
  assertEquals(cita?.autorId, null);
  assertEquals(cita?.mensajeId, null);
  assertEquals(cita?.texto, "lo citado");
  assertEquals(cita?.tieneChat, false);
});

Deno.test("la cita de otro chat: se dice de donde viene", () => {
  const cita = extraerCita({
    message_id: 12,
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "esto",
    external_reply: {
      origin: {
        type: "channel",
        date: 1729999998,
        sender_chat: { id: -200, title: "Canal del estudio" },
        chat: { id: -200, type: "channel" },
        message_id: 555,
      },
      chat: { id: -200, type: "channel" },
      message_id: 555,
      text: "lo del canal",
    },
  });
  assertExists(cita);
  assertEquals(cita?.origen, "external_reply");
  assertEquals(cita?.autor, "Canal del estudio");
  assertEquals(cita?.chatId, -200);
  assertEquals(cita?.mensajeId, 555);
  assertEquals(cita?.fecha, 1729999998);
});

Deno.test("un mensaje que no cita nada no tiene cita", () => {
  assertEquals(extraerCita({ message_id: 13, chat: { id: 42 }, text: "hola" }), null);
  assertEquals(extraerCita(null), null);
});

Deno.test("un mensaje citado sin texto se describe (no se omite)", () => {
  const cita = extraerCita({
    message_id: 14,
    chat: { id: 42, type: "private" },
    text: "mira esto",
    reply_to_message: {
      message_id: 13,
      chat: { id: 42, type: "private" },
      from: { id: 999 },
      voice: { file_id: "abc" },
    },
  });
  assertExists(cita);
  assertEquals(cita?.tieneTexto, false);
  assertEquals(cita?.descripcion, "una nota de voz (sin transcribir)");
});

Deno.test("el bloque de la cita dice si es un mensaje del propio bot", () => {
  const cita = extraerCita({
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "vale",
    reply_to_message: {
      message_id: 9,
      chat: { id: 42, type: "private" },
      from: { id: 999 },
      text: "lo que dijo el bot",
    },
  }, { botId: 999 });
  const bloque = bloqueDeCita(cita, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "[Cita]");
  assertStringIncludes(bloque, "TU mensaje anterior");
  assertStringIncludes(bloque, "lo que dijo el bot");
  assertStringIncludes(bloque, "este mismo hilo");
});

Deno.test("el bloque de la cita avisa si no esta en el historial", () => {
  const cita = extraerCita({
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "vale",
    reply_to_message: {
      message_id: 9,
      chat: { id: 42, type: "private" },
      from: { id: 999 },
      text: "lo que dijo el bot",
    },
  });
  const bloque = bloqueDeCita(cita, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "no lo tengo en mi historial");
});

Deno.test("el bloque de la cita usa la transcripcion que ya tiene el bot", () => {
  const cita = extraerCita({
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "vale",
    reply_to_message: {
      message_id: 9,
      chat: { id: 42, type: "private" },
      from: { id: 999 },
      voice: { file_id: "abc" },
    },
  });
  const bloque = bloqueDeCita(cita, {
    chatActual: 42,
    threadActual: 0,
    enHistorial: { hay: true, texto: "lo que dijo de verdad" },
  });
  assertStringIncludes(bloque, "lo que dijo de verdad");
  assertStringIncludes(bloque, "lo tengo transcrito en mi historial");
});

Deno.test("una cita de otro chat o de otro tema se dice con honestidad", () => {
  const cita = extraerCita({
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "vale",
    reply_to_message: {
      message_id: 9,
      chat: { id: -100, type: "supergroup" },
      from: { id: 999 },
      message_thread_id: 4,
      text: "lo de alli",
    },
  });
  const bloque = bloqueDeCita(cita, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "no tengo ese hilo a la vista");
  assertStringIncludes(bloque, "chat -100");
});

Deno.test("sin cita no hay bloque", () => {
  assertEquals(bloqueDeCita(null), "");
});

Deno.test("un texto largo se recorta sin partir palabras", () => {
  const largo = "palabra ".repeat(200);
  const corto = recortar(largo, 50);
  assertEquals(corto.length <= 51, true);
  assertStringIncludes(corto, "…");
  assertEquals(recortar("corto", 50), "corto");
  assertEquals(recortar(null), "");
});

Deno.test("el texto de un mensaje puede venir en caption", () => {
  assertEquals(textoDe({ text: "uno" }), "uno");
  assertEquals(textoDe({ caption: "dos" }), "dos");
  assertEquals(textoDe({ text: "   " }), null);
  assertEquals(textoDe(null), null);
});
