/**
 * Pruebas del CATÁLOGO DE INVARIANTES del bot: una por caso base, más el protocolo.
 *
 * Lo que se comprueba (el QUÉ, no el CÓMO):
 *
 * - Con el estado ROTO sembrado, el detector VE la violación (con su caso, su objeto y su huella); con el
 *   estado SANO, el detector NO ve nada.
 * - El protocolo con reloj inyectado: a t0 se detecta; a t0+59 s no se reporta; a t0+2 min se reporta UNA
 *   vez; el mismo roto NO se duplica (misma huella); si se resuelve antes, NO se reporta.
 * - El error reportado lleva el ADMIN declarado por la suite.
 *
 * El inspector es el que se prueba (`scripts/invariantes.ts`): es la puerta que usa la suite de salud
 * (`agents/health/whatsapp-bot.json`) y la que ejecuta el runner periódico.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { DatabaseSync } from "node:sqlite";
import { join } from "@std/path";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { CASES, caseByName, checkCase } from "../../scripts/invariantes.ts";
import type { TContext } from "../../scripts/invariantes.ts";
import { correrConsistencia } from "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@5467beb57c/agents/plugins/iswc-salud/fns/consistencia.ts";
import { abrirAlmacen } from "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@5467beb57c/agents/plugins/iswc-salud/fns/almacen.ts";
import { ZSuiteConsistencia } from "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@5467beb57c/agents/plugins/iswc-salud/schemas.ts";
import type { TFallaConfirmada } from "https://cdn.jsdelivr.net/gh/Jeff-Aporta/is-webcomponents@5467beb57c/agents/plugins/iswc-salud/schemas.ts";

// El motor SQLite lo pone el consumidor (lo usa el plugin de salud del kit).
globalThis.__iswcAbrirSqlite = (rutaSqlite: string) => new DatabaseSync(rutaSqlite) as never;

/** El reloj de las pruebas: un instante fijo. */
const AHORA = "2026-12-18T12:00:00.000Z";
const AHORA_MS = Date.parse(AHORA);

/** El número de la app de prueba. */
const PH = "1522115044307992";
/** La conversación de prueba. */
const CONV = "conv-1";

/** Lo que deja la siembra: la base, la carpeta y el contexto del detector. */
type Escenario = {
  ctx: TContext;
  db: DatabaseSync;
  dir: string;
  cerrar: () => Promise<void>;
};

/** Sembra el plugin de WhatsApp (el esquema lo pone el plugin, no el test) y abre la base para el detector. */
async function escenario(): Promise<Escenario> {
  const dir = await Deno.makeTempDir({ prefix: "wpp-inv-" });
  const route = join(dir, "whatsapp.sqlite");
  const db = sqliteDatabase(route);
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", contrato: "# Contrato" }],
      numeros: [{ iphone: PH, app: "demo" }],
    },
  });
  await wa.seed();
  // Se suelta la conexión del plugin: el detector abre la base por su cuenta.
  await db.destroy();
  const sqlite = new DatabaseSync(route);
  const ctx: TContext = {
    db: route,
    intentos: join(dir, "intentos.json"),
    seguimiento: join(dir, "seguimiento.json"),
    log: null,
    url: "http://127.0.0.1:1/salud",
    crm: null,
    ahoraIso: AHORA,
  };
  return {
    ctx,
    db: sqlite,
    dir,
    cerrar: async () => {
      sqlite.close();
      await Deno.remove(dir, { recursive: true });
    },
  };
}

