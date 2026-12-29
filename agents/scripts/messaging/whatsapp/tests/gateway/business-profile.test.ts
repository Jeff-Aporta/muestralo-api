/**
 * EL PERFIL DEL NEGOCIO del bot (`GET`/`POST /perfil-negocio`), que es lo que pide el CRM.
 *
 * El QUÉ que se comprueba (con un doble local de la Graph API de Meta, sin tocar Meta de verdad):
 *   - leer el perfil del número y los datos del número;
 *   - cambiar el perfil (los campos y la foto) y devolver cómo quedó;
 *   - sin el token de administración no se entra (401);
 *   - un número que no es de este servicio es 400 (y no se llama a Meta);
 *   - un campo que no vale es 400 (y no se llama a Meta);
 *   - si Meta falla es 502, con el motivo y SIN el token.
 */
import { assert, assertEquals } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { createWhatsapp } from "../../plugin/whatsapp/server.ts";
import { createAssignment } from "../../src/gateway/assignment.ts";
import { createQueue } from "../../src/core/queue.ts";
import { createGateway } from "../../src/gateway/gateway.ts";
import { createBusinessProfileService } from "../../src/gateway/business-profile.ts";
import { extrasGateway } from "./_helpers.ts";
import type { Dispatch } from "../../src/core/schemas.ts";

const PHONE = "1522115044307992";
const OTRO = "9999999999999999";
const TOKEN_META = "token-de-meta-que-no-se-muestra";

const PROFILE_META = {
  about: "Atendemos de lunes a sabado",
  address: "Calle 1 #2-3",
  description: "Servicios contables",
  email: "hola@acme.test",
  profile_picture_url: "https://cdn.meta/foto-acme.jpg",
  websites: ["https://acme.test"],
  vertical: "PROF_SERVICES",
};
const NUMBER_META = { display_phone_number: "+57 300 000 1002", verified_name: "Acme Servicios SAS", quality_rating: "GREEN" };

/** EL DOBLE DE LA GRAPH API: sirve el perfil y el número, y anota lo que le escriben. */
async function dobleGraph() {
  const peticiones: { metodo: string; ruta: string; cuerpo: string; token: string }[] = [];
  let caida = false;
  const servidor = Deno.serve(
    { port: 0, hostname: "127.0.0.1", onListen: () => {} },
    async (req) => {
      const url = new URL(req.url);
      const cuerpo = await req.text();
      peticiones.push({ metodo: req.method, ruta: url.pathname, cuerpo, token: req.headers.get("authorization") ?? "" });
      if (caida) return new Response(JSON.stringify({ error: { message: "servicio no disponible" } }), { status: 503 });
      if (url.pathname.endsWith("/app")) return Response.json({ id: "777000111" });
      if (url.pathname.endsWith("/777000111/uploads")) return Response.json({ id: "upload:abc123" });
      if (url.pathname.endsWith("/upload:abc123")) return Response.json({ h: "4::identificador" });
      const partes = url.pathname.split("/").filter(Boolean);
      const phoneId = partes[1] ?? "";
      const recurso = partes.slice(2).join("/");
      if (recurso.startsWith("whatsapp_business_profile")) {
        if (req.method === "GET") return Response.json({ data: [PROFILE_META] });
        return Response.json({ success: true });
      }
      if (phoneId === PHONE) return Response.json(NUMBER_META);
      return new Response(JSON.stringify({ error: { message: "número desconocido" } }), { status: 404 });
    },
  );
  const port = (servidor.addr as Deno.NetAddr).port;
  return {
    url: `http://127.0.0.1:${port}`,
    peticiones,
    caer: () => {
      caida = true;
    },
    apagar: async () => {
      await servidor.shutdown();
    },
  };
}

/** El gateway con el doble de la Graph API detrás (nada sale a internet). */
async function montar(graph: Awaited<ReturnType<typeof dobleGraph>>) {
  const extras = await extrasGateway({ db: ":memory:" });
  const db = sqliteDatabase();
  const wa = createWhatsapp({
    db,
    cfg: {
      apps: [{ slug: "chat-assistant", nombre: "Chat", perfil: "dsh-chat-assistant", contrato: "# Contrato: Chat" }],
      numeros: [{ iphone: PHONE, app: "chat-assistant" }],
    },
  });
  await wa.seed();
  const asignacion = createAssignment({ wa, apps: [], appGenerica: "chat-assistant" });
  const queue = createQueue(2);
  const gw = createGateway({
    ...extras,
    cfg: extras.cfg,
    wa,
    apps: [],
    cola: queue,
    asignacion,
    enviar: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false } as Dispatch),
    cortesia: () => Promise.resolve({ ok: true, wamid: null, error: null, codigo: null, intentos: 1, reintentable: false } as Dispatch),
    bot: () => Promise.resolve("Hola, soy el bot."),
    businessProfile: createBusinessProfileService({
      version: extras.cfg.version,
      tokenFor: (iphone) => (iphone === PHONE ? TOKEN_META : ""),
      numeros: [PHONE],
      baseUrl: graph.url,
    }),
  });
  return { gw, db };
}

