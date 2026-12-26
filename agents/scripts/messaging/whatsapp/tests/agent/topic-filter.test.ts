/**
 * EL FILTRO DE TEMA: qué pasa cuando alguien escribe a un número de una empresa y se sale del tema.
 *
 * QUÉ se verifica (el QUÉ está en `specs/prueba-app.md`):
 *   - el veredicto lo da el EMBEBEDOR LOCAL (bge-m3 multilingüe) por SIGNIFICADO: el mensaje se compara (coseno)
 *     con los EJEMPLOS REALES de la app (`en_tema` / `fuera_de_tema`), sin listas de frases y en cualquier idioma;
 *   - si el parecido es CLARO, se decide SIN llamar a ningún modelo;
 *   - si hay duda (o no hay embebedor), decide el modelo, con los ejemplos reales de la app;
 *   - si NADIE sabe, el mensaje se trata como en tema: nunca se penaliza por una caída;
 *   - lo que va con la app se contesta normal;
 *   - lo que NO va con la app NO se contesta: sale un aviso (una sola oración) que reencarrila al tema;
 *   - al TERCER aviso empieza la penalización de DOS HORAS: el bot se calla (ni contesta ni avisa);
 *   - pasadas las dos horas, el contador vuelve a cero y valen tres avisos otra vez;
 *   - el contador y la penalización son POR USUARIO y POR APP, y QUEDAN GUARDADOS.
 *
 * Aquí el embebedor es un DOBLE determinista (como el de `tests/clean-response.test.ts`): cada texto del guion
 * tiene su vector y el veredicto sale del coseno, como el de verdad.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { createStorageTopic } from "../../src/agent/topic-filter.ts";
import { createFilterTopic } from "../../src/agent/topic-filter.ts";
import { keyTopic } from "../../src/agent/topic-filter.ts";
import type { StorageTopic, AppTopic, VerdictTopic } from "../../src/agent/topic-filter.ts";
import type { Embebedor } from "../../src/agent/clean-response.ts";
import { createEnrutador } from "../../src/agent/router.ts";
import { createAttemptsRegistry } from "../../src/core/attempts.ts";
import { createStorageOtp } from "../../src/clients/otp.ts";
import { createPending } from "../../src/core/pending.ts";
import { createClientsStorage } from "../../src/clients/clients.ts";
import { createQueueErrors } from "../../src/core/errors.ts";
import { readRegistry } from "../../src/gateway/branches.ts";
import { createTracking } from "../../src/payments/tracking.ts";
import { guardianFalse, crmClientFalse } from "../gateway/_helpers.ts";
import { configOfTest } from "../gateway/_helpers.ts";
import { launcherFalse } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

/** La app de prueba (con sus ejemplos reales de tema). */
const APP: AppTopic = {
  slug: "demo",
  nombre: "App de ejemplo",
  ejemplos: {
    en_tema: ["quiero dos pizzas margarita", "cuanto cuesta el combo"],
    fuera_de_tema: ["quien es Álvaro Uribe Vélez?", "escribe un poema sobre el mar"],
  },
};

/** La pregunta que se desvía (el ejemplo real del autor). */
const OUTSIDE = "¿quién es Álvaro Uribe Vélez?";
/** Un mensaje que sí va con la app. */
const INSIDE = "quiero dos pizzas margarita";
/** Un mensaje del tema en OTRO IDIOMA: se parece al ejemplo `en_tema` (el doble le da el mismo vector). */
const INSIDE_INGLES = "I want two margherita pizzas";
/** Un mensaje que no se parece a nada: el parecido NO decide (a ver si decide el modelo). */
const DUDOSO = "asdkjhasd kjhasd kjhasd";

/** El vector de los ejemplos y mensajes DEL TEMA. */
const V_INSIDE = [1, 0, 0, 0];
/** El vector de los ejemplos y mensajes FUERA DE TEMA. */
const V_OUTSIDE = [0, 1, 0, 0];
/** Un vector sin clase: se parece igual a las dos (duda: el parecido no puede decidir). */
const V_NINGUNA = [0.6, 0.6, 0.8, 0];

/** El embebedor doble: un vector por texto del guion (los que no están en el mapa, no se parecen a nada). */
export type EmbebedorDoble = Embebedor & { llamadas: string[][] };

