/**
 * PRUEBAS DE LA RETENCIÓN DE 8 HORAS (lo mínimo: un mensaje de solo texto viejo se purga; uno con
 * adjunto NO; los del autor NO).
 *
 * La parte purgada es pura (no toca ninguna base): aquí se comprueba QUÉ se purga y QUÉ no.
 */
import { assertEquals } from "@std/assert";
import { type FilaRetencion, MARCA_CONSERVAR, planPurgaChat, VENTANA_HORAS } from "../../src/moderation/retention.ts";

const ahora = new Date("2026-12-02T12:00:00.000Z");
const haceMasDeLaVentana = new Date(ahora.getTime() - (VENTANA_HORAS + 1) * 3600 * 1000);
const haceUnMinuto = new Date(ahora.getTime() - 60 * 1000);

/** Una fila del plugin: el hilo, el índice y el historial de versiones. */
function filaPlugin(
  imensaje: string,
  fhcre: Date,
  adjuntos: string[] = [],
): FilaRetencion {
  return {
    iref: "1:0",
    imensaje,
    jcontenido: [{ contenido: "el texto", fhcre: fhcre.toISOString(), adjuntos }],
  };
}

/** Una fila de Telegram: el hilo, el índice, la dirección, la fecha y el msg_id. */
function filaTelegram(
  imensaje: string,
  direccion: "in" | "out",
  ts: Date,
  msgId: number,
): FilaRetencion {
  return {
    clave: "1:0",
    imensaje,
    direccion,
    ts: ts.toISOString(),
    chat_id: "1",
    msg_id_telegram: msgId,
  };
}

Deno.test("un mensaje de solo texto viejo se purga", () => {
  const plan = planPurgaChat({
    mensajes: [filaPlugin("0", haceMasDeLaVentana)],
    companion: [filaTelegram("0", "out", haceMasDeLaVentana, 11)],
    turnos: [],
  }, ahora);

  assertEquals(plan.mensajes.length, 1, "el mensaje de la conversación se purga");
  assertEquals(plan.companion.length, 1, "la fila de Telegram se purga");
  assertEquals(plan.telegram.length, 1, "el mensaje de Telegram del bot se borra del chat");
  assertEquals(plan.telegram[0].message_id, 11);
});

Deno.test("un mensaje con adjunto NO se purga", () => {
  const plan = planPurgaChat({
    mensajes: [filaPlugin("1", haceMasDeLaVentana, ["ficha-de-la-foto"])],
    companion: [filaTelegram("1", "out", haceMasDeLaVentana, 12)],
    turnos: [],
  }, ahora);

  assertEquals(plan.mensajes.length, 0, "un archivo se queda con su descripción");
  assertEquals(plan.companion.length, 0, "la fila del mensaje con adjunto se queda");
  assertEquals(plan.telegram.length, 0, "el mensaje de Telegram con adjunto no se borra");
});

Deno.test("los mensajes del autor NO se purgan", () => {
  const plan = planPurgaChat({
    mensajes: [filaPlugin("2", haceMasDeLaVentana)],
    companion: [filaTelegram("2", "in", haceMasDeLaVentana, 13)],
    turnos: [],
  }, ahora);

  assertEquals(plan.mensajes.length, 0, "el texto del autor se queda");
  assertEquals(plan.companion.length, 0, "la fila del autor se queda");
  assertEquals(plan.telegram.length, 0, "el mensaje del autor no se borra nunca");
});

Deno.test("un mensaje reciente NO se purga", () => {
  const plan = planPurgaChat({
    mensajes: [filaPlugin("3", haceUnMinuto)],
    companion: [filaTelegram("3", "out", haceUnMinuto, 14)],
    turnos: [],
  }, ahora);

  assertEquals(plan.mensajes.length, 0);
  assertEquals(plan.companion.length, 0);
  assertEquals(plan.telegram.length, 0);
});

Deno.test("un mensaje conservado NO se purga (aunque sea viejo)", () => {
  const plan = planPurgaChat({
    mensajes: [{
      ...filaPlugin("4", haceMasDeLaVentana),
      jcontenido: [{
        contenido: `${MARCA_CONSERVAR} la clave del almacén`,
        fhcre: haceMasDeLaVentana.toISOString(),
        adjuntos: [],
      }],
    }],
    companion: [filaTelegram("4", "out", haceMasDeLaVentana, 15)],
    turnos: [],
  }, ahora);

  assertEquals(plan.mensajes.length, 0);
  assertEquals(plan.companion.length, 0);
});

Deno.test("los turnos viejos se purgan", () => {
  const plan = planPurgaChat({
    mensajes: [],
    companion: [],
    turnos: [{ ts_inicio: haceMasDeLaVentana.toISOString(), clave: "1:0" }],
  }, ahora);

  assertEquals(plan.turnos.length, 1);
});
