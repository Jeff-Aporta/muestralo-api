/**
 * admin-view.test.ts — LA VISTA PROTEGIDA DEL AGENTE ADMINISTRADOR en el API real (un solo API por archivo: el
 * registro de seguridad de DER es global por proceso).
 *
 * - `GET /views/admin-agentes?app=` y `GET /api/admin.json?app=`: sin sesión 401, usuario sin rol 403, root 200,
 *   `admn_main` de la app 200 y de otra app 403.
 * - El root inicial sale del entorno (`ROOT_INICIAL` + `ROOT_PASSWORD`): se crea y recibe el rol global `root`.
 * - El token dura 48 h (la cookie HttpOnly lleva Max-Age de 48 h y `expira` está a 48 h).
 * - La vista se renderiza con la plantilla REAL de iswc-views (fijada por SHA) y sus cuatro variables.
 * - El EP lee la fuente (un monitor falso por HTTP) y nunca devuelve la lista de los demás administradores.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { buildApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
import { validateAppFile } from "../src/config.ts";

const KEY = "clave-de-prueba-123";
const ROOT = "root-de-prueba";

/** El monitor falso (la fuente): responde el contrato admin.json con la lista de TODOS los admins. */
const monitor = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (req: Request): Response => {
  const app = new URL(req.url).searchParams.get("app") ?? "api";
  const vigilante = {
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
  };
  return Response.json({
    app,
    etiqueta: `Admin ${app}`,
    nodo: "pc",
    encargo: `admin-${app}`,
    activo: true,
    existe: true,
    aviso: null,
    items: [{ t: 1, k: "dice", x: "hola", app }],
    vigilante,
    admin: { ultimo: 0, enReposo: true, minutos: null },
    errores: [],
    nota: null,
    apps: [{ app: "api" }, { app: "crm" }],
  });
});

const base = await Deno.makeTempDir({ prefix: "muestralo-api-vista-" });
const api: Api = await buildApi({
  config: validateAppFile({
    nombre: "App de prueba",
    prefijo: "prueba",
    root: "./root",
    appsAdmin: { crm: "El CRM" },
  }),
  base,
  db: sqliteDatabase(":memory:"),
  env: {
    JWT_SECRET: "secreto-de-prueba-que-no-sirve-para-nada-1234567890",
    ROOT_INICIAL: ROOT,
    ROOT_PASSWORD: KEY,
    ADMIN_AGENTES_FUENTE: `http://127.0.0.1:${monitor.addr.port}`,
  },
});
await api.seed();
const users = api.plugins.auth.controllers["usuarios"];
assert(users, "identidad trae usuarios");
for (const u of ["ana", "beto", "nadie"]) await users.post({ iusuario: u, nombre: u, password: KEY });
await api.plugins.roles["asignarEnApp"]("ana", "crm", "admn_main");
await api.plugins.roles["asignarEnApp"]("beto", "otra", "admn_main");

/** Pide una ruta al API. */
function pedir(route: string, headers: Record<string, string> = {}): Promise<Response> {
  return api.router.fetch(new Request(`http://localhost${route}`, { headers }));
}

/** Login: token, cookie y expiración. */
async function login(user: string): Promise<{ token: string; cookie: string; expira: string }> {
  const r = await api.router.fetch(
    new Request("http://localhost/api/usuarios/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ usuario: user, password: KEY }),
    }),
  );
  assertEquals(r.status, 200, `login ${user}`);
  const d: unknown = await r.json();
  const field = (k: string): string => typeof d === "object" && d !== null && k in d ? String(Reflect.get(d, k)) : "";
  return { token: field("token"), cookie: r.headers.get("set-cookie") ?? "", expira: field("expira") };
}

Deno.test("vista admin-agentes: sin sesión 401 (vista con login y EP)", async () => {
  const v = await pedir("/views/admin-agentes?app=crm");
  assertEquals(v.status, 401);
  assertStringIncludes(await v.text(), "/api/usuarios/login");
  const e = await pedir("/api/admin.json?app=crm");
  assertEquals(e.status, 401);
  await e.body?.cancel();
});

Deno.test("vista admin-agentes: root 200, admn_main de la app 200, de otra app 403, sin rol 403", async () => {
  const casos: Array<[string, number]> = [[ROOT, 200], ["ana", 200], ["beto", 403], ["nadie", 403]];
  for (const [user, esperado] of casos) {
    const { token } = await login(user);
    const auth = { authorization: `Bearer ${token}` };
    const v = await pedir("/views/admin-agentes?app=crm", auth);
    assertEquals(v.status, esperado, `vista ${user}`);
    await v.body?.cancel();
    const e = await pedir("/api/admin.json?app=crm", auth);
    assertEquals(e.status, esperado, `EP ${user}`);
    if (esperado === 200) {
      const d: unknown = await e.json();
      assert(typeof d === "object" && d !== null && !("apps" in d), "nunca la lista de los demás admins");
      assertEquals(typeof d === "object" && d !== null ? Reflect.get(d, "app") : null, "crm");
    } else {
      await e.body?.cancel();
    }
  }
});

Deno.test("vista admin-agentes: token y cookie HttpOnly de 48 h; la cookie sirve sin Authorization", async () => {
  const { cookie, expira } = await login("ana");
  assertStringIncludes(cookie, "der_sesion=");
  assertStringIncludes(cookie, "HttpOnly");
  assertStringIncludes(cookie, "Max-Age=172800");
  const horas = (Date.parse(expira) - Date.now()) / 3_600_000;
  assert(horas > 47.9 && horas <= 48, `expira en 48 h (${horas.toFixed(2)})`);
  const v = await pedir("/views/admin-agentes?app=crm", { cookie: cookie.split(";")[0] ?? "" });
  assertEquals(v.status, 200);
  await v.body?.cancel();
});

Deno.test("vista admin-agentes: render de la plantilla real con las variables de la app", async () => {
  const { token } = await login(ROOT);
  const v = await pedir("/views/admin-agentes?app=crm", { authorization: `Bearer ${token}` });
  assertEquals(v.status, 200);
  const html = await v.text();
  assert(!/\{\{\s*[a-z_]+\s*\}\}/.test(html), "no queda ninguna {{variable}} sin sustituir");
  assertStringIncludes(html, "Administrador de El CRM");
  assertStringIncludes(html, "/api");
  assertStringIncludes(html, "crm");
});

Deno.test("vista admin-agentes: apagar el monitor falso", async () => {
  await monitor.shutdown();
});
