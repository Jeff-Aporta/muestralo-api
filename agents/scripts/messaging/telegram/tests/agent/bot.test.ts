/**
 * PRUEBAS DEL MOTOR (recepción → interpretación → respuesta).
 *
 * CERO cuota y SIN red: el cliente de Telegram es falso (guarda lo que se le pide) y el modelo es
 * una función de mentira. Lo que se comprueba es el QUÉ: qué se contesta, en qué hilo y qué NO se
 * hace (nada se repite, nada se contesta fuera de su hilo).
 */
import { assert, assertEquals } from "@std/assert";
import { createMotor } from "../../src/agent/bot.ts";
import type { ClienteTelegram, Destino } from "../../src/channel/telegram-api.ts";

// El estado (los temas) va a una carpeta temporal: las pruebas no tocan el estado de verdad.
const folder = await Deno.makeTempDir({ prefix: "bot-test-" });
Deno.env.set("TELEGRAM_ESTADO_DIR", folder);
globalThis.addEventListener("unload", () => {
  try {
    Deno.removeSync(folder, { recursive: true });
  } catch {
    // nada
  }
});

/** Un cliente de Telegram falso: guarda lo que se le manda. */
function clientFalse(): { cliente: ClienteTelegram; enviados: { destino: Destino; texto: string }[] } {
  const sent: { destino: Destino; texto: string }[] = [];
  const client = {
    base: "https://api.telegram.org",
    listo: true,
    getMe: () => Promise.resolve({}),
    getUpdates: () => Promise.resolve([]),
    sendMessage: (destino: Destino, text: string) => {
      sent.push({ destino, texto: text });
      return Promise.resolve({ message_id: sent.length });
    },
    editMessageText: () => Promise.resolve({}),
    deleteMessage: () => Promise.resolve(true),
    setMessageReaction: () => Promise.resolve(true),
    answerCallbackQuery: () => Promise.resolve(true),
    sendFichero: () => Promise.resolve({}),
  } as unknown as ClienteTelegram;
  return { cliente: client, enviados: sent };
}

/** Un update de Telegram con texto. */
function update(text: string, chatId = 100, threadId = 0, messageId = 1): unknown {
  return {
    update_id: messageId,
    message: {
      message_id: messageId,
      date: 1700000000,
      chat: { id: chatId, type: threadId ? "supergroup" : "private" },
      from: { id: 5, first_name: "Jeff" },
      message_thread_id: threadId,
      text: text,
    },
  };
}

Deno.test("una cortesía se contesta al instante, en su hilo", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({
    cliente: client,
    atajo: (t) => (t.trim() === "hola" ? { id: "saludo", response: "Hola." } : null),
  });
  const r = await motor.atender(update("hola", 100, 7));
  assertEquals(r.tipo, "atendido");
  assertEquals(sent.length, 1);
  assertEquals(sent[0].texto, "Hola.");
  assertEquals(sent[0].destino.chat, 100);
  assertEquals(sent[0].destino.thread, 7);
});

Deno.test("un mensaje que NO es cortesía va al modelo (inyectado)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  let llegoAlModelo = "";
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    contestar: (m) => {
      llegoAlModelo = m.texto;
      return "Respuesta del modelo";
    },
  });
  const r = await motor.atender(update("hazme un resumen"));
  assertEquals(r.tipo, "atendido");
  assertEquals(llegoAlModelo, "hazme un resumen");
  assertEquals(sent[0].texto, "Respuesta del modelo");
});

Deno.test("una regla que lo prohíbe se NIEGA: la negativa la redacta el agente (nunca un texto fijo)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  let decisionRecibida = "";
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    reglas: () => ({ prohibe: ["^borra\\b"] }),
    contestar: (_m, d) => {
      decisionRecibida = d.tipo;
      return "No puedo borrar eso aquí.";
    },
  });
  const r = await motor.atender(update("borra el vídeo"));
  assertEquals(r.tipo, "atendido");
  assertEquals(r.decision?.tipo, "negar");
  assertEquals(decisionRecibida, "negar");
  assertEquals(sent.length, 1);
  assertEquals(sent[0].texto, "No puedo borrar eso aquí.");
});

