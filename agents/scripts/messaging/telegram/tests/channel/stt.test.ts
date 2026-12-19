/**
 * PRUEBAS DEL STT DEL BOT DE TELEGRAM (la nota de voz).
 *
 * CERO cuota y SIN red: el cliente de Telegram es falso (devuelve un audio de mentira), el módulo
 * compartido `ia-gratis` habla con un `fetch` falso y el modelo es una función de mentira. Lo que se
 * comprueba es el QUÉ:
 * - la nota de voz se baja de Telegram y se transcribe con el MÓDULO COMPARTIDO (el mismo que usa el
 *   bot de WhatsApp);
 * - la respuesta se genera con el TEXTO TRANSCRITO;
 * - si el STT falla, el bot pide el mensaje POR TEXTO (nunca se queda mudo);
 * - el módulo compartido se consume por CDN con el pin declarado en el `deno.json` del bot (mismo repo y mismo SHA).
 */
import { assert, assertEquals } from "@std/assert";
import { createMotor } from "../../src/agent/bot.ts";
import { createTranscriptor } from "../../src/channel/stt.ts";
import type { ClienteTelegram, Destino } from "../../src/channel/telegram-api.ts";

// El estado (los temas) va a una carpeta temporal: las pruebas no tocan el estado de verdad.
const folder = await Deno.makeTempDir({ prefix: "stt-test-" });
Deno.env.set("TELEGRAM_ESTADO_DIR", folder);
globalThis.addEventListener("unload", () => {
  try {
    Deno.removeSync(folder, { recursive: true });
  } catch {
    // nada
  }
});

/** El audio de prueba (unos bytes: al STT de mentira le da igual el contenido). */
const AUDIO = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00]);

/** Un `fetch` falso: anota lo que le piden (con los BYTES del audio) y contesta lo que se le dice. */
function fetchFalse(response: (call: number) => Response) {
  const calls: {
    url: string;
    llave: string | null;
    modelo: string | null;
    nombre: string | null;
    bytes: Uint8Array | null;
  }[] = [];
  let n = 0;
  const pedir = async (url: string, op?: RequestInit): Promise<Response> => {
    const h = new Headers(op?.headers ?? {});
    const fd = (op?.body ?? null) as FormData | null;
    const file = fd?.get("file") as File | null;
    const modelo = fd?.get("model");
    const call = n++;
    calls.push({
      url,
      llave: h.get("authorization")?.replace("Bearer ", "") ?? null,
      modelo: typeof modelo === "string" ? modelo : null,
      nombre: file?.name ?? null,
      bytes: file ? new Uint8Array(await file.arrayBuffer()) : null,
    });
    return response(call);
  };
  return { llamadas: calls, pedir: pedir as unknown as typeof fetch };
}

/** La respuesta buena de Groq (la transcripción). */
const WITH_TEXT = (text: string): Response => Response.json({ text: text });

/** La respuesta mala (cuota agotada). */
const WITHOUT_QUOTA = (): Response => Response.json({ error: { message: "rate limit" } }, { status: 429 });

/** Un cliente de Telegram falso: guarda lo que se le manda y devuelve un audio. */
function clientFalse(): { cliente: ClienteTelegram; enviados: { destino: Destino; texto: string }[]; bajados: string[] } {
  const sent: { destino: Destino; texto: string }[] = [];
  const bajados: string[] = [];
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
    descargarArchivo: (fileId: string) => {
      bajados.push(fileId);
      return Promise.resolve({ nombre: "nota.ogg", tipo: "audio/ogg", datos: AUDIO });
    },
  } as unknown as ClienteTelegram;
  return { cliente: client, enviados: sent, bajados };
}

/** Un update de Telegram con una nota de voz. */
function updateVoice(chatId = 100, threadId = 0, messageId = 7): unknown {
  return {
    update_id: messageId,
    message: {
      message_id: messageId,
      date: 1700000000,
      chat: { id: chatId, type: threadId ? "supergroup" : "private" },
      from: { id: 5, first_name: "Jeff" },
      message_thread_id: threadId,
      voice: { file_id: "FILE-VOZ-1", file_unique_id: "u1", duration: 4, mime_type: "audio/ogg" },
    },
  };
}

