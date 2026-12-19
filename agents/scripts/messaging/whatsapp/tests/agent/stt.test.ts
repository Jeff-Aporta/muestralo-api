/**
 * EL STT DEL BOT (la nota de voz): qué se comprueba (el QUÉ, no el CÓMO):
 * - el bot usa el MÓDULO COMPARTIDO `ia-gratis` (deno-utils): el audio va al endpoint de transcripción de
 *   Groq con el modelo de Whisper y con una llave; si una llave falla, prueba con la siguiente;
 * - la transcripción se GUARDA en el historial del chat y el modelo la lee (el prompt lleva el texto);
 * - si el STT falla, el bot pide el mensaje POR TEXTO (nunca se queda mudo);
 * - el módulo compartido se consume por CDN con el pin declarado en el `deno.json` del bot (mismo SHA).
 *
 * El audio de prueba es REAL (`tests/fixtures/test-note.ogg`: una nota de voz de 4 s, hecha con el TTS
 * local Kokoro del VPS y convertida con ffmpeg a ogg/opus, que es lo que manda WhatsApp). Ver `agents/runbooks/stt.md`.
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { sign } from "../../src/gateway/signature.ts";
import { createTranscriptor } from "../../src/agent/stt.ts";
import { extrasGateway } from "../gateway/_helpers.ts";
import type { Dispatch } from "../../src/core/schemas.ts";

const SECRET = "app-secret-de-prueba";
const PH1 = "1522115044307992";

const EXTRAS = await extrasGateway({ appSecret: SECRET, db: ":memory:" });
const CFG = EXTRAS.cfg;

/** El audio de prueba (una nota de voz real). */
const AUDIO = await Deno.readFile(new URL("../fixtures/test-note.ogg", import.meta.url));

/** Un `fetch` falso: anota lo que le piden y contesta lo que se le dice. */
function fetchFalse(response: (url: string, headers: Headers, call: number) => Response) {
  const calls: { url: string; llave: string | null; modelo: string | null; nombre: string | null }[] = [];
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
    });
    return response(url, h, call);
  };
  return { llamadas: calls, pedir: pedir as unknown as typeof fetch };
}

/** La respuesta buena de Groq (la transcripción). */
const WITH_TEXT = (text: string): Response => Response.json({ text: text });

/** La respuesta mala (cuota agotada). */
const WITHOUT_QUOTA = (): Response => Response.json({ error: { message: "rate limit" } }, { status: 429 });