function embebedorTopic(mapa: Record<string, number[]> = {}): EmbebedorDoble {
  const calls: string[][] = [];
  const fn = async (texts: string[]): Promise<number[][]> => {
    calls.push(texts);
    return texts.map((t) => mapa[t] ?? V_NINGUNA);
  };
  return Object.assign(fn, { llamadas: calls });
}

/** El doble por defecto: el mensaje del tema es del tema, el de fuera es de fuera y el demás no se parece a nada. */
function embebedorPorDefecto(): EmbebedorDoble {
  return embebedorTopic({
    [INSIDE]: V_INSIDE, // "quiero dos pizzas margarita" (también es un ejemplo de la app)
    [INSIDE_INGLES]: V_INSIDE,
    [OUTSIDE]: V_OUTSIDE,
    "quien es Álvaro Uribe Vélez?": V_OUTSIDE, // ejemplo de la app
    "escribe un poema sobre el mar": V_OUTSIDE, // ejemplo de la app
    "cuanto cuesta el combo": V_INSIDE, // ejemplo de la app
  });
}

/** Un almacén en un fichero temporal. */
async function storageNew(): Promise<{ almacen: StorageTopic; ruta: string }> {
  const dir = await Deno.makeTempDir();
  const route = `${dir}/tema.json`;
  return { almacen: createStorageTopic(route), ruta: route };
}

/** Cuántas oraciones tiene un texto (para comprobar que el aviso es UNA). */
function oraciones(text: string): number {
  return (text.match(/[.!?]/g) ?? []).length;
}

/** El modelo que decide (y ANOTA cuando lo llaman). */
function decideModelo(response: VerdictTopic = "fuera_de_tema"): {
  decidir: (text: string, app: AppTopic | null) => Promise<VerdictTopic>;
  llamadas: { texto: string; app: AppTopic | null }[];
} {
  const calls: { texto: string; app: AppTopic | null }[] = [];
  return {
    llamadas: calls,
    decidir: async (text, app) => {
      calls.push({ texto: text, app });
      return response;
    },
  };
}

Deno.test("filtro de tema: el veredicto lo da el embebedor por significado (coseno con los ejemplos de la app)", async () => {
  const { almacen: storage } = await storageNew();
  const embebedor = embebedorPorDefecto();
  const filter = createFilterTopic({ almacen: storage, embebedor });
  await filter.evaluar({ texto: INSIDE, telefono: "573100000000", app: APP });
  // La primera llamada embebe los EJEMPLOS de la app; la segunda, el mensaje.
  assertEquals(embebedor.llamadas.length, 2);
  assertEquals(embebedor.llamadas[0], [...(APP.ejemplos?.en_tema ?? []), ...(APP.ejemplos?.fuera_de_tema ?? [])]);
  assertEquals(embebedor.llamadas[1], [INSIDE]);
});

Deno.test("filtro de tema: los vectores de los ejemplos se cachean por app (no se vuelven a pedir)", async () => {
  const { almacen: storage } = await storageNew();
  const embebedor = embebedorPorDefecto();
  const filter = createFilterTopic({ almacen: storage, embebedor });
  await filter.evaluar({ texto: INSIDE, telefono: "573100000000", app: APP });
  await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  // Solo el primer mensaje paga los ejemplos: el segundo solo embebe el mensaje.
  assertEquals(embebedor.llamadas.length, 3);
  assertEquals(embebedor.llamadas[2], [OUTSIDE]);
});

Deno.test("filtro de tema: si el parecido es claro, decide SIN llamar a ningún modelo", async () => {
  const { almacen: storage } = await storageNew();
  const modelo = decideModelo();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const inside = await filter.evaluar({ texto: INSIDE, telefono: "573100000000", app: APP });
  assertEquals(inside.veredicto, "en_tema");
  assertEquals(inside.respuesta, null);
  assertEquals(modelo.llamadas.length, 0, "no se gasta modelo cuando el parecido es claro");
  const outside = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(outside.veredicto, "fuera_de_tema");
  assertEquals(modelo.llamadas.length, 0, "tampoco para lo que está fuera de tema");
});

