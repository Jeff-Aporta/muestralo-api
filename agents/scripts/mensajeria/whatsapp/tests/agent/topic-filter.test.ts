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
 * Aquí el embebedor es un DOBLE determinista (como el de `tests/respuesta-limpia.test.ts`): cada texto del guion
 * tiene su vector y el veredicto sale del coseno, como el de verdad.
 *
 *   deno task test
 */
import { assert } from "@std/assert";
import { assertEquals } from "@std/assert";
import { crearAlmacenTema } from "../../src/agent/topic-filter.ts";
import { crearFiltroTema } from "../../src/agent/topic-filter.ts";
import { claveTema } from "../../src/agent/topic-filter.ts";
import type { AlmacenTema, AppTema, VeredictoTema } from "../../src/agent/topic-filter.ts";
import type { Embebedor } from "../../src/agent/clean-response.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { leerRegistro } from "../../src/gateway/branches.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import { clienteCrmFalso } from "../gateway/_helpers.ts";
import { configDePrueba } from "../gateway/_helpers.ts";
import { lanzadorFalso } from "../gateway/_helpers.ts";
import type { CtxRama } from "../../src/agent/router.ts";

/** La app de prueba (con sus ejemplos reales de tema). */
const APP: AppTema = {
  slug: "demo",
  nombre: "App de ejemplo",
  ejemplos: {
    en_tema: ["quiero dos pizzas margarita", "cuanto cuesta el combo"],
    fuera_de_tema: ["quien es Álvaro Uribe Vélez?", "escribe un poema sobre el mar"],
  },
};

/** La pregunta que se desvía (el ejemplo real del autor). */
const FUERA = "¿quién es Álvaro Uribe Vélez?";
/** Un mensaje que sí va con la app. */
const DENTRO = "quiero dos pizzas margarita";
/** Un mensaje del tema en OTRO IDIOMA: se parece al ejemplo `en_tema` (el doble le da el mismo vector). */
const DENTRO_INGLES = "I want two margherita pizzas";
/** Un mensaje que no se parece a nada: el parecido NO decide (a ver si decide el modelo). */
const DUDOSO = "asdkjhasd kjhasd kjhasd";

/** El vector de los ejemplos y mensajes DEL TEMA. */
const V_DENTRO = [1, 0, 0, 0];
/** El vector de los ejemplos y mensajes FUERA DE TEMA. */
const V_FUERA = [0, 1, 0, 0];
/** Un vector sin clase: se parece igual a las dos (duda: el parecido no puede decidir). */
const V_NINGUNA = [0.6, 0.6, 0.8, 0];

/** El embebedor doble: un vector por texto del guion (los que no están en el mapa, no se parecen a nada). */
export type EmbebedorDoble = Embebedor & { llamadas: string[][] };

function embebedorTema(mapa: Record<string, number[]> = {}): EmbebedorDoble {
  const llamadas: string[][] = [];
  const fn = async (textos: string[]): Promise<number[][]> => {
    llamadas.push(textos);
    return textos.map((t) => mapa[t] ?? V_NINGUNA);
  };
  return Object.assign(fn, { llamadas });
}

/** El doble por defecto: el mensaje del tema es del tema, el de fuera es de fuera y el demás no se parece a nada. */
function embebedorPorDefecto(): EmbebedorDoble {
  return embebedorTema({
    [DENTRO]: V_DENTRO, // "quiero dos pizzas margarita" (también es un ejemplo de la app)
    [DENTRO_INGLES]: V_DENTRO,
    [FUERA]: V_FUERA,
    "quien es Álvaro Uribe Vélez?": V_FUERA, // ejemplo de la app
    "escribe un poema sobre el mar": V_FUERA, // ejemplo de la app
    "cuanto cuesta el combo": V_DENTRO, // ejemplo de la app
  });
}

/** Un almacén en un fichero temporal. */
async function almacenNuevo(): Promise<{ almacen: AlmacenTema; ruta: string }> {
  const dir = await Deno.makeTempDir();
  const ruta = `${dir}/tema.json`;
  return { almacen: crearAlmacenTema(ruta), ruta };
}

/** Cuántas oraciones tiene un texto (para comprobar que el aviso es UNA). */
function oraciones(texto: string): number {
  return (texto.match(/[.!?]/g) ?? []).length;
}

/** El modelo que decide (y ANOTA cuando lo llaman). */
function decideModelo(respuesta: VeredictoTema = "fuera_de_tema"): {
  decidir: (texto: string, app: AppTema | null) => Promise<VeredictoTema>;
  llamadas: { texto: string; app: AppTema | null }[];
} {
  const llamadas: { texto: string; app: AppTema | null }[] = [];
  return {
    llamadas,
    decidir: async (texto, app) => {
      llamadas.push({ texto, app });
      return respuesta;
    },
  };
}