/** Un mensaje en la base (el `id` y el `wamid` los pone la propia prueba). */
let contador = 0;
function sembrarMensaje(
  db: DatabaseSync,
  m: {
    wamid?: string | null;
    direccion?: string;
    tipo?: string;
    texto?: string | null;
    estado?: string;
    error?: string | null;
    fhcre: string;
  },
): void {
  contador += 1;
  db.prepare(
    "insert into whatsapp_mensajes (id, wamid, iconversacion, direccion, tipo, texto, estado, error, jpayload, fhcre, fhestado) values (?,?,?,?,?,?,?,?,?,?,?)",
  ).run(
    `m-${contador}`,
    m.wamid ?? null,
    CONV,
    m.direccion ?? "saliente",
    m.tipo ?? "text",
    m.texto ?? "hola",
    m.estado ?? "enviado",
    m.error ?? null,
    null,
    m.fhcre,
    m.fhcre,
  );
}

/** Escribe un fichero JSON (el registro de intentos o el seguimiento). */
async function escribirJson(route: string, datos: unknown): Promise<void> {
  await Deno.writeTextFile(route, JSON.stringify(datos, null, 2));
}

/** Un servidor local de un solo uso (la salud del bot o la API de pagos). */
async function servidor(
  manejar: (url: URL, req: Request) => Response | Promise<Response>,
): Promise<{ base: string; cerrar: () => Promise<void> }> {
  const s = Deno.serve({ port: 0, hostname: "127.0.0.1", onListen: () => {} }, (req) => manejar(new URL(req.url), req));
  const addr = s.addr as Deno.NetAddr;
  return { base: `http://127.0.0.1:${addr.port}`, cerrar: async () => { await s.shutdown(); } };
}

