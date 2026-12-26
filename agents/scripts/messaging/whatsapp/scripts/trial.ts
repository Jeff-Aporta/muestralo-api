/**
 * ENSAYO CON EL MODELO DE VERDAD (no es una prueba de `tests/`: cuesta modelo y habla con el CRM de verdad).
 *
 * Arma el bot igual que `src/index.ts` (clasificador, guardián, ramas, perfil dsh, CRM real) pero con una base en
 * memoria, archivos temporales y un Meta FALSO que solo anota lo que se mandaría: nada sale por WhatsApp. Cada
 * conversación es de un número falso; los mensajes se mandan en orden y se imprime lo que el bot contestaría.
 *
 *   deno run -A scripts/trial.ts --app <app> --guion runbooks/ensayos/guion.json   (EJEMPLO: --app demo)
 *
 * El guion: [{ "nombre": "Laura (prueba)", "telefono": "573000000101", "mensajes": ["hola", "..."] }, ...]
 * Lo que se observa y se concluye va a mano a `runbooks/ensayos.md`.
 */
import { dirname, join } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../plugin/whatsapp/server.ts";
import { loadApps, cfgOfPlugin } from "../src/gateway/apps.ts";
import { loadConfig, loadSecrets } from "../src/core/config.ts";
import { loadRegistry } from "../src/gateway/branches.ts";
import { createAcortador } from "../src/gateway/shortener.ts";
import { createQueue } from "../src/core/queue.ts";
import { createCrmClient } from "../src/payments/crm-api.ts";
import { createQueueErrors } from "../src/core/errors.ts";
import { createStorageOtp } from "../src/clients/otp.ts";
import { createPending } from "../src/core/pending.ts";
import { createClientsStorage } from "../src/clients/clients.ts";
import { createBotDsh } from "../src/agent/dsh-bot.ts";
import { createAttemptsRegistry } from "../src/core/attempts.ts";
import { createRiskRegistry } from "../src/payments/risk.ts";
import { createTracking } from "../src/payments/tracking.ts";
import { createClassifierLocal } from "../src/agent/classifier.ts";
import { createDetectorLanguage } from "../src/agent/language.ts";
import { createLauncher } from "../src/agent/launcher.ts";
import { createStorageTopic, createDecideTopic, createFilterTopic } from "../src/agent/topic-filter.ts";
import { createClientIdentity } from "../src/clients/identity.ts";
import { createClientAccess } from "../src/clients/access.ts";
import { createClientProfile } from "../src/clients/profile.ts";
import { createEnrutador } from "../src/agent/router.ts";
import { createResolvedorRoles } from "../src/clients/roles.ts";
import { createGateway } from "../src/gateway/gateway.ts";
import { createEmbebedorLocal } from "../src/agent/clean-response.ts";
import type { Dispatch } from "../src/core/schemas.ts";

const arg = (k: string, def = "") => {
  const i = Deno.args.indexOf(k);
  return i >= 0 ? Deno.args[i + 1] ?? def : def;
};
const slug = arg("--app", "demo");   // EJEMPLO por defecto: la app de calibración (el guion manda sobre esto)
const script = JSON.parse(await Deno.readTextFile(arg("--guion", "runbooks/ensayos/guion.json"))) as { nombre: string; telefono: string; mensajes: string[] }[];

const tmp = await Deno.makeTempDir({ prefix: "ensayo-wa-" });
const sec = loadSecrets();
const base = loadConfig(sec);
// Los almacenes locales, en temporales: el ensayo no toca los datos del bot de verdad.
const cfg = {
  ...base,
  archivoErrores: join(tmp, "errores.json"), archivoOtp: join(tmp, "otp.json"), archivoPendientes: join(tmp, "pendientes.json"),
  archivoClientes: join(tmp, "clientes.json"), archivoIntentos: join(tmp, "intentos.json"), archivoRiesgo: join(tmp, "riesgo.json"),
  archivoSeguimiento: join(tmp, "seguimiento.json"), archivoTema: join(tmp, "tema.json"), seguimientoMs: 0,
};
const IPHONE = "999000000000001";
const apps = loadApps(cfg.appsDir).map((a) => (a.slug === slug ? { ...a, telefonos: [IPHONE] } : { ...a, telefonos: [] }));
const registry = loadRegistry(cfg.ramas);
await Deno.mkdir(dirname(join(tmp, "x")), { recursive: true });
const db = sqliteDatabase(join(tmp, "wa.sqlite"));
const plugin = cfgOfPlugin(apps, { ...sec, numeros: [] }, cfg.appGenerica);
const wa = createWhatsapp({ db, cfg: plugin });
await wa.seed();