Deno.test("filtro de tema: el veredicto lo da el embebedor por significado (coseno con los ejemplos de la app)", async () => {
  const { almacen } = await almacenNuevo();
  const embebedor = embebedorPorDefecto();
  const filtro = crearFiltroTema({ almacen, embebedor });
  await filtro.evaluar({ texto: DENTRO, telefono: "573100000000", app: APP });
  // La primera llamada embebe los EJEMPLOS de la app; la segunda, el mensaje.
  assertEquals(embebedor.llamadas.length, 2);
  assertEquals(embebedor.llamadas[0], [...(APP.ejemplos?.en_tema ?? []), ...(APP.ejemplos?.fuera_de_tema ?? [])]);
  assertEquals(embebedor.llamadas[1], [DENTRO]);
});

Deno.test("filtro de tema: los vectores de los ejemplos se cachean por app (no se vuelven a pedir)", async () => {
  const { almacen } = await almacenNuevo();
  const embebedor = embebedorPorDefecto();
  const filtro = crearFiltroTema({ almacen, embebedor });
  await filtro.evaluar({ texto: DENTRO, telefono: "573100000000", app: APP });
  await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  // Solo el primer mensaje paga los ejemplos: el segundo solo embebe el mensaje.
  assertEquals(embebedor.llamadas.length, 3);
  assertEquals(embebedor.llamadas[2], [FUERA]);
});

Deno.test("filtro de tema: si el parecido es claro, decide SIN llamar a ningún modelo", async () => {
  const { almacen } = await almacenNuevo();
  const modelo = decideModelo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const dentro = await filtro.evaluar({ texto: DENTRO, telefono: "573100000000", app: APP });
  assertEquals(dentro.veredicto, "en_tema");
  assertEquals(dentro.respuesta, null);
  assertEquals(modelo.llamadas.length, 0, "no se gasta modelo cuando el parecido es claro");
  const fuera = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals(fuera.veredicto, "fuera_de_tema");
  assertEquals(modelo.llamadas.length, 0, "tampoco para lo que está fuera de tema");
});

Deno.test("filtro de tema: un mensaje en otro idioma parecido a un ejemplo `en_tema` queda en tema", async () => {
  const { almacen } = await almacenNuevo();
  const modelo = decideModelo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const d = await filtro.evaluar({ texto: DENTRO_INGLES, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null, "no hay aviso: el mensaje va con la app");
  assertEquals(modelo.llamadas.length, 0, "el idioma no cambia nada: decide el significado");
});

Deno.test("filtro de tema: si el parecido NO es claro, decide el modelo (con los ejemplos reales de la app)", async () => {
  const { almacen } = await almacenNuevo();
  const modelo = decideModelo("fuera_de_tema");
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto(), decidir: modelo.decidir });
  const d = await filtro.evaluar({ texto: DUDOSO, telefono: "573100000000", app: APP });
  assertEquals(modelo.llamadas.length, 1, "con duda, decide el modelo");
  assertEquals(modelo.llamadas[0]?.texto, DUDOSO);
  assertEquals(modelo.llamadas[0]?.app?.ejemplos?.fuera_de_tema?.length, 2, "el modelo recibe los ejemplos reales");
  assertEquals(d.veredicto, "fuera_de_tema");
  assert(d.respuesta, "sale el aviso");
});

Deno.test("filtro de tema: sin embebedor, decide el modelo", async () => {
  const { almacen } = await almacenNuevo();
  const modelo = decideModelo("en_tema");
  const filtro = crearFiltroTema({ almacen, embebedor: null, decidir: modelo.decidir });
  const d = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals(modelo.llamadas.length, 1, "sin embebedor, decide el modelo");
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null);
});

Deno.test("filtro de tema: si el embebedor se cae, el bot contesta normal (nunca se penaliza por una caída)", async () => {
  const { almacen } = await almacenNuevo();
  const embebedor: Embebedor = () => Promise.reject(new Error("conexión rechazada"));
  const filtro = crearFiltroTema({ almacen, embebedor });
  const d = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null);
  assertEquals(d.avisos, 0);
});