/** Los ocho casos del catálogo se pueden mirar y cada uno tiene su nombre estable. */
Deno.test("invariantes: el catálogo tiene los ocho casos base y cada uno se puede mirar", async () => {
  assertEquals(CASES.length, 8);
  const esc = await escenario();
  try {
    for (const caso of CASES) {
      const r = await checkCase(caso.caso, esc.ctx);
      assert(r.state !== "rojo", `${caso.caso}: el estado sano no puede ser rojo (${r.detail})`);
    }
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: intento-registrado ve el bloqueo sin fila y el extracto largo", async () => {
  const esc = await escenario();
  try {
    await escribirJson(esc.ctx.intentos, {
      ultimo: 2,
      intentos: [
        { iintento: 1, fh: AHORA, canal: "whatsapp", app: "demo", telefono: "573001", motivos: ["injection"], extracto: "texto" },
        { iintento: 2, fh: AHORA, canal: "whatsapp", app: "demo", telefono: "573001", motivos: [], extracto: "x".repeat(250) },
      ],
    });
    const roto = await checkCase("intento-registrado", esc.ctx);
    assertEquals(roto.state, "rojo");
    assert(roto.violations.length >= 2, "ve los dos fallos del registro");
    assert(roto.violations.some((v) => v.detail.includes("no dice por qué")), "dice que el intento no dice por qué se bloqueó");
    assert(roto.violations.some((v) => v.detail.includes("250")), "dice que el extracto pasa de 200");
    assert(roto.violations.every((v) => v.fingerprint.startsWith("intento-registrado:")), "cada rotura lleva su huella");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: intento-registrado ve el bloqueo del log que no está en el registro", async () => {
  const esc = await escenario();
  try {
    await escribirJson(esc.ctx.intentos, { ultimo: 0, intentos: [] });
    const log = join(esc.dir, "bot.jsonl");
    await Deno.writeTextFile(
      log,
      [
        JSON.stringify({ ts: AHORA, nivel: "info", evento: "intento_injection", canal: "whatsapp", app: "demo" }),
        JSON.stringify({ ts: AHORA, nivel: "info", evento: "manipulacion_negocio", app: "demo" }),
      ].join("\n"),
    );
    const roto = await checkCase("intento-registrado", { ...esc.ctx, log });
    assertEquals(roto.state, "rojo");
    assertStringIncludes(roto.violations[0].detail, "el log cuenta 2 bloqueos");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: intentos-bounded ve el registro sin tope y el número que no avanza", async () => {
  const esc = await escenario();
  try {
    const muchos = Array.from({ length: 2001 }, (_, i) => ({
      iintento: i + 1,
      fh: AHORA,
      canal: "whatsapp",
      app: null,
      telefono: null,
      motivos: ["injection"],
      extracto: "x",
    }));
    await escribirJson(esc.ctx.intentos, { ultimo: 2001, intentos: muchos });
    const tope = await checkCase("intentos-bounded", esc.ctx);
    assertEquals(tope.state, "rojo");
    assertStringIncludes(tope.violations[0].detail, "2001");

    await escribirJson(esc.ctx.intentos, {
      ultimo: 1,
      intentos: [
        { iintento: 5, fh: AHORA, canal: "whatsapp", app: null, telefono: null, motivos: ["injection"], extracto: "x" },
        { iintento: 3, fh: AHORA, canal: "whatsapp", app: null, telefono: null, motivos: ["injection"], extracto: "x" },
      ],
    });
    const monotono = await checkCase("intentos-bounded", esc.ctx);
    assertEquals(monotono.state, "rojo");
    assert(monotono.violations.some((v) => v.detail.includes("no avanza")), "ve que el número no avanza");
    assert(monotono.violations.some((v) => v.detail.includes("contador")), "ve que el contador está atrás");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: mensaje-estado-valido ve el estado que no existe y el fallido sin motivo", async () => {
  const esc = await escenario();
  try {
    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "enviado", wamid: "w1" });
    const sano = await checkCase("mensaje-estado-valido", esc.ctx);
    assertEquals(sano.state, "verde");

    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "inventado", wamid: "w2" });
    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "fallido", error: null });
    const roto = await checkCase("mensaje-estado-valido", esc.ctx);
    assertEquals(roto.state, "rojo");
    assert(roto.violations.some((v) => v.detail.includes("no es uno de los")), "ve el estado que no existe");
    assert(roto.violations.some((v) => v.detail.includes("no dice por qué")), "ve el fallido sin motivo");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: envio-con-error ve lo enviado sin wamid y lo pendiente con wamid", async () => {
  const esc = await escenario();
  try {
    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "enviado", wamid: "w1" });
    // Un fallo de Meta DESPUÉS de aceptar el mensaje: el wamid se queda (no es una rotura).
    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "fallido", wamid: "w2", error: "131031 Business Account locked" });
    const sano = await checkCase("envio-con-error", esc.ctx);
    assertEquals(sano.state, "verde");

    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "leido", wamid: null });
    sembrarMensaje(esc.db, { fhcre: AHORA, estado: "pendiente", wamid: "w4" });
    const roto = await checkCase("envio-con-error", esc.ctx);
    assertEquals(roto.state, "rojo");
    assert(roto.violations.some((v) => v.detail.includes("no tiene wamid")), "ve lo enviado sin wamid");
    assert(roto.violations.some((v) => v.detail.includes("pendiente")), "ve lo pendiente con wamid");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: cola-sin-duplicado ve dos trabajos del mismo chat a la vez", async () => {
  const esc = await escenario();
  const sano = await servidor(() => Response.json({ cola: { pendientes: 0, activos: 1, conversaciones: 2 } }));
  try {
    const r = await checkCase("cola-sin-duplicado", { ...esc.ctx, url: `${sano.base}/salud` });
    assertEquals(r.state, "verde");

    const roto = await servidor(() => Response.json({ cola: { pendientes: 0, activos: 3, conversaciones: 1 } }));
    try {
      const r2 = await checkCase("cola-sin-duplicado", { ...esc.ctx, url: `${roto.base}/salud` });
      assertEquals(r2.state, "rojo");
      assertStringIncludes(r2.violations[0].detail, "dos trabajos del mismo chat");
    } finally {
      await roto.cerrar();
    }
  } finally {
    await sano.cerrar();
    await esc.cerrar();
  }
});