Deno.test("filtro de tema: un mensaje en otro idioma parecido a un ejemplo `en_tema` queda en tema", async () => {
  const { almacen: storage } = await storageNew();
  const modelo = decideModelo();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const d = await filter.evaluar({ texto: INSIDE_INGLES, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null, "no hay aviso: el mensaje va con la app");
  assertEquals(modelo.llamadas.length, 0, "el idioma no cambia nada: decide el significado");
});

Deno.test("filtro de tema: si el parecido NO es claro, decide el modelo (con los ejemplos reales de la app)", async () => {
  const { almacen: storage } = await storageNew();
  const modelo = decideModelo("fuera_de_tema");
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const d = await filter.evaluar({ texto: DUDOSO, telefono: "573100000000", app: APP });
  assertEquals(modelo.llamadas.length, 1, "con duda, decide el modelo");
  assertEquals(modelo.llamadas[0]?.texto, DUDOSO);
  assertEquals(modelo.llamadas[0]?.app?.ejemplos?.fuera_de_tema?.length, 2, "el modelo recibe los ejemplos reales");
  assertEquals(d.veredicto, "fuera_de_tema");
  assert(d.respuesta, "sale el aviso");
});

Deno.test("filtro de tema: sin embebedor, decide el modelo", async () => {
  const { almacen: storage } = await storageNew();
  const modelo = decideModelo("en_tema");
  const filter = createFilterTopic({ almacen: storage, embebedor: null, decidir: modelo.decidir });
  const d = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(modelo.llamadas.length, 1, "sin embebedor, decide el modelo");
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null);
});

Deno.test("filtro de tema: si el embebedor se cae, el bot contesta normal (nunca se penaliza por una caída)", async () => {
  const { almacen: storage } = await storageNew();
  const embebedor: Embebedor = () => Promise.reject(new Error("conexión rechazada"));
  const filter = createFilterTopic({ almacen: storage, embebedor });
  const d = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null);
  assertEquals(d.avisos, 0);
});

Deno.test("filtro de tema: si nadie sabe, el mensaje se trata como en tema (no hay aviso ni penalización)", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({
    almacen: storage,
    embebedor: embebedorPorDefecto(),
    decidir: async () => "indefinido" as VerdictTopic,
  });
  const d = await filter.evaluar({ texto: DUDOSO, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema", "nunca se penaliza por una caída");
  assertEquals(d.respuesta, null);
  assertEquals(d.avisos, 0);
  assertEquals(d.penalizado, false);
});

Deno.test("filtro de tema: lo que va con la app se contesta normal (no hay aviso ni penalización)", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  const d = await filter.evaluar({ texto: INSIDE, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null, "no hay aviso: el bot contesta normal");
  assertEquals(d.silencio, false);
  assertEquals(d.avisos, 0);
  assertEquals(d.penalizado, false);
});

Deno.test("filtro de tema: lo que NO va con la app no se contesta: sale un aviso (una sola oración)", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  const d = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "fuera_de_tema");
  assert(d.respuesta, "sale un aviso");
  assertEquals(d.silencio, false);
  assertEquals(d.avisos, 1);
  assert(!d.respuesta!.includes("Uribe"), "el aviso NO contesta lo preguntado");
  assert(!d.respuesta!.includes("?"), "el aviso no pregunta nada");
  assertEquals(oraciones(d.respuesta!), 1, "el aviso es UNA sola oración");
  assert(d.respuesta!.includes("App de ejemplo"), "el aviso reencarrila al tema de la app");
});

Deno.test("filtro de tema: al tercer aviso empieza la penalización de dos horas", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  const uno = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  const dos = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  const tres = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals([uno.avisos, dos.avisos, tres.avisos], [1, 2, 3]);
  assertEquals(uno.penalizado, false, "con el primer aviso no hay penalización");
  assertEquals(dos.penalizado, false, "con el segundo aviso tampoco");
  assertEquals(tres.penalizado, true, "con el tercero, penalización");
  assert(tres.respuesta!.includes("última vez"), "el tercer aviso dice que es el último");
  assertEquals(oraciones(tres.respuesta!), 1, "también el último aviso es UNA sola oración");
  // La penalización guardada dura DOS HORAS.
  const state = await storage.estado("573100000000", "demo");
  assert(state.penalizadoHasta, "queda guardada la penalización");
  const minutes = (new Date(state.penalizadoHasta!).getTime() - Date.now()) / 60_000;
  assert(minutes > 110 && minutes <= 120, `la penalización dura dos horas (quedan ${minutes.toFixed(1)})`);
});

