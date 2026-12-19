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
import { bloqueOfCitation, extraerCitation, recortar, textOf } from "../../src/moderation/citations.ts";

Deno.test("la cita completa: el autor responde a un mensaje anterior", () => {
  const citation = extraerCitation({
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
  assertExists(citation);
  assertEquals(citation?.origen, "reply_to_message");
  assertEquals(citation?.autor, "Jeff Aporta");
  assertEquals(citation?.autorId, 999);
  assertEquals(citation?.mensajeId, 9);
  assertEquals(citation?.chatId, 42);
  assertEquals(citation?.texto, "el texto anterior");
  assertEquals(citation?.tieneTexto, true);
  assertEquals(citation?.esPropio, true);
});

Deno.test("la cita de solo texto: Telegram no da autor ni id", () => {
  const citation = extraerCitation({
    message_id: 11,
    chat: { id: 42, type: "private" },
    from: { id: 7 },
    text: "esto",
    quote: { text: "lo citado" },
  });
  assertExists(citation);
  assertEquals(citation?.origen, "quote");
  assertEquals(citation?.autor, null);
  assertEquals(citation?.autorId, null);
  assertEquals(citation?.mensajeId, null);
  assertEquals(citation?.texto, "lo citado");
  assertEquals(citation?.tieneChat, false);
});

Deno.test("la cita de otro chat: se dice de donde viene", () => {
  const citation = extraerCitation({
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
  assertExists(citation);
  assertEquals(citation?.origen, "external_reply");
  assertEquals(citation?.autor, "Canal del estudio");
  assertEquals(citation?.chatId, -200);
  assertEquals(citation?.mensajeId, 555);
  assertEquals(citation?.fecha, 1729999998);
});

Deno.test("un mensaje que no cita nada no tiene cita", () => {
  assertEquals(extraerCitation({ message_id: 13, chat: { id: 42 }, text: "hola" }), null);
  assertEquals(extraerCitation(null), null);
});

Deno.test("un mensaje citado sin texto se describe (no se omite)", () => {
  const citation = extraerCitation({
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
  assertExists(citation);
  assertEquals(citation?.tieneTexto, false);
  assertEquals(citation?.descripcion, "una nota de voz (sin transcribir)");
});

Deno.test("el bloque de la cita dice si es un mensaje del propio bot", () => {
  const citation = extraerCitation({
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
  const bloque = bloqueOfCitation(citation, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "[Cita]");
  assertStringIncludes(bloque, "TU mensaje anterior");
  assertStringIncludes(bloque, "lo que dijo el bot");
  assertStringIncludes(bloque, "este mismo hilo");
});

Deno.test("el bloque de la cita avisa si no esta en el historial", () => {
  const citation = extraerCitation({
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
  const bloque = bloqueOfCitation(citation, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "no lo tengo en mi historial");
});

Deno.test("el bloque de la cita usa la transcripcion que ya tiene el bot", () => {
  const citation = extraerCitation({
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
  const bloque = bloqueOfCitation(citation, {
    chatActual: 42,
    threadActual: 0,
    enHistorial: { hay: true, texto: "lo que dijo de verdad" },
  });
  assertStringIncludes(bloque, "lo que dijo de verdad");
  assertStringIncludes(bloque, "lo tengo transcrito en mi historial");
});

Deno.test("una cita de otro chat o de otro tema se dice con honestidad", () => {
  const citation = extraerCitation({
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
  const bloque = bloqueOfCitation(citation, { chatActual: 42, threadActual: 0 });
  assertStringIncludes(bloque, "no tengo ese hilo a la vista");
  assertStringIncludes(bloque, "chat -100");
});

Deno.test("sin cita no hay bloque", () => {
  assertEquals(bloqueOfCitation(null), "");
});

Deno.test("un texto largo se recorta sin partir palabras", () => {
  const long = "palabra ".repeat(200);
  const corto = recortar(long, 50);
  assertEquals(corto.length <= 51, true);
  assertStringIncludes(corto, "…");
  assertEquals(recortar("corto", 50), "corto");
  assertEquals(recortar(null), "");
});

Deno.test("el texto de un mensaje puede venir en caption", () => {
  assertEquals(textOf({ text: "uno" }), "uno");
  assertEquals(textOf({ caption: "dos" }), "dos");
  assertEquals(textOf({ text: "   " }), null);
  assertEquals(textOf(null), null);
});