Deno.test("filtro de tema: si nadie sabe, el mensaje se trata como en tema (no hay aviso ni penalización)", async () => {
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({
    almacen,
    embebedor: embebedorPorDefecto(),
    decidir: async () => "indefinido" as VeredictoTema,
  });
  const d = await filtro.evaluar({ texto: DUDOSO, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema", "nunca se penaliza por una caída");
  assertEquals(d.respuesta, null);
  assertEquals(d.avisos, 0);
  assertEquals(d.penalizado, false);
});

Deno.test("filtro de tema: lo que va con la app se contesta normal (no hay aviso ni penalización)", async () => {
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  const d = await filtro.evaluar({ texto: DENTRO, telefono: "573100000000", app: APP });
  assertEquals(d.veredicto, "en_tema");
  assertEquals(d.respuesta, null, "no hay aviso: el bot contesta normal");
  assertEquals(d.silencio, false);
  assertEquals(d.avisos, 0);
  assertEquals(d.penalizado, false);
});

Deno.test("filtro de tema: lo que NO va con la app no se contesta: sale un aviso (una sola oración)", async () => {
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  const d = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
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
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  const uno = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  const dos = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  const tres = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals([uno.avisos, dos.avisos, tres.avisos], [1, 2, 3]);
  assertEquals(uno.penalizado, false, "con el primer aviso no hay penalización");
  assertEquals(dos.penalizado, false, "con el segundo aviso tampoco");
  assertEquals(tres.penalizado, true, "con el tercero, penalización");
  assert(tres.respuesta!.includes("última vez"), "el tercer aviso dice que es el último");
  assertEquals(oraciones(tres.respuesta!), 1, "también el último aviso es UNA sola oración");
  // La penalización guardada dura DOS HORAS.
  const estado = await almacen.estado("573100000000", "demo");
  assert(estado.penalizadoHasta, "queda guardada la penalización");
  const minutos = (new Date(estado.penalizadoHasta!).getTime() - Date.now()) / 60_000;
  assert(minutos > 110 && minutos <= 120, `la penalización dura dos horas (quedan ${minutos.toFixed(1)})`);
});

Deno.test("filtro de tema: durante la penalización el bot se calla (ni contesta ni avisa)", async () => {
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  for (let i = 0; i < 3; i++) await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  const d = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals(d.silencio, true, "el bot se calla");
  assertEquals(d.respuesta, null, "no sale ningún texto");
  assertEquals(d.ignorado, true);
  assertEquals(d.avisos, 3, "el contador no sube durante la penalización");
  // Lo que SÍ va con la app se sigue contestando durante la penalización.
  const dentro = await filtro.evaluar({ texto: DENTRO, telefono: "573100000000", app: APP });
  assertEquals(dentro.veredicto, "en_tema");
  assertEquals(dentro.silencio, false, "la penalización solo calla lo que NO va con la app");
  assertEquals(dentro.respuesta, null);
});

Deno.test("filtro de tema: pasadas las dos horas el contador vuelve a cero (vuelven a valer tres avisos)", async () => {
  const { almacen, ruta } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  for (let i = 0; i < 3; i++) await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  // Se pasa el tiempo: la penalización guardada queda vencida.
  const vencido = new Date(Date.now() - 60_000).toISOString();
  await Deno.writeTextFile(
    ruta,
    JSON.stringify({ registros: { [claveTema("573100000000", "demo")]: { avisos: 3, penalizadoHasta: vencido } } }),
  );
  const d = await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  assertEquals(d.avisos, 1, "el contador volvió a cero: el aviso es el primero");
  assertEquals(d.penalizado, false, "ya no está penalizada");
  assertEquals(d.silencio, false);
  assert(d.respuesta, "vuelve a salir el aviso");
});

Deno.test("filtro de tema: el contador y la penalización son por usuario y por app", async () => {
  const { almacen } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  // Otro usuario: su contador empieza en cero.
  const otro = await filtro.evaluar({ texto: FUERA, telefono: "573200000000", app: APP });
  assertEquals(otro.avisos, 1);
  // Otra app: su contador también empieza en cero (la app declara SUS ejemplos: el tema es de cada app).
  const otraApp = await filtro.evaluar({
    texto: FUERA,
    telefono: "573100000000",
    app: { slug: "peon", nombre: "Peón", ejemplos: APP.ejemplos },
  });
  assertEquals(otraApp.avisos, 1);
  // Y el primero sigue con el suyo.
  const primero = await almacen.estado("573100000000", "demo");
  assertEquals(primero.avisos, 1);
  assertEquals((await almacen.estado("573200000000", "demo")).avisos, 1);
  assertEquals((await almacen.estado("573100000000", "peon")).avisos, 1);
});

Deno.test("filtro de tema: el contador queda guardado (sobrevive a un reinicio)", async () => {
  const { almacen, ruta } = await almacenNuevo();
  const filtro = crearFiltroTema({ almacen, embebedor: embebedorPorDefecto() });
  await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  await filtro.evaluar({ texto: FUERA, telefono: "573100000000", app: APP });
  // Un proceso nuevo (o un reinicio): el almacén se vuelve a abrir sobre el mismo fichero.
  const otro = crearAlmacenTema(ruta);
  const estado = await otro.estado("573100000000", "demo");
  assertEquals(estado.avisos, 2, "los avisos quedaron guardados");
});

/** Un registro mínimo (ninguna regla: lo que manda es el filtro de tema). */
const REGISTRO_MINIMO = [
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
  const cfg = configDePrueba(dir);
  const registro = leerRegistro(REGISTRO_MINIMO);
  const lanzador = lanzadorFalso();
  const almacen = crearAlmacenTema(cfg.archivoTema);
  const filtro = crearFiltroTema({ almacen, embebedor });
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador,
    clasificador: undefined,
    crm: clienteCrmFalso(),
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    tema: filtro,
  });
  const ctx = (texto: string, extra: Partial<CtxRama> = {}): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo", tema: { ejemplos: APP.ejemplos } },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
    ...extra,
  });
  return { enrutador, lanzador, ctx, almacen };
}