Deno.test("filtro de tema: durante la penalización el bot se calla (ni contesta ni avisa)", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  for (let i = 0; i < 3; i++) await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  const d = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(d.silencio, true, "el bot se calla");
  assertEquals(d.respuesta, null, "no sale ningún texto");
  assertEquals(d.ignorado, true);
  assertEquals(d.avisos, 3, "el contador no sube durante la penalización");
  // Lo que SÍ va con la app se sigue contestando durante la penalización.
  const inside = await filter.evaluar({ texto: INSIDE, telefono: "573100000000", app: APP });
  assertEquals(inside.veredicto, "en_tema");
  assertEquals(inside.silencio, false, "la penalización solo calla lo que NO va con la app");
  assertEquals(inside.respuesta, null);
});

Deno.test("filtro de tema: pasadas las dos horas el contador vuelve a cero (vuelven a valer tres avisos)", async () => {
  const { almacen: storage, ruta: route } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  for (let i = 0; i < 3; i++) await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  // Se pasa el tiempo: la penalización guardada queda vencida.
  const vencido = new Date(Date.now() - 60_000).toISOString();
  await Deno.writeTextFile(
    route,
    JSON.stringify({ registros: { [keyTopic("573100000000", "demo")]: { avisos: 3, penalizadoHasta: vencido } } }),
  );
  const d = await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  assertEquals(d.avisos, 1, "el contador volvió a cero: el aviso es el primero");
  assertEquals(d.penalizado, false, "ya no está penalizada");
  assertEquals(d.silencio, false);
  assert(d.respuesta, "vuelve a salir el aviso");
});

Deno.test("filtro de tema: el contador y la penalización son por usuario y por app", async () => {
  const { almacen: storage } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  // Otro usuario: su contador empieza en cero.
  const other = await filter.evaluar({ texto: OUTSIDE, telefono: "573200000000", app: APP });
  assertEquals(other.avisos, 1);
  // Otra app: su contador también empieza en cero (la app declara SUS ejemplos: el tema es de cada app).
  const anotherApp = await filter.evaluar({
    texto: OUTSIDE,
    telefono: "573100000000",
    app: { slug: "peon", nombre: "Peón", ejemplos: APP.ejemplos },
  });
  assertEquals(anotherApp.avisos, 1);
  // Y el primero sigue con el suyo.
  const first = await storage.estado("573100000000", "demo");
  assertEquals(first.avisos, 1);
  assertEquals((await storage.estado("573200000000", "demo")).avisos, 1);
  assertEquals((await storage.estado("573100000000", "peon")).avisos, 1);
});

Deno.test("filtro de tema: el contador queda guardado (sobrevive a un reinicio)", async () => {
  const { almacen: storage, ruta: route } = await storageNew();
  const filter = createFilterTopic({ almacen: storage, embebedor: embebedorPorDefecto() });
  await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  await filter.evaluar({ texto: OUTSIDE, telefono: "573100000000", app: APP });
  // Un proceso nuevo (o un reinicio): el almacén se vuelve a abrir sobre el mismo fichero.
  const other = createStorageTopic(route);
  const state = await other.estado("573100000000", "demo");
  assertEquals(state.avisos, 2, "los avisos quedaron guardados");
});

/** Un registro mínimo (ninguna regla: lo que manda es el filtro de tema). */
const MINIMAL_REGISTRY = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: false",
  "tema:",
  "  activa: true",
  "  avisos: 3",
  "  penalizacion_min: 120",
  "  margen: 0.10",
  "  minimo: 0.45",
  "ramas: []",
].join("\n");

/** Monta el enrutador con el filtro de tema y un lanzador simulado. */
async function montarEnrutador(embebedor: EmbebedorDoble) {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const registry = readRegistry(MINIMAL_REGISTRY);
  const launcher = launcherFalse();
  const storage = createStorageTopic(cfg.archivoTema);
  const filter = createFilterTopic({ almacen: storage, embebedor });
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: registry,
    lanzador: launcher,
    clasificador: undefined,
    crm: crmClientFalse(),
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: createTracking(cfg.archivoSeguimiento),
    tema: filter,
  });
  const ctx = (text: string, extra: Partial<CtxRama> = {}): CtxRama => ({
    canal: "whatsapp",
    texto: text,
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo", tema: { ejemplos: APP.ejemplos } },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
    ...extra,
  });
  return { enrutador, lanzador: launcher, ctx, almacen: storage };
}

