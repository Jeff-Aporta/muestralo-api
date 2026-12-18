/**
 * EL STT DEL BOT (la nota de voz): qué se comprueba (el QUÉ, no el CÓMO):
 * - el bot usa el MÓDULO COMPARTIDO `ia-gratis` (deno-utils): el audio va al endpoint de transcripción de
 *   Groq con el modelo de Whisper y con una llave; si una llave falla, prueba con la siguiente;
 * - la transcripción se GUARDA en el historial del chat y el modelo la lee (el prompt lleva el texto);
 * - si el STT falla, el bot pide el mensaje POR TEXTO (nunca se queda mudo);
 * - el módulo compartido se consume por CDN con el pin declarado en el `deno.json` del bot (mismo SHA).
 *
 * El audio de prueba es REAL (`tests/fixtures/nota-prueba.ogg`: una nota de voz de 4 s, hecha con el TTS
 * local Kokoro del VPS y convertida con ffmpeg a ogg/opus, que es lo que manda WhatsApp). Ver `agents/runbooks/stt.md`.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "../../plugin/whatsapp/server.ts";
import { crearAsignacion } from "../../src/gateway/assignment.ts";
import { crearCola } from "../../src/core/queue.ts";
import { crearGateway } from "../../src/gateway/gateway.ts";
import { firmar } from "../../src/gateway/signature.ts";
import { crearTranscriptor } from "../../src/agent/stt.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import type { Envio } from "../../src/core/schemas.ts";

const SECRETO = "app-secret-de-prueba";
const PH1 = "1522115044307992";

const EXTRAS = await extrasGateway({ appSecret: SECRETO, db: ":memory:" });
const CFG = EXTRAS.cfg;

/** El audio de prueba (una nota de voz real). */
const AUDIO = await Deno.readFile(new URL("../fixtures/test-note.ogg", import.meta.url));

/** Un `fetch` falso: anota lo que le piden y contesta lo que se le dice. */
function fetchFalso(respuesta: (url: string, headers: Headers, llamada: number) => Response) {
  const llamadas: { url: string; llave: string | null; modelo: string | null; nombre: string | null }[] = [];
  let n = 0;
  const pedir = async (url: string, op?: RequestInit): Promise<Response> => {
    const h = new Headers(op?.headers ?? {});
    const fd = (op?.body ?? null) as FormData | null;
    const archivo = fd?.get("file") as File | null;
    const modelo = fd?.get("model");
    const llamada = n++;
    llamadas.push({
      url,
      llave: h.get("authorization")?.replace("Bearer ", "") ?? null,
      modelo: typeof modelo === "string" ? modelo : null,
      nombre: archivo?.name ?? null,
    });
    return respuesta(url, h, llamada);
  };
  return { llamadas, pedir: pedir as unknown as typeof fetch };
}

/** La respuesta buena de Groq (la transcripción). */
const CON_TEXTO = (texto: string): Response => Response.json({ text: texto });

/** La respuesta mala (cuota agotada). */
const SIN_CUOTA = (): Response => Response.json({ error: { message: "rate limit" } }, { status: 429 });

