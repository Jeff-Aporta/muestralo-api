/**
 * EL ACCESO POR ENLACE: entrar (o registrarse) con un enlace de un solo uso que vive 15 minutos.
 *
 * QUÉ se verifica (el QUÉ está en `specs/prueba-app.md`):
 *   - el enlace lo MINA la API: el bot manda el que le dan, tal cual (con su fragmento `#u-login-…`);
 *   - el bot dice que es de UN SOLO USO y que dura 15 MINUTOS;
 *   - si la persona ya tenía cuenta, el bot no dice que se le va a crear una (y al revés);
 *   - si la API no da el enlace, el bot lo dice con honestidad: nunca manda un enlace inventado.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { fromFileUrl } from "@std/path";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { crearClienteAcceso } from "../../src/clients/access.ts";
import { clienteCrmFalso } from "../gateway/_helpers.ts";
import { configDePrueba } from "../gateway/_helpers.ts";
import { lanzadorFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

/** Un registro mínimo con la rama de acceso (la que mina el enlace). */
const REGISTRO_ACCESO = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: false",
  "ramas:",
  "  - id: acceso",
  "    titulo: Acceso a la cuenta",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: acceso_enlace",
  "    api: true",
  "    iapp: demo",
].join("\n");

/** Monta el enrutador con el acceso por enlace. */
async function montar(opciones: Parameters<typeof clienteCrmFalso>[0] = {}) {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const registro = leerRegistro(REGISTRO_ACCESO);
  const lanzador = lanzadorFalso();
  const crm = clienteCrmFalso(opciones);
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador,
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    acceso: crearClienteAcceso(crm),
  });
  const ctx = (texto: string): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  return { enrutador, lanzador, crm, ctx };
}

Deno.test("acceso: el registro real tiene la rama de acceso (la detecta el clasificador, sin patrones)", () => {
  const registro = cargarRegistro(fromFileUrl(new URL("../../config/ramas.yml", import.meta.url)));
  const rama = registro.ramas.find((r) => r.id === "acceso");
  assertEquals(rama?.accion, "acceso_enlace");
});

Deno.test("acceso: el bot manda el enlace que mina la API (con su fragmento #u-login-) y sus dos reglas", async () => {
  const { enrutador, lanzador, crm, ctx } = await montar();
  const r = await enrutador.enrutar(ctx("quiero entrar a mi cuenta"));
  assert(r.respuesta, "el bot responde con el enlace");
  assert(r.respuesta.includes("https://front.ejemplo/#u-login-000007"), "manda el enlace de la API, con su fragmento");
  assert(r.respuesta.includes("un solo uso"), "dice que es de un solo uso");
  assert(r.respuesta.includes("15 minutos"), "dice que dura 15 minutos");
  assert(crm.llamadas.some((c) => c.datos["ruta"] === "/acceso/enlace"), "el enlace lo mina la API");
  assertEquals(lanzador.lanzamientos.length, 0, "no hace falta ningún modelo");
  assertEquals(r.acciones[0]?.tipo, "acceso_enlace");
});

Deno.test("acceso: si la persona ya tenía cuenta, el bot no dice que se le va a crear una", async () => {
  const { enrutador, ctx } = await montar({ acceso: { usuario: { iusuario: "573100000000", existed: true } } });
  const r = await enrutador.enrutar(ctx("quiero entrar a mi cuenta"));
  assert(r.respuesta, "el bot responde con el enlace");
  assert(!r.respuesta.includes("creamos"), "no promete crear una cuenta que ya existe");
  assert(r.respuesta.includes("un solo uso"), "sigue diciendo las dos reglas");
});

Deno.test("acceso: si no tenía cuenta, el bot dice que al abrir el enlace se la crean", async () => {
  const { enrutador, ctx } = await montar();
  const r = await enrutador.enrutar(ctx("quiero registrarme"));
  assert(r.respuesta, "el bot responde con el enlace");
  assert(r.respuesta.includes("creamos"), "dice que la cuenta se crea al abrir el enlace");
});

Deno.test("acceso: si la API no da el enlace, el bot lo dice con honestidad y no manda ninguno", async () => {
  const { enrutador, ctx } = await montar({ acceso: null });
  const r = await enrutador.enrutar(ctx("quiero entrar a mi cuenta"));
  assert(r.respuesta, "el bot responde");
  assert(!r.respuesta.includes("http"), "no manda ningún enlace");
  assert(!r.respuesta.includes("#u-login-"), "no inventa el enlace");
  assert(r.respuesta.includes("inténtalo otra vez"), "dice que se puede reintentar");
  assert(r.error, "el fallo queda registrado");
});