Deno.test("stt: la nota de voz se transcribe con el módulo compartido (Groq, el modelo de Whisper)", async () => {
  const f = fetchFalse(() => WITH_TEXT("quiero dos pizzas margarita"));
  const stt = createTranscriptor({ llaves: { groq: ["gsk_una", "gsk_dos", "gsk_tres"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { nombre: "nota.ogg", tipo: "audio/ogg" });
  assertEquals([r.ok, r.texto], [true, "quiero dos pizzas margarita"]);
  assertEquals(f.llamadas.length, 1);
  assertEquals(f.llamadas[0]?.modelo, "whisper-large-v3-turbo");
  assertEquals(f.llamadas[0]?.nombre, "nota.ogg");
  assert(f.llamadas[0]?.url.includes("/audio/transcriptions"));
  assert(f.llamadas[0]?.llave, "la petición va con una llave");
});

Deno.test("stt: si una llave falla (sin cuota), prueba con la siguiente y sale con el texto", async () => {
  const f = fetchFalse((n) => (n === 0 ? WITHOUT_QUOTA() : WITH_TEXT("hola")));
  const stt = createTranscriptor({ llaves: { groq: ["gsk_falla1", "gsk_falla2"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg" });
  assertEquals([r.ok, r.texto], [true, "hola"]);
  assert(f.llamadas.length >= 2, "probó con otra llave");
  assert(f.llamadas[0]?.llave !== f.llamadas[1]?.llave, "la llave que falló no se repite");
});

Deno.test("stt: sin llaves no hay transcripción (y el bot lo sabe: no se calla)", async () => {
  const stt = createTranscriptor({ llaves: { groq: [] }, fetch: fetchFalse(() => WITH_TEXT("x")).pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg" });
  assertEquals(r.ok, false);
  assert(r.error, "dice por qué falló");
});

Deno.test("stt: la nota de voz se baja de Telegram, se transcribe y el modelo contesta con el texto", async () => {
  const { cliente: client, enviados: sent, bajados } = clientFalse();
  const f = fetchFalse(() => WITH_TEXT("quiero dos pizzas margarita"));
  let llegoAlModelo = "";
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    transcribir: createTranscriptor({ llaves: { groq: ["gsk_flujo1"] }, fetch: f.pedir }),
    contestar: (m) => {
      llegoAlModelo = m.texto;
      return "Dos pizzas margarita, apuntado.";
    },
  });
  const r = await motor.atender(updateVoice());
  assertEquals(r.tipo, "atendido");
  assertEquals(bajados, ["FILE-VOZ-1"], "bajó la nota de voz de Telegram");
  assertEquals(llegoAlModelo, "quiero dos pizzas margarita", "el modelo lee lo que se oyó");
  assertEquals(sent.length, 1);
  assertEquals(sent[0].texto, "Dos pizzas margarita, apuntado.");
});

Deno.test("stt: si el STT falla y hay agente, el AGENTE contesta sabiendo que no se pudo transcribir (nunca un texto fijo)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const f = fetchFalse(() => WITHOUT_QUOTA());
  let reason = "";
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    transcribir: createTranscriptor({ llaves: { groq: ["gsk_flujo2"] }, fetch: f.pedir, esperaMs: 1 }),
    contestar: (_m, d) => {
      reason = d.tipo === "media" ? d.motivo : "";
      return "No pude oír la nota; ¿me lo escribe?";
    },
  });
  const r = await motor.atender(updateVoice(100, 0, 8));
  assertEquals(r.tipo, "atendido");
  assert(reason.includes("no se pudo transcribir"), "el agente sabe que la nota no se transcribió");
  assertEquals(sent.length, 1, "el bot contesta algo");
  assertEquals(sent[0].texto, "No pude oír la nota; ¿me lo escribe?");
});

Deno.test("stt: si el STT falla y NO hay agente, el motor pide el mensaje por texto (no se queda mudo)", async () => {
  const { cliente: client, enviados: sent } = clientFalse();
  const f = fetchFalse(() => WITHOUT_QUOTA());
  const motor = createMotor({
    cliente: client,
    atajo: () => null,
    transcribir: createTranscriptor({ llaves: { groq: ["gsk_flujo2"] }, fetch: f.pedir, esperaMs: 1 }),
  });
  const r = await motor.atender(updateVoice(100, 0, 8));
  assertEquals(r.tipo, "atendido");
  assertEquals(sent.length, 1, "el bot contesta algo");
  assert(sent[0].texto.toLowerCase().includes("escribe"), `pide el mensaje por texto: ${sent[0].texto}`);
});

Deno.test("stt: el audio real (una nota de voz) se manda a Groq entero, con su nombre", async () => {
  // El audio de verdad (una nota de voz de 4 s, ogg/opus): el que se usa en la prueba real.
  const audio = await Deno.readFile(new URL("../test-note.ogg", import.meta.url));
  assertEquals(new TextDecoder().decode(audio.slice(0, 4)), "OggS", "el audio de prueba es un Ogg de verdad");
  const f = fetchFalse(() => WITH_TEXT("hola, quiero dos pizzas margarita"));
  const stt = createTranscriptor({ llaves: { groq: ["gsk_real"] }, fetch: f.pedir });
  const r = await stt(audio, { nombre: "test-note.ogg", tipo: "audio/ogg" });
  assertEquals(r.ok, true);
  assertEquals(f.llamadas.length, 1);
  assertEquals(f.llamadas[0]?.nombre, "test-note.ogg", "el audio va con su nombre (Groq mira la extensión)");
  assertEquals(f.llamadas[0]?.bytes?.length, audio.length, "se manda el audio entero, sin recortar");
  assertEquals(f.llamadas[0]?.modelo, "whisper-large-v3-turbo");
});

Deno.test("stt: el módulo compartido se consume por CDN con el pin declarado (mismo repo y mismo SHA)", async () => {
  const crudo = await Deno.readTextFile(new URL("../../deno.json", import.meta.url));
  const conf = JSON.parse(crudo) as { imports?: Record<string, string> };
  const alias = conf.imports?.["@jeff-aporta/deno-utils/"] ?? "";
  assert(
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/Jeff-Aporta\/deno-utils@[0-9a-f]{40}\/$/.test(alias),
    `el módulo \`ia-gratis\` se consume por CDN con su pin: ${alias}`,
  );
});