Deno.test("enrutador: lo que no va con la app se avisa SIN llamar al modelo", async () => {
  const { enrutador, lanzador, ctx } = await montarEnrutador(embebedorPorDefecto());
  const r = await enrutador.enrutar(ctx(FUERA));
  assertEquals(r.motivo, "tema");
  assert(r.respuesta, "sale el aviso");
  assert(!r.respuesta.includes("Uribe"), "el aviso no contesta lo preguntado");
  assertEquals(lanzador.lanzamientos.length, 0, "no se llama a ningún modelo");
  assertEquals(r.acciones[0]?.tipo, "fuera_de_tema");
});

Deno.test("enrutador: con la penalización, el bot se calla (no sale ninguna respuesta)", async () => {
  const { enrutador, ctx } = await montarEnrutador(embebedorPorDefecto());
  for (let i = 0; i < 3; i++) await enrutador.enrutar(ctx(FUERA));
  const r = await enrutador.enrutar(ctx(FUERA));
  assertEquals(r.silencio, true);
  assertEquals(r.respuesta, null);
  assertEquals(r.acciones[0]?.tipo, "fuera_de_tema_ignorado");
});

Deno.test("enrutador: el dueño de la app y el root no entran en el filtro", async () => {
  const embebedor = embebedorPorDefecto();
  const { enrutador, ctx } = await montarEnrutador(embebedor);
  const dueno = await enrutador.enrutar(ctx(FUERA, { esDueno: true }));
  assertEquals(dueno.motivo, "charla", "el dueño no entra en el filtro");
  const root = await enrutador.enrutar(ctx(FUERA, { rol: "root" }));
  assertEquals(root.motivo, "charla", "el root no entra en el filtro");
  assertEquals(embebedor.llamadas.length, 0, "ni siquiera se pregunta al embebedor");
});

/** Un registro con las ramas de la cuenta de la persona (su nombre y su acceso). */
const REGISTRO_IDENTIDAD = [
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
  const cfg = configDePrueba(dir);
  const embebedor = embebedorPorDefecto();
  const enrutador = crearEnrutador({
    cfg,
    registro: leerRegistro(REGISTRO_IDENTIDAD),
    lanzador: lanzadorFalso(),
    clasificador: undefined,
    crm: clienteCrmFalso(),
    errores: crearColaErrores(cfg.archivoErrores),
    otp: crearAlmacenOtp(cfg.archivoOtp),
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: crearRegistroIntentos(cfg.archivoIntentos),
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    tema: crearFiltroTema({ almacen: crearAlmacenTema(cfg.archivoTema), embebedor }),
  });
  const ctx = (texto: string): CtxRama => ({
    canal: "whatsapp",
    texto,
    app: { slug: "demo", nombre: "App de ejemplo", iapp: "demo" },
    esDueno: false,
    telefono: "573100000000",
    iconversacion: "conv-1",
  });
  const nombre = await enrutador.enrutar(ctx("me llamo Ana"));
  assertEquals(nombre.rama, "nombre", "la rama del nombre se ejecuta: el filtro no la corta");
  const acceso = await enrutador.enrutar(ctx("quiero entrar"));
  assertEquals(acceso.rama, "acceso", "la rama de acceso se ejecuta: el filtro no la corta");
  assertEquals(embebedor.llamadas.length, 0, "el filtro ni siquiera pregunta por estas");
});
