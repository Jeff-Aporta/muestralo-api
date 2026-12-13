/**
 * vista-admin-agentes.test.ts — el componente de la vista protegida del agente administrador.
 *
 * - Vista y EP: sin sesión 401, sin rol 403, root 200, admn_main de la app 200 y de OTRA app 403.
 * - El EP descarta la lista de los demás administradores y rechaza los datos de otra app (502).
 * - La vista se renderiza con las cuatro variables de la plantilla.
 * - El token dura 48 h (cookie HttpOnly con Max-Age de 48 h).
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { registry } from "@Jeff-Aporta/DER/src/01-objects/registry.ts";
import { createRouter, createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/index.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { identityServer } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-identity/server.ts";
import { rolesServer } from "@Jeff-Aporta/DER/src/03-plugins/02-identidad/id-roles/server.ts";
import type { SessionInfo } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { ACCION_ADMIN_AGENTES, contextoAdminAgentes, leerAdmin, montarAdminAgentes, PLANTILLA_ADMIN_AGENTES, politicasAdminAgentes, rutaAdminJson } from "../plugins/vista-admin-agentes/server.ts";
import type { AdminJsonFuente, EnriquecerSesionAdmin } from "../plugins/vista-admin-agentes/schemas.ts";

const PLANTILLA =
  `<!DOCTYPE html><title>{{titulo}}</title><main data-app="{{app_id}}" data-api="{{api_base}}">{{app_nombre}}</main>`;

/** El JSON que daría el monitor para una app (con la lista de TODOS los admins, que se debe descartar). */
function datosDe(app: string): AdminJsonFuente {
  return {
    app,
    etiqueta: `Admin ${app}`,
    nodo: "pc",
    encargo: `admin-${app}`,
    activo: true,
    existe: true,
    aviso: null,
    items: [{ t: 1, k: "dice", x: "hola", app }, { t: 2, k: "dice", x: "ajeno", app: "otra" }],
    vigilante: {
      app,
      ultimo: 0,
      ventanaMs: 0,
      ventanaMin: 0,
      hallazgos: 0,
      escalon: 0,
      proxima: 0,
      retrasada: false,
      faltanMs: 0,
      faltanMin: null,
      progreso: 0,
      ventanaProximaMs: 0,
      ventanaProximaMin: 0,
      ventanaSube: false,
      pendiente: false,
      lineas: [],
      origen: "ninguno",
      despertares: 0,
      aviso: null,
    },
    admin: { ultimo: 0, enReposo: true, minutos: null },
    errores: [],
    nota: null,
    apps: [{ app: "api" }, { app: "crm" }],
  };
}

const SECRETO = "s".repeat(48);
const CLAVE = "clave-segura-123";

/** Monta identidad (cookie, 48 h), roles (root global + admn_main por app, con la política declarativa) y el componente. */
async function montar(o: { conPolitica?: boolean; conContexto?: boolean } = {}) {
  registry.secure(null);
  const db = sqliteDatabase();
  const auth = createServer(identityServer, {
    db,
    cfg: { secret: SECRETO, cookie: "der_sesion", admin: { usuario: "root-prueba", password: CLAVE } },
  });
  const roles = createServer(rolesServer, {
    db,
    cfg: {
      catalogo: { globales: ["root"], app: ["admn_main", "usr_cli"] },
      semilla: { globales: [{ iusuario: "root-prueba", rol: "root" }] },
      ...(o.conPolitica === false ? {} : { politicas: politicasAdminAgentes() }),
    },
  });
  // Los verbos de los plugins de DER llegan como `any` (`Record<string, any>`): aquí se les pone su firma.
  const conRoles: EnriquecerSesionAdmin = (s: SessionInfo) => roles["conRoles"](s);
  const asignarEnApp: (iusuario: string, iapp: string, rol: string) => Promise<unknown> = roles["asignarEnApp"];
  const admin = montarAdminAgentes({
    db,
    enriquecer: conRoles,
    fuente: (app: string) => Promise.resolve(app === "rara" ? datosDe("otra") : datosDe(app)),
    nombreDeApp: (app: string) => `App ${app}`,
    fetchTemplate: () => Promise.resolve(new Response(PLANTILLA)),
  });
  const router = createRouter([], {
    basePath: "/api",
    plugins: [auth, roles, admin.vistas],
    routes: [admin.ruta],
    ...(o.conContexto === false ? {} : { capacidades: { contexto: admin.contexto } }),
  });
  await router.seed();
  const usuarios = auth.controllers["usuarios"];
  assert(usuarios, "identidad trae la tabla de usuarios");
  for (const u of ["ana", "beto", "nadie"]) await usuarios.post({ iusuario: u, nombre: u, password: CLAVE });
  await asignarEnApp("ana", "crm", "admn_main");
  await asignarEnApp("beto", "otra", "admn_main");
  const pedir = (ruta: string, init: RequestInit = {}): Promise<Response> =>
    router.fetch(new Request(`http://x${ruta}`, init));
  const login = async (usuario: string): Promise<{ token: string; cookie: string }> => {
    const r = await pedir("/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario, password: CLAVE }),
    });
    assertEquals(r.status, 200);
    const cuerpo: unknown = await r.json();
    const token = typeof cuerpo === "object" && cuerpo !== null && "token" in cuerpo && typeof cuerpo.token === "string"
      ? cuerpo.token
      : "";
    return { token, cookie: r.headers.get("set-cookie") ?? "" };
  };
  const cerrar = async (): Promise<void> => {
    registry.secure(null);
    await db.destroy();
  };
  return { pedir, login, cerrar };
}