Deno.test("stt: el módulo compartido manda el audio a Groq con el modelo de Whisper y con una llave", async () => {
  const f = fetchFalse(() => WITH_TEXT("quiero dos pizzas margarita"));
  const stt = createTranscriptor(CFG, { llaves: { groq: ["gsk_una", "gsk_dos", "gsk_tres"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg; codecs=opus" });
  assertEquals([r.ok, r.texto], [true, "quiero dos pizzas margarita"]);
  assertEquals(f.llamadas.length, 1);
  assertEquals(f.llamadas[0]?.modelo, "whisper-large-v3-turbo");
  assertEquals(f.llamadas[0]?.nombre, "nota.ogg");
  assert(f.llamadas[0]?.url.includes("/audio/transcriptions"));
  assert(f.llamadas[0]?.llave, "la petición va con una llave");
});

Deno.test("stt: si una llave falla (sin cuota), prueba con la siguiente y sale con el texto", async () => {
  const f = fetchFalse((_url, _h, n) => (n === 0 ? WITHOUT_QUOTA() : WITH_TEXT("hola")));
  const stt = createTranscriptor(CFG, { llaves: { groq: ["gsk_falla1", "gsk_falla2"] }, fetch: f.pedir });
  const r = await stt(AUDIO, { tipo: "audio/ogg" });
  assertEquals([r.ok, r.texto], [true, "hola"]);
  assert(f.llamadas.length >= 2, "probó con otra llave");
  assert(f.llamadas[0]?.llave !== f.llamadas[1]?.llave, "la llave que falló no se repite");
});

Deno.test("stt: rota las llaves (las llamadas van repartidas entre las 3)", async () => {
  const f = fetchFalse(() => WITH_TEXT("hola"));
  const stt = createTranscriptor(CFG, { llaves: { groq: ["gsk_rota1", "gsk_rota2", "gsk_rota3"] }, fetch: f.pedir });
  await stt(AUDIO, { tipo: "audio/ogg" });
  await stt(AUDIO, { tipo: "audio/ogg" });
  await stt(AUDIO, { tipo: "audio/ogg" });
  const keys = f.llamadas.map((c) => c.llave);
  assertEquals(keys.length, 3);
  assert(keys[0] !== keys[1], "la segunda llamada no repite la llave de la primera");
  assert(keys[1] !== keys[2], "la tercera llamada no repite la llave de la segunda");
});

Deno.test("stt: sin llaves no hay transcripción (y el bot lo sabe: no se calla)", async () => {
  const stt = createTranscriptor(CFG, { llaves: { groq: [] }, fetch: fetchFalse(() => WITH_TEXT("x")).pedir });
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
async function montarAudio(stt: ReturnType<typeof createTranscriptor>) {
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-chat-assistant", contrato: "# Contrato: Chat" }],
      numeros: [{ iphone: PH1, app: "chat-assistant" }],
    },
  });
  await wa.seed();
  const asignacion = createAssignment({ wa, apps: [], appGenerica: "chat-assistant" });
  const sent: { cuerpo: Record<string, unknown> }[] = [];
  const botOrders: { prompt: string }[] = [];
  const queue = createQueue(2);
  const gw = createGateway({
    ...EXTRAS,
    cfg: CFG,
    wa,
    apps: [],
    cola: queue,
    asignacion,
    enviar: (_iphone, body) => {
      sent.push({ cuerpo: body });
      return Promise.resolve<Dispatch>({ ok: true, wamid: `wamid.OUT.${crypto.randomUUID().slice(0, 6)}`, error: null, codigo: null, intentos: 1, reintentable: false });
    },
    cortesia: () => Promise.resolve<Dispatch>({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false }),
    bot: (_perfil, prompt) => {
      botOrders.push({ prompt });
      return Promise.resolve("Claro, dos pizzas margarita.");
    },
    stt,
    descargarMedio: () => Promise.resolve({ ok: true, bytes: AUDIO, mime: "audio/ogg; codecs=opus", error: null }),
  });
  const crudo = JSON.stringify(payloadAudio("573100000000", "wamid.AUDIO"));
  const res = await gw.fetch(new Request("http://t/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo, SECRET) } }));
  await queue.drenar(2000);
  return { db, wa, gw, enviados: sent, pedidosBot: botOrders, status: res.status };
}

Deno.test("stt: la nota de voz se transcribe, la transcripción queda en el historial y el bot contesta con ella", async () => {
  const f = fetchFalse(() => WITH_TEXT("quiero dos pizzas margarita"));
  const stt = createTranscriptor(CFG, { llaves: { groq: ["gsk_flujo1"] }, fetch: f.pedir });
  const { db, wa, enviados: sent, pedidosBot: botOrders, status } = await montarAudio(stt);
  assertEquals(status, 200);
  assertEquals(botOrders.length, 1, "el bot contesta con el modelo");
  assert(botOrders[0]?.prompt.includes("quiero dos pizzas margarita"), "el modelo lee lo que se oyó");
  assertEquals(sent.length, 1);
  assertEquals((sent[0]?.cuerpo["text"] as { body: string }).body, "Claro, dos pizzas margarita.");
  // LA TRANSCRIPCIÓN EN EL HISTORIAL: el chat guarda la nota de voz como un turno del cliente.
  const [conv] = await wa.conversaciones();
  const turns = await wa.historial(conv!.id);
  assertEquals(turns.map((t) => t.role), ["user", "assistant"]);
  assertEquals(turns[0]?.content, "quiero dos pizzas margarita");
  await db.destroy();
});

Deno.test("stt: si el STT falla, el bot pide el mensaje por texto (no se queda mudo)", async () => {
  const f = fetchFalse(() => WITHOUT_QUOTA());
  // `esperaMs`: sin llaves libres el módulo espera antes de reintentar (en la prueba, un instante).
  const stt = createTranscriptor(CFG, { llaves: { groq: ["gsk_flujo2"] }, fetch: f.pedir, esperaMs: 1 });
  const { db, enviados: sent, pedidosBot: botOrders } = await montarAudio(stt);
  assertEquals(botOrders.length, 0, "sin transcripción no se le pregunta al modelo");
  assertEquals(sent.length, 1, "el bot contesta algo");
  const body = (sent[0]?.cuerpo["text"] as { body: string }).body;
  assert(body.toLowerCase().includes("texto"), `pide el mensaje por texto: ${body}`);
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
