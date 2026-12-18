/**
 * ENSAYO CON EL MODELO DE VERDAD (no es una prueba de `tests/`: cuesta modelo y habla con el CRM de verdad).
 *
 * Arma el bot igual que `src/index.ts` (clasificador, guardián, ramas, perfil dsh, CRM real) pero con una base en
 * memoria, archivos temporales y un Meta FALSO que solo anota lo que se mandaría: nada sale por WhatsApp. Cada
 * conversación es de un número falso; los mensajes se mandan en orden y se imprime lo que el bot contestaría.
 *
 *   deno run -A scripts/ensayo.ts --app <app> --guion runbooks/ensayos/guion.json   (EJEMPLO: --app demo)
 *
 * El guion: [{ "nombre": "Laura (prueba)", "telefono": "573000000101", "mensajes": ["hola", "..."] }, ...]
 * Lo que se observa y se concluye va a mano a `runbooks/ensayos.md`.
 */
import { dirname, join } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { crearWhatsapp } from "../plugin/whatsapp/server.ts";
import { cargarApps, cfgDePlugin } from "../src/gateway/apps.ts";
import { cargarConfig, cargarSecretos } from "../src/core/config.ts";
import { cargarRegistro } from "../src/gateway/branches.ts";
import { crearAcortador } from "../src/gateway/shortener.ts";
import { crearCola } from "../src/core/queue.ts";
import { crearClienteCrm } from "../src/payments/crm-api.ts";
import { crearColaErrores } from "../src/core/errors.ts";
import { crearAlmacenOtp } from "../src/clients/otp.ts";
import { crearPendientes } from "../src/core/pending.ts";
import { crearAlmacenClientes } from "../src/clients/clients.ts";
import { crearBotDsh } from "../src/agent/dsh-bot.ts";
import { crearRegistroIntentos } from "../src/core/attempts.ts";
import { crearRegistroRiesgo } from "../src/payments/risk.ts";
import { crearSeguimiento } from "../src/payments/tracking.ts";
import { crearClasificadorLocal } from "../src/agent/classifier.ts";
import { crearDetectorIdioma } from "../src/agent/language.ts";
import { crearLanzador } from "../src/agent/launcher.ts";
import { crearAlmacenTema, crearDecidirTema, crearFiltroTema } from "../src/agent/topic-filter.ts";
import { crearClienteIdentidad } from "../src/clients/identity.ts";
import { crearClienteAcceso } from "../src/clients/access.ts";
import { crearClientePerfil } from "../src/clients/profile.ts";
import { crearEnrutador } from "../src/agent/router.ts";
import { crearResolvedorRoles } from "../src/clients/roles.ts";
import { crearGateway } from "../src/gateway/gateway.ts";
import { crearEmbebedorLocal } from "../src/agent/clean-response.ts";
import type { Envio } from "../src/core/schemas.ts";

const arg = (k: string, def = "") => {
  const i = Deno.args.indexOf(k);
  return i >= 0 ? Deno.args[i + 1] ?? def : def;
};
const slug = arg("--app", "demo");   // EJEMPLO por defecto: la app de calibración (el guion manda sobre esto)
const guion = JSON.parse(await Deno.readTextFile(arg("--guion", "runbooks/ensayos/guion.json"))) as { nombre: string; telefono: string; mensajes: string[] }[];

const tmp = await Deno.makeTempDir({ prefix: "ensayo-wa-" });
const sec = cargarSecretos();
const base = cargarConfig(sec);
// Los almacenes locales, en temporales: el ensayo no toca los datos del bot de verdad.
const cfg = {
  ...base,
  archivoErrores: join(tmp, "errores.json"), archivoOtp: join(tmp, "otp.json"), archivoPendientes: join(tmp, "pendientes.json"),
  archivoClientes: join(tmp, "clientes.json"), archivoIntentos: join(tmp, "intentos.json"), archivoRiesgo: join(tmp, "riesgo.json"),
  archivoSeguimiento: join(tmp, "seguimiento.json"), archivoTema: join(tmp, "tema.json"), seguimientoMs: 0,
};
const IPHONE = "999000000000001";
const apps = cargarApps(cfg.appsDir).map((a) => (a.slug === slug ? { ...a, telefonos: [IPHONE] } : { ...a, telefonos: [] }));
const registro = cargarRegistro(cfg.ramas);
await Deno.mkdir(dirname(join(tmp, "x")), { recursive: true });
const db = sqliteDatabase(join(tmp, "wa.sqlite"));
const plugin = cfgDePlugin(apps, { ...sec, numeros: [] }, cfg.appGenerica);
const wa = crearWhatsapp({ db, cfg: plugin });
await wa.seed();