Deno.test("vista admin-agentes: 401 / 403 / 200 según rol global o rol en la app", async () => {
  const { pedir, login, cerrar } = await montar();
  try {
    const sin = await pedir("/views/admin-agentes?app=crm");
    assertEquals(sin.status, 401);
    assertStringIncludes(await sin.text(), "/api/usuarios/login");
    const sinEp = await pedir("/api/admin.json?app=crm");
    assertEquals(sinEp.status, 401);
    await sinEp.body?.cancel();

    const casos = [["root-prueba", 200], ["ana", 200], ["beto", 403], ["nadie", 403]] as const;
    for (const [usuario, esperado] of casos) {
      const { token } = await login(usuario);
      const auth = { authorization: `Bearer ${token}` };
      const v = await pedir("/views/admin-agentes?app=crm", { headers: auth });
      assertEquals(v.status, esperado, `vista ${usuario}`);
      const e = await pedir("/api/admin.json?app=crm", { headers: auth });
      assertEquals(e.status, esperado, `ep ${usuario}`);
      if (esperado === 200) {
        const html = await v.text();
        assertStringIncludes(html, "<title>Administrador de App crm</title>");
        assertStringIncludes(html, `data-app="crm" data-api="/api"`);
        const d: unknown = await e.json();
        assert(typeof d === "object" && d !== null && !("apps" in d), "nunca la lista de los demás admins");
        assert(
          typeof d === "object" && d !== null && "items" in d && Array.isArray(d.items) && d.items.length === 1,
          "solo los items de la app",
        );
      } else {
        await v.body?.cancel();
        await e.body?.cancel();
      }
    }
  } finally {
    await cerrar();
  }
});

Deno.test("vista admin-agentes: la cookie HttpOnly de 48 h sirve sin Authorization", async () => {
  const { pedir, login, cerrar } = await montar();
  try {
    const { cookie } = await login("ana");
    assertStringIncludes(cookie, "HttpOnly");
    assertStringIncludes(cookie, "Max-Age=172800");
    const par = cookie.split(";")[0] ?? "";
    const v = await pedir("/views/admin-agentes?app=crm", { headers: { cookie: par } });
    assertEquals(v.status, 200);
    await v.body?.cancel();
    const otra = await pedir("/api/admin.json?app=api", { headers: { cookie: par } });
    assertEquals(otra.status, 403, "admn_main de crm no entra a api");
    await otra.body?.cancel();
  } finally {
    await cerrar();
  }
});

Deno.test("leerAdmin: sin fuente 503, fuente caída 502, otra app 502, forma rota 502", async () => {
  assertEquals((await leerAdmin(null, "crm")).ok, false);
  const caida = await leerAdmin(() => Promise.reject(new Error("ECONNREFUSED")), "crm");
  assert(!caida.ok && caida.status === 502);
  const otra = await leerAdmin(() => Promise.resolve(datosDe("api")), "crm");
  assert(!otra.ok && otra.error.includes("otra app"));
  const rota = await leerAdmin(() => Promise.resolve({ app: "crm" }), "crm");
  assert(!rota.ok && rota.status === 502);
  const sinFuente = await leerAdmin(null, "crm");
  assert(!sinFuente.ok && sinFuente.status === 503);
});