// EL META FALSO: anota lo que saldría y responde «enviado».
const outputs: { para: string; texto: string }[] = [];
const ok = (): Dispatch => ({ ok: true, wamid: `wamid.ensayo.${outputs.length}`, error: null, codigo: null, intentos: 1, reintentable: false });
const send = (_iphone: string, body: Record<string, unknown>) => {
  const t = (body["text"] as { body?: string } | undefined)?.body ?? `[${String(body["type"])}]`;
  outputs.push({ para: String(body["to"] ?? ""), texto: t });
  return Promise.resolve(ok());
};

const crm = createCrmClient(cfg);
const classifier = registry.clasificacion.localActivo ? createClassifierLocal({ url: registry.clasificacion.localUrl, timeoutMs: registry.clasificacion.localTimeoutMs }) : null;
const embebedor = registry.clasificacion.localActivo ? createEmbebedorLocal(registry.clasificacion.localUrl) : null;
const launcher = createLauncher(cfg);
const topic = registry.tema.activa
  ? createFilterTopic({
    ajustes: registry.tema,
    almacen: createStorageTopic(cfg.archivoTema),
    embebedor,
    decidir: createDecideTopic(launcher, { modelo: registry.clasificacion.pila || registry.clasificacion.modelo, perfil: registry.clasificacion.perfil, timeoutMs: registry.tema.timeoutMs }),
  })
  : null;
const enrutador = createEnrutador({
  cfg, registro: registry, lanzador: launcher,
  // Los mensajes del guion los escribimos nosotros y no pasan por el CRM: no hay a quien preguntar por ellos.
  guardian: ({ wamid, previos }) => Promise.resolve({ clase: "normal", limpios: new Set([wamid ?? "", ...previos ?? []]) }),
  clasificador: classifier ?? undefined, crm,
  errores: createQueueErrors(cfg.archivoErrores), otp: createStorageOtp(cfg.archivoOtp), pendientes: createPending(cfg.archivoPendientes),
  clientes: createClientsStorage(cfg.archivoClientes), roles: createResolvedorRoles(cfg.roots, crm), intentos: createAttemptsRegistry(cfg.archivoIntentos),
  riesgo: createRiskRegistry(cfg.archivoRiesgo), seguimiento: createTracking(cfg.archivoSeguimiento),
  acortador: await createAcortador({ db, basePublica: "https://ensayo.invalid" }), tema: topic,
  acceso: createClientAccess(crm), identidad: createClientIdentity(crm),
});
const queue = createQueue(1);
const gw = createGateway({
  cfg, wa, apps, enviar: send, cortesia: () => Promise.resolve(ok()), bot: createBotDsh(cfg, registry.charla.modelo), cola: queue, enrutador,
  otp: createStorageOtp(cfg.archivoOtp), errores: createQueueErrors(cfg.archivoErrores), registro: registry, intentos: createAttemptsRegistry(cfg.archivoIntentos),
  identidad: createClientIdentity(crm), perfil: createClientProfile(crm), riesgo: createRiskRegistry(cfg.archivoRiesgo),
  embebedor,
  // EL DETECTOR DEL IDIOMA (lo dice el modelo): la respuesta sale en el idioma del cliente.
  idioma: createDetectorLanguage(launcher, {
    modelo: registry.clasificacion.pila || registry.clasificacion.modelo,
    perfil: registry.clasificacion.perfil,
    timeoutMs: Math.min(registry.clasificacion.timeoutMs, 30_000),
  }),
});

/** Firma como Meta (con el App Secret del entorno). */
async function sign(body: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(cfg.appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const f = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(body)));
  return "sha256=" + [...f].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let n = 0;
for (const c of script) {
  console.log(`\n══════ ${c.nombre} (${c.telefono})`);
  for (const m of c.mensajes) {
    const before = outputs.length;
    const payload = {
      object: "whatsapp_business_account",
      entry: [{ id: "waba", changes: [{ field: "messages", value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "999", phone_number_id: IPHONE },
        contacts: [{ profile: { name: c.nombre }, wa_id: c.telefono }],
        messages: [{ from: c.telefono, id: `wamid.ensayo.in.${++n}`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: m } }],
      } }] }],
    };
    const crudo = JSON.stringify(payload);
    await gw.fetch(new Request("http://ensayo/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await sign(crudo) } }));
    await queue.drenar(240_000);
    const r = outputs.slice(before).map((s) => s.texto).join("\n   ") || "(el bot no contestó)";
    console.log(`👤 ${m}\n🤖 ${r}`);
  }
}
await db.destroy?.();
console.log(`\n(temporales en ${tmp})`);