Deno.test("stt: el módulo compartido manda el audio a Groq con el modelo de Whisper y con una llave", async () => {
  const f = fetchFalso(() => CON_TEXTO("quiero dos pizzas margarita"));
  const stt = crearTranscriptor(CFG, { llaves: { groq: ["gsk_una", "gsk_dos", "gsk_tres"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg; codecs=opus" });
  assertEquals([r.ok, r.texto], [true, "quiero dos pizzas margarita"]);
  assertEquals(f.llamadas.length, 1);
  assertEquals(f.llamadas[0]?.modelo, "whisper-large-v3-turbo");
  assertEquals(f.llamadas[0]?.nombre, "nota.ogg");
  assert(f.llamadas[0]?.url.includes("/audio/transcriptions"));
  assert(f.llamadas[0]?.llave, "la petición va con una llave");
});

Deno.test("stt: si una llave falla (sin cuota), prueba con la siguiente y sale con el texto", async () => {
  const f = fetchFalso((_url, _h, n) => (n === 0 ? SIN_CUOTA() : CON_TEXTO("hola")));
  const stt = crearTranscriptor(CFG, { llaves: { groq: ["gsk_falla1", "gsk_falla2"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg" });
  assertEquals([r.ok, r.texto], [true, "hola"]);
  assert(f.llamadas.length >= 2, "probó con otra llave");
  assert(f.llamadas[0]?.llave !== f.llamadas[1]?.llave, "la llave que falló no se repite");
});

Deno.test("stt: rota las llaves (las llamadas van repartidas entre las 3)", async () => {
  const f = fetchFalso(() => CON_TEXTO("hola"));
  const stt = crearTranscriptor(CFG, { llaves: { groq: ["gsk_rota1", "gsk_rota2", "gsk_rota3"] }, fetch: f.pedir });
  await stt(AUDIO, { tipo: "audio/ogg" });
  await stt(AUDIO, { tipo: "audio/ogg" });
  await stt(AUDIO, { tipo: "audio/ogg" });
  const llaves = f.llamadas.map((c) => c.llave);
  assertEquals(llaves.length, 3);
  assert(llaves[0] !== llaves[1], "la segunda llamada no repite la llave de la primera");
  assert(llaves[1] !== llaves[2], "la tercera llamada no repite la llave de la segunda");
});

Deno.test("stt: sin llaves no hay transcripción (y el bot lo sabe: no se calla)", async () => {
  const stt = crearTranscriptor(CFG, { llaves: { groq: [] }, fetch: fetchFalso(() => CON_TEXTO("x")).pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg" });
  assertEquals(r.ok, false);
  assert(r.error, "dice por qué falló");
});

/** Un webhook con una nota de voz (lo que manda Meta: `type: "audio"` con su `media_id`). */
function payloadAudio(from: string, id: string) {
  return {
    object: "whatsapp_business_account",
    entry: [{
      id: "waba",
      changes: [{
        field: "messages",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "15551833219", phone_number_id: PH1 },
          contacts: [{ profile: { name: "Jeff" }, wa_id: from }],
          messages: [{
            from,
            id,
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "audio",
            audio: { id: "MEDIA-123", mime_type: "audio/ogg; codecs=opus", sha256: "x", voice: true },
          }],
        },
      }],
    }],
  };
}

/** El gateway con el STT y la descarga de medios de mentira (lo que se comprueba es el flujo, no Meta). */
async function montarAudio(stt: ReturnType<typeof crearTranscriptor>) {
  const db = sqliteDatabase();
  const wa = crearWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-chat-assistant", contrato: "# Contrato: Chat" }],
      numeros: [{ iphone: PH1, app: "chat-assistant" }],
    },
  });
  await wa.seed();
  const asignacion = crearAsignacion({ wa, apps: [], appGenerica: "chat-assistant" });
  const enviados: { cuerpo: Record<string, unknown> }[] = [];
  const pedidosBot: { prompt: string }[] = [];
  const cola = crearCola(2);
  const gw = crearGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: [],
    cola,
    asignacion,
    enviar: (_iphone, cuerpo) => {
      enviados.push({ cuerpo });
      return Promise.resolve<Envio>({ ok: true, wamid: `wamid.OUT.${crypto.randomUUID().slice(0, 6)}`, error: null, codigo: null, intentos: 1, reintentable: false });
    },
    cortesia: () => Promise.resolve<Envio>({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (_perfil, prompt) => {
      pedidosBot.push({ prompt });
      return Promise.resolve("Claro, dos pizzas margarita.");
    },
    stt,
    descargarMedio: () => Promise.resolve({ ok: true, bytes: AUDIO, mime: "audio/ogg; codecs=opus", error: null }),
  });
  const crudo = JSON.stringify(payloadAudio("573100000000", "wamid.AUDIO"));
  const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await firmar(crudo, SECRETO) } }));
  await cola.drenar(2000);
  return { db, wa, gw, enviados, pedidosBot, status: res.status };
}

Deno.test("stt: la nota de voz se transcribe, la transcripción queda en el historial y el bot contesta con ella", async () => {
  const f = fetchFalso(() => CON_TEXTO("quiero dos pizzas margarita"));
  const stt = crearTranscriptor(CFG, { llaves: { groq: ["gsk_flujo1"] }, fetch: f.pedir });
  const { db, wa, enviados, pedidosBot, status } = await montarAudio(stt);
  assertEquals(status, 200);
  assertEquals(pedidosBot.length, 1, "el bot contesta con el modelo");
  assert(pedidosBot[0]?.prompt.includes("quiero dos pizzas margarita"), "el modelo lee lo que se oyó");
  assertEquals(enviados.length, 1);
  assertEquals((enviados[0]?.cuerpo["text"] as { body: string }).body, "Claro, dos pizzas margarita.");
  // LA TRANSCRIPCIÓN EN EL HISTORIAL: el chat guarda la nota de voz como un turno del cliente.
  const [conv] = await wa.conversaciones();
  const turnos = await wa.historial(conv!.id);
  assertEquals(turnos.map((t) => t.role), ["user", "assistant"]);
  assertEquals(turnos[0]?.content, "quiero dos pizzas margarita");
  await db.destroy();
});

Deno.test("stt: si el STT falla, el bot pide el mensaje por texto (no se queda mudo)", async () => {
  const f = fetchFalso(() => SIN_CUOTA());
  // `esperaMs`: sin llaves libres el módulo espera antes de reintentar (en la prueba, un instante).
  const stt = crearTranscriptor(CFG, { llaves: { groq: ["gsk_flujo2"] }, fetch: f.pedir, esperaMs: 1 });
  const { db, enviados, pedidosBot } = await montarAudio(stt);
  assertEquals(pedidosBot.length, 0, "sin transcripción no se le pregunta al modelo");
  assertEquals(enviados.length, 1, "el bot contesta algo");
  const cuerpo = (enviados[0]?.cuerpo["text"] as { body: string }).body;
  assert(cuerpo.toLowerCase().includes("texto"), `pide el mensaje por texto: ${cuerpo}`);
  await db.destroy();
});

Deno.test("stt: el módulo compartido se consume por CDN con el pin declarado (repo y SHA de 40 caracteres)", async () => {
  const crudo = await Deno.readTextFile(new URL("../../deno.json", import.meta.url));
  const conf = JSON.parse(crudo) as { imports?: Record<string, string> };
  const alias = conf.imports?.["@jeff-aporta/deno-utils/"] ?? "";
  assert(
    /^https:\/\/cdn\.jsdelivr\.net\/gh\/Jeff-Aporta\/deno-utils@[0-9a-f]{40}\/$/.test(alias),
    `el módulo \`ia-gratis\` se consume por CDN con su pin: ${alias}`,
  );
});