Deno.test("la plantilla está fijada por SHA de 40 hex", () => {
  assert(/^[0-9a-f]{40}$/.test(PLANTILLA_ADMIN_AGENTES.sha ?? ""));
  assertStringIncludes(PLANTILLA_ADMIN_AGENTES.url, PLANTILLA_ADMIN_AGENTES.sha ?? "-");
});

Deno.test("sin fuente configurada: el EP responde 503 (con rol) y no inventa datos", async () => {
  registry.secure(null);
  const db = sqliteDatabase();
  const auth = createServer(identityServer, {
    db,
    cfg: { secret: SECRETO, admin: { usuario: "root-prueba", password: CLAVE } },
  });
  const roles = createServer(rolesServer, {
    db,
    cfg: { semilla: { globales: [{ iusuario: "root-prueba", rol: "root" }] }, politicas: politicasAdminAgentes() },
  });
  const admin = montarAdminAgentes({
    db,
    enriquecer: (s: SessionInfo): SessionInfo | Promise<SessionInfo> => roles["conRoles"](s),
    fuente: null,
  });
  const router = createRouter([], {
    basePath: "/api",
    plugins: [auth, roles, admin.vistas],
    routes: [admin.ruta],
    capacidades: { contexto: contextoAdminAgentes() },
  });
  try {
    await router.seed();
    const l = await router.fetch(
      new Request("http://x/api/usuarios/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ usuario: "root-prueba", password: CLAVE }),
      }),
    );
    const cuerpo: unknown = await l.json();
    const token = typeof cuerpo === "object" && cuerpo !== null && "token" in cuerpo && typeof cuerpo.token === "string"
      ? cuerpo.token
      : "";
    const r = await router.fetch(
      new Request("http://x/api/admin.json?app=crm", { headers: { authorization: `Bearer ${token}` } }),
    );
    assertEquals(r.status, 503);
    await r.body?.cancel();
  } finally {
    registry.secure(null);
    await db.destroy();
  }
});

Deno.test("admin.json: seguridad DECLARATIVA (security { action }) decidida por id-roles con el ámbito de ?app=", async () => {
  const ruta = rutaAdminJson({ enriquecer: (s: SessionInfo) => Promise.resolve(s), fuente: null });
  assertEquals(ruta.security, { action: ACCION_ADMIN_AGENTES });
  assertEquals(politicasAdminAgentes(), { [ACCION_ADMIN_AGENTES]: { globales: ["root"], app: ["admn_main"] } });
  const { pedir, login, cerrar } = await montar();
  try {
    const { token } = await login("ana");
    const auth = { authorization: `Bearer ${token}` };
    const otra = await pedir("/api/admin.json?app=otra", { headers: auth });
    assertEquals(otra.status, 403, "admn_main de crm no entra en otra app");
    await otra.body?.cancel();
  } finally {
    await cerrar();
  }
});

Deno.test("admin.json: sin la política en id-roles responde 500 (cerrado por defecto, nunca abierto)", async () => {
  const { pedir, login, cerrar } = await montar({ conPolitica: false });
  try {
    const { token } = await login("nadie");
    const r = await pedir("/api/admin.json?app=crm", { headers: { authorization: `Bearer ${token}` } });
    assertEquals(r.status, 500);
    assertStringIncludes(await r.text(), ACCION_ADMIN_AGENTES);
  } finally {
    await cerrar();
  }
});

Deno.test("admin.json: sin la capacidad contexto no hay app de ámbito: sólo root entra", async () => {
  const { pedir, login, cerrar } = await montar({ conContexto: false });
  try {
    const ana = await login("ana");
    const r1 = await pedir("/api/admin.json?app=crm", { headers: { authorization: `Bearer ${ana.token}` } });
    assertEquals(r1.status, 403);
    await r1.body?.cancel();
    const root = await login("root-prueba");
    const r2 = await pedir("/api/admin.json?app=crm", { headers: { authorization: `Bearer ${root.token}` } });
    assertEquals(r2.status, 200);
    await r2.body?.cancel();
  } finally {
    await cerrar();
  }
});