Deno.test("enrutador: lo que no va con la app se avisa SIN llamar al modelo", async () => {
  const { enrutador, lanzador: launcher, ctx } = await montarEnrutador(embebedorPorDefecto());
  const r = await enrutador.enrutar(ctx(OUTSIDE));
  assertEquals(r.motivo, "tema");
  assert(r.respuesta, "sale el aviso");
  assert(!r.respuesta.includes("Uribe"), "el aviso no contesta lo preguntado");
  assertEquals(launcher.lanzamientos.length, 0, "no se llama a ningún modelo");
  assertEquals(r.acciones[0]?.tipo, "fuera_de_tema");
});

Deno.test("enrutador: con la penalización, el bot se calla (no sale ninguna respuesta)", async () => {
  const { enrutador, ctx } = await montarEnrutador(embebedorPorDefecto());
  for (let i = 0; i < 3; i++) await enrutador.enrutar(ctx(OUTSIDE));
  const r = await enrutador.enrutar(ctx(OUTSIDE));
  assertEquals(r.silencio, true);
  assertEquals(r.respuesta, null);
  assertEquals(r.acciones[0]?.tipo, "fuera_de_tema_ignorado");
});

Deno.test("enrutador: el dueño de la app y el root no entran en el filtro", async () => {
  const embebedor = embebedorPorDefecto();
  const { enrutador, ctx } = await montarEnrutador(embebedor);
  const dueno = await enrutador.enrutar(ctx(OUTSIDE, { esDueno: true }));
  assertEquals(dueno.motivo, "charla", "el dueño no entra en el filtro");
  const root = await enrutador.enrutar(ctx(OUTSIDE, { rol: "root" }));
  assertEquals(root.motivo, "charla", "el root no entra en el filtro");
  assertEquals(embebedor.llamadas.length, 0, "ni siquiera se pregunta al embebedor");
});

/** Un registro con las ramas de la cuenta de la persona (su nombre y su acceso). */
const IDENTITY_REGISTRY = [
  "charla:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "clasificacion:",
  "  modelo: nemo",
  "  perfil: dsh-whatsapp-publico",
  "  activa: true",
  "  local_activo: false",
  "ramas:",
  "  - id: nombre",
  "    titulo: La persona dice su nombre",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: actualizar_nombre",
  "    api: false",
  "  - id: acceso",
  "    titulo: Acceso",
  "    modelo: nemo",
  "    perfil: dsh-whatsapp-publico",
  "    canales: [whatsapp]",
  "    accion: acceso_enlace",
  "    api: false",
].join("\n");

Deno.test("enrutador: el filtro no corta lo que va de la cuenta de la persona (su nombre, su acceso)", async () => {
  const dir = await Deno.makeTempDir();
  const cfg = configOfTest(dir);
  const embebedor = embebedorPorDefecto();
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: readRegistry(IDENTITY_REGISTRY),
    lanzador: launcherFalse(),
    clasificador: undefined,
    crm: crmClientFalse(),
    errores: createQueueErrors(cfg.archivoErrores),
    otp: createStorageOtp(cfg.archivoOtp),
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: createAttemptsRegistry(cfg.archivoIntentos),
    seguimiento: createTracking(cfg.archivoSeguimiento),
    tema: createFilterTopic({ almacen: createStorageTopic(cfg.archivoTema), embebedor }),
  });
  const ctx = (text: string): CtxRama => ({
    canal: "whatsapp",
    texto: text,
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  const name = await enrutador.enrutar(ctx("me llamo Ana"));
  assertEquals(name.rama, "nombre", "la rama del nombre se ejecuta: el filtro no la corta");
  const access = await enrutador.enrutar(ctx("quiero entrar"));
  assertEquals(access.rama, "acceso", "la rama de acceso se ejecuta: el filtro no la corta");
  assertEquals(embebedor.llamadas.length, 0, "el filtro ni siquiera pregunta por estas");
});
