/**
 * PRUEBAS DE LA RETENCIÓN DE 8 HORAS (lo mínimo: un mensaje de solo texto viejo se purga; uno con
 * adjunto NO; los del autor NO).
 *
 * La parte purgada es pura (no toca ninguna base): aquí se comprueba QUÉ se purga y QUÉ no.
 */
import { assertEquals } from "@std/assert";
import { type RowRetention, BRAND_CONSERVAR, planPurgeChat, WINDOW_HOURS } from "../../src/moderation/retention.ts";

const now = new Date("2026-12-02T12:00:00.000Z");
const doesMasOfLaWindow = new Date(now.getTime() - (WINDOW_HOURS + 1) * 3600 * 1000);
const doesUnMinute = new Date(now.getTime() - 60 * 1000);

/** Una fila del plugin: el hilo, el índice y el historial de versiones. */
function rowPlugin(
  imensaje: string,
  fhcre: Date,
  adjuntos: string[] = [],
): RowRetention {
  return {
    iref: "1:0",
    imensaje,
    jcontenido: [{ contenido: "el texto", fhcre: fhcre.toISOString(), adjuntos }],
  };
}

/** Una fila de Telegram: el hilo, el índice, la dirección, la fecha y el msg_id. */
function rowTelegram(
  imensaje: string,
  address: "in" | "out",
  ts: Date,
  msgId: number,
): RowRetention {
  return {
    clave: "1:0",
    imensaje,
    direccion: address,
    ts: ts.toISOString(),
    chat_id: "1",
    msg_id_telegram: msgId,
  };
}

Deno.test("un mensaje de solo texto viejo se purga", () => {
  const plan = planPurgeChat({
    mensajes: [rowPlugin("0", doesMasOfLaWindow)],
    companion: [rowTelegram("0", "out", doesMasOfLaWindow, 11)],
    turnos: [],
  }, now);

  assertEquals(plan.mensajes.length, 1, "el mensaje de la conversación se purga");
  assertEquals(plan.companion.length, 1, "la fila de Telegram se purga");
  assertEquals(plan.telegram.length, 1, "el mensaje de Telegram del bot se borra del chat");
  assertEquals(plan.telegram[0].message_id, 11);
});

Deno.test("un mensaje con adjunto NO se purga", () => {
  const plan = planPurgeChat({
    mensajes: [rowPlugin("1", doesMasOfLaWindow, ["ficha-de-la-foto"])],
    companion: [rowTelegram("1", "out", doesMasOfLaWindow, 12)],
    turnos: [],
  }, now);

  assertEquals(plan.mensajes.length, 0, "un archivo se queda con su descripción");
  assertEquals(plan.companion.length, 0, "la fila del mensaje con adjunto se queda");
  assertEquals(plan.telegram.length, 0, "el mensaje de Telegram con adjunto no se borra");
});

Deno.test("los mensajes del autor NO se purgan", () => {
  const plan = planPurgeChat({
    mensajes: [rowPlugin("2", doesMasOfLaWindow)],
    companion: [rowTelegram("2", "in", doesMasOfLaWindow, 13)],
    turnos: [],
  }, now);

  assertEquals(plan.mensajes.length, 0, "el texto del autor se queda");
  assertEquals(plan.companion.length, 0, "la fila del autor se queda");
  assertEquals(plan.telegram.length, 0, "el mensaje del autor no se borra nunca");
});

Deno.test("un mensaje reciente NO se purga", () => {
  const plan = planPurgeChat({
    mensajes: [rowPlugin("3", doesUnMinute)],
    companion: [rowTelegram("3", "out", doesUnMinute, 14)],
    turnos: [],
  }, now);

  assertEquals(plan.mensajes.length, 0);
  assertEquals(plan.companion.length, 0);
  assertEquals(plan.telegram.length, 0);
});

Deno.test("un mensaje conservado NO se purga (aunque sea viejo)", () => {
  const plan = planPurgeChat({
    mensajes: [{
      ...rowPlugin("4", doesMasOfLaWindow),
      jcontenido: [{
        contenido: `${BRAND_CONSERVAR} la clave del almacén`,
        fhcre: doesMasOfLaWindow.toISOString(),
        adjuntos: [],
      }],
    }],
    companion: [rowTelegram("4", "out", doesMasOfLaWindow, 15)],
    turnos: [],
  }, now);

  assertEquals(plan.mensajes.length, 0);
  assertEquals(plan.companion.length, 0);
});

Deno.test("los turnos viejos se purgan", () => {
  const plan = planPurgeChat({
    mensajes: [],
    companion: [],
    turnos: [{ ts_inicio: doesMasOfLaWindow.toISOString(), clave: "1:0" }],
  }, now);

  assertEquals(plan.turnos.length, 1);
});
