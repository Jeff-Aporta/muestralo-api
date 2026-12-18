/**
 * EL CLASIFICADOR LOCAL: el paso barato que decide la bifurcación SIN llamar a un modelo.
 *
 * El servicio de `127.0.0.1:8087` NUNCA se toca en las pruebas: todo va con un `fetch` falso. Se
 * comprueba que, cuando el clasificador local está seguro, la rama se elige sin llamar al modelo, y
 * que si no lo está (o no responde) se cae al modelo de siempre.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { crearClasificadorLocal } from "../../src/agent/classifier.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { clienteCrmFalso } from "../gateway/_helpers.ts";
import { configDePrueba } from "../gateway/_helpers.ts";
import { lanzadorFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

/**
 * Un registro mínimo: la única rama NO tiene patrones, así que la única forma de llegar a ella es
 * el clasificador (ni las reglas ni las marcas).
 */
const REGISTRO_MINIMO = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: true",
  "ramas:",
  "  - id: factura",
  "    titulo: Solicitud de factura",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: solicitar_factura",
  "    api: true",
  "    iapp: demo",
].join("\n");

/** Un `fetch` falso que responde con el JSON dado. */
function fetchQueDevuelve(cuerpo: unknown, estado = 200): typeof fetch {
  return async () => new Response(JSON.stringify(cuerpo), { status: estado, headers: { "content-type": "application/json" } });
}

/** Un `fetch` falso que revienta (el servicio no está). */
const fetchQueFalla: typeof fetch = async () => {
  throw new Error("conexión rechazada");
};

/** Un `fetch` falso que no contesta nunca (lo corta el `AbortSignal`). */
const fetchQueSeCuelga: typeof fetch = (_url, init) =>
  new Promise<Response>((_res, rechazar) => {
    init?.signal?.addEventListener("abort", () => rechazar(new DOMException("AbortError", "AbortError")));
  });

/** Monta el enrutador con el registro mínimo y el clasificador local con un `fetch` simulado. */
async function montar(fetchFalso: typeof fetch, timeoutMs = 200) {
  const dir = await Deno.makeTempDir();
  const cfg = configDePrueba(dir);
  const registro = leerRegistro(REGISTRO_MINIMO);
  const lanzador = lanzadorFalso();
  const crm = clienteCrmFalso();
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador,
    clasificador: crearClasificadorLocal({ url: "http://127.0.0.1:8087", timeoutMs, fetch: fetchFalso }),
    crm,
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    idioma: null,   // en estas pruebas no se mide el idioma (no se gasta un turno de modelo)
  });
  // El mensaje huele a bifurcación (tiene «pago») pero no casa con ninguna regla.
  const ctx = (texto: string): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: { slug: "demo", nombre: "App de ejemplo", perfil: "dsh-whatsapp-publico", personalidad: "", contrato: "# Contrato", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  return { enrutador, lanzador, crm, ctx };
}