Deno.test("con agente, una cortesía TAMBIÉN la contesta el agente (no el atajo enlatado)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({
    cliente: client,
    atajo: (t) => (t.trim() === "hola" ? { id: "saludo", response: "Hola." } : null),
    contestar: (m, d) => `agente(${d.tipo}): ${m.texto}`,
  });
  const r = await motor.atender(update("hola"));
  assertEquals(r.tipo, "atendido");
  assertEquals(sent[0].texto, "agente(atajo): hola");
});

Deno.test("con agente, una orden que el despliegue no atiende la contesta el agente", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    comando: () => null,
    contestar: (m, d) => `agente(${d.tipo}): ${m.texto}`,
  });
  const r = await motor.atender(update("/estado"));
  assertEquals(r.tipo, "atendido");
  assertEquals(sent[0].texto, "agente(comando): /estado");
});

Deno.test("el mismo mensaje NO se atiende dos veces", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({ cliente: client, atajo: () => ({ id: "x", response: "ok" }) });
  await motor.atender(update("hola", 100, 0, 42));
  const segundo = await motor.atender(update("hola", 100, 0, 42));
  assertEquals(segundo.tipo, "duplicado");
  assertEquals(sent.length, 1);
});

Deno.test("el mismo message_id en DOS temas son dos mensajes", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({ cliente: client, atajo: () => ({ id: "x", response: "ok" }) });
  await motor.atender(update("hola", 100, 5, 42));
  const other = await motor.atender(update("hola", 100, 6, 42));
  assertEquals(other.tipo, "atendido");
  assertEquals(sent.length, 2);
  assertEquals(sent[1].destino.thread, 6);
});

Deno.test("una orden del bot la ejecuta el bot (sin modelo)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  let llamoAlModelo = false;
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    comando: (name, argumentos) => `orden ${name} ${argumentos}`.trim(),
    contestar: () => {
      llamoAlModelo = true;
      return "no";
    },
  });
  const r = await motor.atender(update("/estado de la cola"));
  assertEquals(r.tipo, "atendido");
  assertEquals(sent[0].texto, "orden estado de la cola");
  assertEquals(llamoAlModelo, false);
});

Deno.test("un tema nuevo se registra y no se contesta", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({ cliente: client, atajo: () => null });
  const r = await motor.atender({
    update_id: 9,
    message: {
      message_id: 9,
      date: 1700000000,
      chat: { id: 100, type: "supergroup", is_forum: true },
      message_thread_id: 3,
      forum_topic_created: { name: "Tema nuevo" },
    },
  });
  assertEquals(r.tipo, "tema");
  assertEquals(sent.length, 0);
});

Deno.test("un mensaje con medio y sin texto no se contesta (lo atiende el camino de los medios)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({ cliente: client, atajo: () => null });
  const r = await motor.atender({
    update_id: 11,
    message: {
      message_id: 11,
      date: 1700000000,
      chat: { id: 100, type: "private" },
      from: { id: 5, first_name: "Jeff" },
      photo: [{ file_id: "abc", file_unique_id: "abc" }],
    },
  });
  assert(r.tipo === "media" || r.tipo === "ignorado");
  assertEquals(sent.length, 0);
});

Deno.test("un update que no es un mensaje se ignora", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const motor = createMotor({ cliente: client });
  const r = await motor.atender({ update_id: 12, poll_answer: { poll_id: "1" } });
  assertEquals(r.tipo, "ignorado");
  assertEquals(sent.length, 0);
});

Deno.test("el razonamiento escrito (<razonamiento>) se separa de la respuesta", async () => {
  const { separateReasoning } = await import("../../src/agent/model.ts");
  const r = separateReasoning("<razonamiento>Hoy es jueves: mañana, viernes.</razonamiento>\nMañana es viernes.");
  assertEquals(r.razonamiento, "Hoy es jueves: mañana, viernes.");
  assertEquals(r.texto, "Mañana es viernes.");
  const t = separateReasoning("<think>a</think>b");
  assertEquals(t, { razonamiento: "a", texto: "b" });
});