/** La llamada del CRM (con su `x-admin-token`). */
function pedir(gw: { fetch: (r: Request) => Promise<Response> }, metodo: "GET" | "POST", ruta: string, cuerpo?: unknown, token = "adm") {
  return gw.fetch(
    new Request(`http://t${ruta}`, {
      method: metodo,
      headers: {
        accept: "application/json",
        ...(token === null ? {} : { "x-admin-token": token }),
        ...(cuerpo === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(cuerpo === undefined ? {} : { body: JSON.stringify(cuerpo) }),
    }),
  );
}

Deno.test("perfil del negocio: leer el perfil del número y los datos del número", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "GET", `/perfil-negocio?phoneId=${PHONE}`);
    assertEquals(res.status, 200);
    const cuerpo = await res.json();
    assertEquals(cuerpo.ok, true);
    assertEquals(cuerpo.phoneId, PHONE);
    assertEquals(cuerpo.perfil.about, "Atendemos de lunes a sabado");
    assertEquals(cuerpo.perfil.websites, ["https://acme.test"]);
    assertEquals(cuerpo.numero.verified_name, "Acme Servicios SAS");
    assertEquals(cuerpo.numero.quality_rating, "GREEN");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: sin el token de administración no se lee (401)", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "GET", `/perfil-negocio?phoneId=${PHONE}`, undefined, "");
    assertEquals(res.status, 401);
    assertEquals(graph.peticiones.length, 0, "no se llama a Meta sin el token");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: un número que no es de este servicio es 400 y no se llama a Meta", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "GET", `/perfil-negocio?phoneId=${OTRO}`);
    assertEquals(res.status, 400);
    assertEquals(graph.peticiones.length, 0, "no se llama a Meta con un número desconocido");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: cambiar el perfil manda los campos a Meta y devuelve cómo quedó", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "POST", "/perfil-negocio", {
      phoneId: PHONE,
      perfil: { about: "Nuevo texto", websites: ["https://acme.test"], vertical: "RETAIL" },
    });
    assertEquals(res.status, 200);
    const cuerpo = await res.json();
    assertEquals(cuerpo.perfil.about, "Atendemos de lunes a sabado", "devuelve el perfil real de Meta, no el inventado");
    const enviado = graph.peticiones.find((p) => p.metodo === "POST" && p.ruta.endsWith("whatsapp_business_profile"));
    assert(enviado, "se escribió el perfil en Meta");
    assertEquals(enviado.token, `Bearer ${TOKEN_META}`, "usa el token de Meta del número");
    const cuerpoEnviado = JSON.parse(enviado.cuerpo) as Record<string, unknown>;
    assertEquals(cuerpoEnviado["messaging_product"], "whatsapp");
    assertEquals(cuerpoEnviado["about"], "Nuevo texto");
    assertEquals(cuerpoEnviado["vertical"], "RETAIL");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: la foto se sube a la app y su identificador va en el perfil", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "POST", "/perfil-negocio", { phoneId: PHONE, perfil: { foto: { datos: btoa("bytes-de-la-foto"), mime: "image/jpeg", nombre: "logo" } } });
    assertEquals(res.status, 200);
    await res.body?.cancel();
    const posts = graph.peticiones.filter((p) => p.metodo === "POST");
    assertEquals(posts.map((p) => p.ruta.split("/").slice(2).join("/")), ["777000111/uploads", "upload:abc123", `${PHONE}/whatsapp_business_profile`]);
    assertEquals([posts[1]?.cuerpo, posts[1]?.token], ["bytes-de-la-foto", `OAuth ${TOKEN_META}`]);
    assertEquals(JSON.parse(posts[2]!.cuerpo), { messaging_product: "whatsapp", profile_picture_handle: "4::identificador" });
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: un campo que no vale es 400 y no se llama a Meta", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  try {
    const res = await pedir(gw, "POST", "/perfil-negocio", { phoneId: PHONE, perfil: { about: "x".repeat(140) } });
    assertEquals(res.status, 400);
    assertEquals(graph.peticiones.length, 0, "no se llama a Meta con un perfil inválido");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});

Deno.test("perfil del negocio: si Meta falla es 502 con el motivo y sin el token", async () => {
  const graph = await dobleGraph();
  const { gw, db } = await montar(graph);
  graph.caer();
  try {
    const res = await pedir(gw, "GET", `/perfil-negocio?phoneId=${PHONE}`);
    assertEquals(res.status, 502);
    const body = await res.text();
    assert(body.includes("servicio no disponible"), `el motivo viaja al CRM: ${body}`);
    assert(!body.includes(TOKEN_META), "el token de Meta no viaja en el error");
  } finally {
    await db.destroy();
    await graph.apagar();
  }
});