Deno.test("clasificador local: pregunta al servicio con la tarea, el texto y las etiquetas", async () => {
  const pedidos: { url: string; metodo: string; cuerpo: unknown }[] = [];
  const pedir: typeof fetch = async (url, init) => {
    pedidos.push({ url: String(url), metodo: init?.method ?? "", cuerpo: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(
      JSON.stringify({
        etiqueta: "pago",
        confianza: 0.71,
        probabilidades: { pago: 0.71, charla: 0.29 },
        umbral: 0.45,
        seguro: true,
        ms: 104.9,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const clasificador = crearClasificadorLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: pedir });
  const r = await clasificador("quiero pagar", ["pago", "charla"]);
  assert(r, "el clasificador devuelve lo que dice el servicio");
  assertEquals(r.etiqueta, "pago");
  assertEquals(r.confianza, 0.71);
  assertEquals(r.seguro, true);
  assertEquals(r.umbral, 0.45);
  assertEquals(pedidos.length, 1);
  assertEquals(pedidos[0]?.url, "http://127.0.0.1:8087/clasificar");
  assertEquals(pedidos[0]?.metodo, "POST");
  assertEquals(pedidos[0]?.cuerpo, { tarea: "enrutador", texto: "quiero pagar", etiquetas: ["pago", "charla"] });
});

Deno.test("clasificador local: si el servicio falla, devuelve null y NO lanza", async () => {
  const clasificador = crearClasificadorLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: fetchQueFalla });
  assertEquals(await clasificador("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("clasificador local: si el servicio contesta mal, devuelve null", async () => {
  // Falta la confianza y el `seguro`: no encaja en el contrato.
  const clasificador = crearClasificadorLocal({
    url: "http://127.0.0.1:8087",
    timeoutMs: 200,
    fetch: fetchQueDevuelve({ etiqueta: "pago" }),
  });
  assertEquals(await clasificador("quiero pagar", ["pago", "charla"]), null);
  // El cuerpo ni siquiera es JSON.
  const roto: typeof fetch = async () => new Response("esto no es un JSON", { status: 200 });
  const otro = crearClasificadorLocal({ url: "http://127.0.0.1:8087", timeoutMs: 200, fetch: roto });
  assertEquals(await otro("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("clasificador local: si el servicio no contesta, el corte lo deja en null", async () => {
  const clasificador = crearClasificadorLocal({ url: "http://127.0.0.1:8087", timeoutMs: 20, fetch: fetchQueSeCuelga });
  assertEquals(await clasificador("quiero pagar", ["pago", "charla"]), null);
});

Deno.test("enrutador: con el clasificador local seguro, la rama se elige SIN llamar al modelo", async () => {
  const { enrutador, lanzador, crm, ctx } = await montar(
    fetchQueDevuelve({
      etiqueta: "factura",
      confianza: 0.93,
      probabilidades: { factura: 0.93, charla: 0.07 },
      umbral: 0.45,
      seguro: true,
      ms: 8.1,
    }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(r.rama, "factura", "la rama sale del clasificador local");
  assertEquals(lanzador.lanzamientos.length, 0, "el clasificador local seguro evita el modelo");
  assert(crm.llamadas.some((c) => c.metodo === "solicitarFactura"), "la rama hace su acción de verdad");
});

Deno.test("enrutador: con el clasificador local seguro en «charla», la conversación sigue como charla", async () => {
  const { enrutador, lanzador, crm, ctx } = await montar(
    fetchQueDevuelve({ etiqueta: "charla", confianza: 0.88, probabilidades: { charla: 0.88 }, umbral: 0.45, seguro: true }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(r.rama, null);
  assertEquals(r.motivo, "charla");
  assertEquals(lanzador.lanzamientos.length, 0, "ni el modelo ni ninguna rama");
  assertEquals(crm.llamadas.length, 0, "ni la API: esto es charla");
});

Deno.test("enrutador: si el clasificador local no está seguro, se pregunta al modelo", async () => {
  const { enrutador, lanzador, ctx } = await montar(
    fetchQueDevuelve({ etiqueta: "factura", confianza: 0.31, umbral: 0.45, seguro: false }),
  );
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(lanzador.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(lanzador.clasificaciones[0]?.modelo, "nemo");
  assertEquals(r.rama, null, "el modelo simulado responde «charla»");
});

Deno.test("enrutador: si el clasificador local falla, se pregunta al modelo", async () => {
  const { enrutador, lanzador, ctx } = await montar(fetchQueFalla);
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(lanzador.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(r.rama, null);
});

Deno.test("enrutador: si el clasificador local se cuelga, se pregunta al modelo", async () => {
  const { enrutador, lanzador, ctx } = await montar(fetchQueSeCuelga, 20);
  const r = await enrutador.enrutar(ctx("necesito el comprobante de mi pago"));
  assertEquals(lanzador.clasificaciones.length, 1, "el respaldo es el modelo");
  assertEquals(r.rama, null);
});