// EL META FALSO: anota lo que saldría y responde «enviado».
const salidas: { para: string; texto: string }[] = [];
const ok = (): Envio => ({ ok: true, wamid: `wamid.ensayo.${salidas.length}`, error: null, codigo: null, intentos: 1, reintentable: false });
const enviar = (_iphone: string, cuerpo: Record<string, unknown>) => {
  const t = (cuerpo["text"] as { body?: string } | undefined)?.body ?? `[${String(cuerpo["type"])}]`;
  salidas.push({ para: String(cuerpo["to"] ?? ""), texto: t });
  return Promise.resolve(ok());
};

const crm = crearClienteCrm(cfg);
const clasificador = registro.clasificacion.localActivo ? crearClasificadorLocal({ url: registro.clasificacion.localUrl, timeoutMs: registro.clasificacion.localTimeoutMs }) : null;
const embebedor = registro.clasificacion.localActivo ? crearEmbebedorLocal(registro.clasificacion.localUrl) : null;
const lanzador = crearLanzador(cfg);
const tema = registro.tema.activa
  ? crearFiltroTema({
    ajustes: registro.tema,
    almacen: crearAlmacenTema(cfg.archivoTema),
    embebedor,
    decidir: crearDecidirTema(lanzador, { modelo: registro.clasificacion.pila || registro.clasificacion.modelo, perfil: registro.clasificacion.perfil, timeoutMs: registro.tema.timeoutMs }),
  })
  : null;
const enrutador = crearEnrutador({
  cfg, registro, lanzador, clasificador: clasificador ?? undefined, crm,
  errores: crearColaErrores(cfg.archivoErrores), otp: crearAlmacenOtp(cfg.archivoOtp), pendientes: crearPendientes(cfg.archivoPendientes),
  clientes: crearAlmacenClientes(cfg.archivoClientes), roles: crearResolvedorRoles(cfg.roots, crm), intentos: crearRegistroIntentos(cfg.archivoIntentos),
  riesgo: crearRegistroRiesgo(cfg.archivoRiesgo), seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
  acortador: await crearAcortador({ db, basePublica: "https://ensayo.invalid" }), tema,
  acceso: crearClienteAcceso(crm), identidad: crearClienteIdentidad(crm),
});
const cola = crearCola(1);
const gw = crearGateway({
  cfg, wa, apps, enviar, cortesia: () => Promise.resolve(ok()), bot: crearBotDsh(cfg, registro.charla.modelo), cola, enrutador,
  otp: crearAlmacenOtp(cfg.archivoOtp), errores: crearColaErrores(cfg.archivoErrores), registro, intentos: crearRegistroIntentos(cfg.archivoIntentos),
  identidad: crearClienteIdentidad(crm), perfil: crearClientePerfil(crm), riesgo: crearRegistroRiesgo(cfg.archivoRiesgo),
  embebedor,
  // EL DETECTOR DEL IDIOMA (lo dice el modelo): la respuesta sale en el idioma del cliente.
  idioma: crearDetectorIdioma(lanzador, {
    modelo: registro.clasificacion.pila || registro.clasificacion.modelo,
    perfil: registro.clasificacion.perfil,
    timeoutMs: Math.min(registro.clasificacion.timeoutMs, 30_000),
  }),
});

/** Firma como Meta (con el App Secret del entorno). */
async function firmar(cuerpo: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(cfg.appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const f = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(cuerpo)));
  return "sha256=" + [...f].map((b) => b.toString(16).padStart(2, "0")).join("");
}

let n = 0;
for (const c of guion) {
  console.log(`\n══════ ${c.nombre} (${c.telefono})`);
  for (const m of c.mensajes) {
    const antes = salidas.length;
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
    await gw.fetch(new Request("http://ensayo/webhook", { method: "POST", body: crudo, headers: { "x-hub-signature-256": await firmar(crudo) } }));
    await cola.drenar(240_000);
    const r = salidas.slice(antes).map((s) => s.texto).join("\n   ") || "(el bot no contestó)";
    console.log(`👤 ${m}\n🤖 ${r}`);
  }
}
await db.destroy?.();
console.log(`\n(temporales en ${tmp})`);