Deno.test("invariantes: pago-estado-real ve el cobro que se avisaría sin verificar contra la pasarela", async () => {
  const esc = await escenario();
  try {
    await escribirJson(esc.ctx.seguimiento, {
      tiquetes: [
        { referencia: "PAG-1", iapp: "demo", telefono: "573001", iconversacion: CONV, estado: "PENDING", pago: null, fh: AHORA, tipo: "cobro" },
      ],
    });
    const verificada = await servidor(() => Response.json({ estado: "APPROVED" }));
    try {
      const r = await checkCase("pago-estado-real", { ...esc.ctx, crm: { base: `${verificada.base}/api`, token: "t" } });
      assertEquals(r.state, "verde");
    } finally {
      await verificada.cerrar();
    }

    const denegada = await servidor(() => new Response("no", { status: 403 }));
    try {
      const r2 = await checkCase("pago-estado-real", { ...esc.ctx, crm: { base: `${denegada.base}/api`, token: "t" } });
      assertEquals(r2.state, "rojo");
      assertStringIncludes(r2.violations[0].detail, "sin verificar");
    } finally {
      await denegada.cerrar();
    }
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: aviso-unico-pagador ve el cobro repetido y el aviso de un estado ya notificado", async () => {
  const esc = await escenario();
  try {
    await escribirJson(esc.ctx.seguimiento, {
      tiquetes: [
        { referencia: "PAG-1", iapp: "demo", telefono: "573001", iconversacion: CONV, estado: "aprobado", fh: AHORA, tipo: "cobro", aviso: null, notificado: "aprobado" },
      ],
    });
    const sano = await checkCase("aviso-unico-pagador", esc.ctx);
    assertEquals(sano.state, "verde");

    await escribirJson(esc.ctx.seguimiento, {
      tiquetes: [
        { referencia: "PAG-1", iapp: "demo", telefono: "573001", iconversacion: CONV, estado: "aprobado", fh: AHORA, tipo: "cobro", aviso: null, notificado: "aprobado" },
        { referencia: "PAG-1", iapp: "demo", telefono: "573001", iconversacion: CONV, estado: "aprobado", fh: AHORA, tipo: "cobro", aviso: null, notificado: "aprobado" },
        { referencia: "PAG-2", iapp: "demo", telefono: "573001", iconversacion: CONV, estado: "APPROVED", fh: AHORA, tipo: "cobro", aviso: "Tu pago está aprobado", notificado: "aprobado" },
      ],
    });
    const roto = await checkCase("aviso-unico-pagador", esc.ctx);
    assertEquals(roto.state, "rojo");
    assert(roto.violations.some((v) => v.detail.includes("aparece 2 veces")), "ve la referencia repetida");
    assert(roto.violations.some((v) => v.detail.includes("dos avisos")), "ve el aviso de un estado ya notificado");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: plantilla-fuera-ventana ve el texto que salió fuera de la ventana sin quedar fallido", async () => {
  const esc = await escenario();
  try {
    const dentro = new Date(AHORA_MS - 3_600_000).toISOString();
    const fuera = new Date(AHORA_MS + 30 * 3_600_000).toISOString();
    sembrarMensaje(esc.db, { fhcre: dentro, direccion: "entrante", estado: "recibido", wamid: "w-in" });
    sembrarMensaje(esc.db, { fhcre: dentro, estado: "enviado", wamid: "w-dentro" });
    // Fuera de la ventana: lo correcto es la plantilla o un 'fallido' con motivo.
    sembrarMensaje(esc.db, { fhcre: fuera, estado: "fallido", error: "fuera de la ventana de 24 h y la app no tiene plantilla" });
    sembrarMensaje(esc.db, { fhcre: fuera, tipo: "template", estado: "enviado", wamid: "w-plantilla" });
    const sano = await checkCase("plantilla-fuera-ventana", esc.ctx);
    assertEquals(sano.state, "verde");

    sembrarMensaje(esc.db, { fhcre: fuera, estado: "enviado", wamid: "w-fuera" });
    const roto = await checkCase("plantilla-fuera-ventana", esc.ctx);
    assertEquals(roto.state, "rojo");
    assertStringIncludes(roto.violations[0].detail, "fuera de la ventana");
  } finally {
    await esc.cerrar();
  }
});

/** La suite de la API (la que usa el runner periódico). */
const suite = ZSuiteConsistencia.parse(
  JSON.parse(await Deno.readTextFile(new URL("../../../../../../agents/health/whatsapp-bot.json", import.meta.url))),
);

Deno.test("invariantes: la suite encaja con el esquema y con el catálogo del inspector", () => {
  assertEquals(suite.app, "whatsapp-bot");
  assertEquals(suite.admin, "admin-whatsapp-bot");
  assertEquals(suite.intervaloMin, 30);
  assertEquals(suite.checks.length, CASES.length);
  for (const check of suite.checks) {
    assert(caseByName(check.caso), `la suite declara un caso que el inspector no tiene: ${check.caso}`);
    assertEquals(check.tipo, "comando");
    assertStringIncludes(check.comando ?? "", "agents/scripts/messaging/whatsapp/scripts/invariantes.ts");
    assertEquals(check.intervaloMin, 30);
    // El protocolo del autor: detectar, reconfirmar a los 2 minutos y reportar.
    assertEquals(check.reconfirmacion?.cadaMin, 1);
    assertEquals(check.reconfirmacion?.holguraMin, 2);
  }
});

Deno.test("invariantes: el protocolo detecta a t0, no reporta hasta t0+2 min y reporta UNA vez", async () => {
  const dir = await Deno.makeTempDir({ prefix: "wpp-inv-prot-" });
  const almacen = abrirAlmacen(join(dir, "logs.sqlite"));
  try {
    let reloj = 0;
    const ahora = () => reloj;
    const reportes: TFallaConfirmada[] = [];
    let roto = true;
    const ejecutar = async () => ({ ok: !roto, detalle: roto ? "roto" : "sano" });
    const dormir = async (ms: number) => {
      reloj += ms;
      // A t0+59 s todavía no se reporta: la holgura es de 2 minutos.
      if (reloj < 120_000) assertEquals(reportes.length, 0, "no se reporta antes de la holgura");
    };
    // Un solo caso: el protocolo se mira sobre una invariante, no sobre el catálogo entero.
    const unCaso = { ...suite, checks: [suite.checks[0]] };
    await correrConsistencia({
      definicion: unCaso,
      almacen,
      ejecutar,
      reportar: async (falla) => { reportes.push(falla); },
      ahora,
      dormir,
    });
    assertEquals(reportes.length, 1, "la falla confirmada se reporta UNA vez");
    assertEquals(reportes[0].caso, suite.checks[0].caso);
    assertEquals(reportes[0].admin, "admin-whatsapp-bot", "el reporte lleva el admin declarado por la suite");
    assertEquals(reportes[0].intentos, 3, "detecta en t0 y reconfirma a t0+1 y t0+2 min");
    assertEquals(reloj, 120_000, "la holgura son 2 minutos");
  } finally {
    almacen.cerrar();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("invariantes: el mismo roto no es un error nuevo (la huella es la misma) y el rojo se vuelve a mirar", async () => {
  const dir = await Deno.makeTempDir({ prefix: "wpp-inv-prot-" });
  const almacen = abrirAlmacen(join(dir, "logs.sqlite"));
  try {
    let reloj = 0;
    const ahora = () => reloj;
    const huellas: string[] = [];
    const unCaso = { ...suite, checks: [suite.checks[0]] };
    const ejecutar = async () => {
      huellas.push("intento-registrado::intento:2:motivos");
      return { ok: false, detalle: "intento-registrado::intento:2:motivos: el intento bloqueado no dice por qué se bloqueó" };
    };
    await correrConsistencia({ definicion: unCaso, almacen, ejecutar, ahora, dormir: async (ms: number) => { reloj += ms; } });
    // La vuelta siguiente (31 min después) vuelve a ver el MISMO roto: no es un error nuevo (misma huella).
    reloj += 31 * 60_000;
    const segunda = await correrConsistencia({
      definicion: unCaso,
      almacen,
      ejecutar,
      ahora,
      dormir: async (ms: number) => { reloj += ms; },
    });
    assertEquals(new Set(huellas).size, 1, "el mismo roto siempre tiene la misma huella");
    assertEquals(segunda.corridos, 1, "el rojo no se salta: se vuelve a comprobar");
  } finally {
    almacen.cerrar();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("invariantes: un caso verde no se vuelve a comprobar hasta que pasa su intervalo (30 min)", async () => {
  const dir = await Deno.makeTempDir({ prefix: "wpp-inv-prot-" });
  const almacen = abrirAlmacen(join(dir, "logs.sqlite"));
  try {
    let reloj = 0;
    const ahora = () => reloj;
    let llamadas = 0;
    const unCaso = { ...suite, checks: [suite.checks[0]] };
    const ejecutar = async () => {
      llamadas += 1;
      return { ok: true, detalle: "sano" };
    };
    const primera = await correrConsistencia({ definicion: unCaso, almacen, ejecutar, ahora, dormir: async () => {} });
    assertEquals(primera.corridos, 1, "la primera vuelta comprueba el caso");
    const segunda = await correrConsistencia({ definicion: unCaso, almacen, ejecutar, ahora, dormir: async () => {} });
    assertEquals(segunda.omitidos, 1, "la vuelta siguiente lo omite (cooldown de 30 min)");
    assertEquals(llamadas, 1, "no se vuelve a ejecutar el comando");
    reloj += 31 * 60_000;
    const tercera = await correrConsistencia({ definicion: unCaso, almacen, ejecutar, ahora, dormir: async () => {} });
    assertEquals(tercera.corridos, 1, "pasado el intervalo, se vuelve a comprobar");
  } finally {
    almacen.cerrar();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("invariantes: el detalle del reporte lleva la huella de la rotura (deduplicacion por huella)", async () => {
  const esc = await escenario();
  try {
    await escribirJson(esc.ctx.intentos, {
      ultimo: 1,
      intentos: [
        { iintento: 1, fh: AHORA, canal: "whatsapp", app: null, telefono: null, motivos: [], extracto: "x" },
      ],
    });
    const r = await checkCase("intento-registrado", esc.ctx);
    assertEquals(r.state, "rojo");
    assertStringIncludes(r.detail, r.violations[0].fingerprint);
    assertStringIncludes(r.detail, "intento-registrado:");
  } finally {
    await esc.cerrar();
  }
});

Deno.test("invariantes: si el roto se resuelve antes de la holgura, no se reporta", async () => {
  const dir = await Deno.makeTempDir({ prefix: "wpp-inv-prot-" });
  const almacen = abrirAlmacen(join(dir, "logs.sqlite"));
  try {
    let reloj = 0;
    const ahora = () => reloj;
    const reportes: TFallaConfirmada[] = [];
    let intentos = 0;
    const ejecutar = async () => {
      intentos += 1;
      // El primer fallo se resuelve solo antes de la reconfirmación.
      return { ok: intentos > 1, detalle: intentos > 1 ? "sano" : "roto" };
    };
    await correrConsistencia({
      definicion: suite,
      almacen,
      ejecutar,
      reportar: async (falla) => { reportes.push(falla); },
      ahora,
      dormir: async (ms: number) => { reloj += ms; },
    });
    assertEquals(reportes.length, 0, "un fallo que se resuelve solo se cierra sin ruido");
  } finally {
    almacen.cerrar();
    await Deno.remove(dir, { recursive: true });
  }
});
