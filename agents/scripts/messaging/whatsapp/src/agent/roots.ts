/**
 * LA RAÍZ DE CADA APP: la carpeta donde el agente se contextualiza (sus md de personalidad y reglas, sus datos y
 * sus scripts de consulta). Vive en el repo PRIVADO del derivado (el CRM de la empresa), nunca en este repo: aquí
 * solo está la TABLA que dice dónde queda la raíz de cada app en esta máquina.
 *
 * - La tabla: un JSON `{ "<slug>": "<ruta absoluta>" }` en `WA_RAICES` (por defecto `datos/raices.json`).
 * - El agente arranca DENTRO de su raíz (cwd) y el prompt le pide seguir su `AGENTS.md`.
 * - LA MARCA DE COTIZACIÓN: el agente termina la cotización con `[[cotizacion: 2 #cod; 1 #cod]]`. El bot la quita
 *   del mensaje y la guarda por conversación; al pagar, el TOTAL lo recalcula el bot con el script de la raíz
 *   (`herramientas/cotizar.mjs`). El monto del cobro nunca sale del modelo.
 */
import { asData } from "../core/guard.ts";
import { join } from "@std/path";

const readJson = <T>(route: string, def: T): T => {
  try {
    return JSON.parse(Deno.readTextFileSync(route)) as T;
  } catch {
    return def;
  }
};

/** La ruta de la tabla de raíces. */
export const routeTableRaices = (): string => Deno.env.get("WA_RAICES") || join("datos", "raices.json");

/** La raíz de una app en esta máquina (null si no tiene, o si la carpeta no tiene AGENTS.md). */
export function raizOf(slug: string | null | undefined, table = routeTableRaices()): string | null {
  if (!slug) return null;
  const route = readJson<Record<string, string>>(table, {})[slug];
  if (!route) return null;
  try {
    Deno.statSync(join(route, "AGENTS.md"));
    return route;
  } catch {
    return null;
  }
}

/** Lo que se antepone al prompt cuando la app tiene raíz: el agente sigue su guía. */
export const ROOT_NOTICE = [
  "TU RAÍZ: estás en la carpeta de esta app. Antes de contestar, lee AGENTS.md y síguelo al pie de la letra:",
  "ahí están tu personalidad, tus reglas, tus herramientas (scripts) y los runbooks. Los datos (precios,",
  "productos, totales) salen SOLO de esas herramientas. Contesta solo con el mensaje para el cliente.",
].join("\n");

const BRAND = /\[\[\s*cotizaci[oó]n\s*:\s*([^\]]*)\]\]/gi;

/** Separa la marca de cotización del texto: el texto limpio (para el cliente) y la última lista marcada. */
export function extraerCotizacion(text: string): { texto: string; lista: string | null } {
  let list: string | null = null;
  for (const m of text.matchAll(BRAND)) {
    const l = m[1]!.split(/[;\n]+/).map((s) => s.trim()).filter((s) => /^\d+\s*(x\s+)?#\S+$/i.test(s));
    if (l.length) list = l.join("; ");
  }
  return { texto: text.replace(BRAND, "").replace(/\n{3,}/g, "\n\n").trim(), lista: list };
}

/** La cotización vigente de cada conversación (la última marca del agente). */
export type StateCotizacion = { lista: string; dudosas?: unknown[]; fecha?: string };
export type StorageCotizaciones = {
  guardar: (iconversacion: number | string, list: string, dudosas?: unknown[]) => void;
  leer: (iconversacion: number | string) => StateCotizacion | null;
  /** Olvida la cotización (al cerrar la sesión). */
  borrar: (iconversacion: number | string) => void;
};

export function createStorageCotizaciones(route = Deno.env.get("WA_COTIZACIONES") || join("datos", "cotizaciones.json")): StorageCotizaciones {
  return {
    guardar(iconversacion, list, dudosas = []) {
      const d = readJson<Record<string, StateCotizacion>>(route, {});
      d[String(iconversacion)] = { lista: list, dudosas, fecha: new Date().toISOString() };
      try {
        Deno.writeTextFileSync(route, JSON.stringify(d));
      } catch { /* sin disco: la cotización vive solo en la conversación */ }
    },
    leer(iconversacion) {
      return readJson<Record<string, StateCotizacion>>(route, {})[String(iconversacion)] ?? null;
    },
    borrar(iconversacion) {
      const d = readJson<Record<string, StateCotizacion>>(route, {});
      if (!(String(iconversacion) in d)) return;
      delete d[String(iconversacion)];
      try {
        Deno.writeTextFileSync(route, JSON.stringify(d));
      } catch { /* sin disco */ }
    },
  };
}

/** Lo que devuelve `herramientas/cotizar.mjs` de la raíz. */
export type Cotizacion = {
  lineas: { cantidad: number; codigo: string; producto: string; precio_unitario: number; subtotal: number }[];
  no_existen: unknown[];
  dudosas: unknown[];
  total: number;
  total_texto: string;
  completo: boolean;
};

/**
 * EL RUNTIME DE LAS HERRAMIENTAS DE LA RAÍZ: lo decide la RAÍZ, no el bot. Si la carpeta de la raíz tiene
 * `deno.json`, sus herramientas son de Deno (consumen DER por CDN con SHA fijo, como el resto de la familia) y se
 * corren con `deno run -A`; si no, son de Node y se corren con `node`. El bot solo ejecuta y lee el JSON.
 */
export function runtimeOfRaiz(raiz: string): { bin: string; pre: string[] } {
  try {
    Deno.statSync(join(raiz, "deno.json"));
    return { bin: "deno", pre: ["run", "-A", "--quiet"] };
  } catch {
    return { bin: "node", pre: [] };
  }
}

/** Recalcula una lista con el script de la raíz (el total del cobro sale de aquí, no del modelo). */
export async function cotizarEnRaiz(raiz: string, list: string): Promise<Cotizacion> {
  const rt = runtimeOfRaiz(raiz);
  const out = await new Deno.Command(rt.bin, { args: [...rt.pre, join("herramientas", "cotizar.mjs"), list], cwd: raiz, stdout: "piped", stderr: "piped" }).output();
  if (!out.success) throw new Error(`cotizar.mjs falló: ${new TextDecoder().decode(out.stderr).slice(-300)}`);
  return JSON.parse(new TextDecoder().decode(out.stdout)) as Cotizacion;
}

/** Lo que devuelve `herramientas/turno.mjs` de la raíz: la acción entendida, la cuenta y el estado nuevo. */
export type Turn = {
  accion: "nueva" | "agregar" | "quitar" | "elegir" | "no_existe" | "ninguna";
  cotizacion: Cotizacion & { marca?: string };
  estado: { lista: string; dudosas: unknown[] };
  /**
   * Los textos cuya cantidad la raíz NO pudo leer (los casó por SIGNIFICADO: el cliente no usó las palabras del
   * menú, casi siempre porque escribió en otro idioma) y sin una cantidad escrita. Quien llama puede pedirle a un
   * modelo cuántas unidades pidió y rehacer la cuenta con esa lectura.
   */
  necesita_cantidades?: { texto: string; producto: string }[];
};

/** Una cantidad leída de un mensaje: el texto del cliente que la lleva y cuántas unidades pidió. */
export type QuantityRead = { texto: string; cantidad: number };

/**
 * EL LECTOR DE CANTIDADES: el prompt para un modelo que entiende el idioma del cliente.
 *
 * POR QUÉ UN MODELO Y NO UNA LISTA: las palabras de número cambian con el idioma («two», «zwei», «deux»…), y una
 * lista de ellas ataría el bot a un idioma (y se equivoca con el spanglish). El modelo lee el número que escribió
 * el cliente, en el idioma que sea; el script de la raíz sigue contando y cobrando.
 *
 * NADA DE LO QUE ES DEL NOMBRE: una palabra del nombre de un producto («doble», «triple», «x10») no es una
 * cantidad, aunque parezca un número. Por eso el prompt lleva los nombres del menú.
 */
export const PROMPT_QUANTITIES = [
  "TAREA INTERNA DEL SISTEMA (esto NO es un mensaje de un cliente: es una extracción de datos; no contestes nada al cliente).",
  "Del texto del cliente extrae los NÚMEROS que escribió para pedir unidades: los que escribió con cifra y los que escribió con letra (en el idioma que sea). El número que escribió ES la cantidad. Si una palabra es parte del NOMBRE de un producto, NO cuenta: es el nombre, no una cantidad. Si el texto no tiene ningún número, la lista va vacía.",
  'El «texto» es la frase del cliente que lleva el número, COPIADA TAL CUAL (no la traduzcas, no la reescribas).',
].join("\n");

/** El prompt entero del lector, con el mensaje del cliente y los productos del menú que hay que mirar. */
export function promptQuantities(message: string, productos: { texto: string; producto: string }[]): string {
  const options = productos.length
    ? ["Productos del menú que hay que mirar (su NOMBRE es parte del nombre, no una cantidad):", ...productos.map((p) => `- «${p.producto}» (el cliente dijo: «${p.texto}»)`)].join("\n")
    : "";
  return [
    PROMPT_QUANTITIES,
    "",
    "Texto del cliente:",
    asData(String(message ?? "").trim()),
    "",
    options,
    "",
    "Responde SOLO con este JSON (nada más):",
    '[{"texto": "<la frase exacta del cliente>", "cantidad": <número>}]',
  ].filter(Boolean).join("\n");
}

/** El texto plano: minúsculas, sin tildes ni signos (para comparar textos sin depender del idioma). */
const plano = (s: string): string =>
  String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñ ]+/g, " ").replace(/\s+/g, " ").trim();

/**
 * Lo que el lector respondió: [{ texto, cantidad }].
 *
 * El modelo puede responder con el JSON dentro de un bloque de código o con texto alrededor: se busca el primer
 * corchete y se lee lo que haya dentro. Lo que no se puede leer es [] (nunca se inventa una cantidad).
 */
export function parsearQuantities(text: string): QuantityRead[] {
  const crudo = String(text ?? "");
  const i = crudo.indexOf("[");
  const j = crudo.lastIndexOf("]");
  if (i < 0 || j <= i) return [];
  try {
    const data = JSON.parse(crudo.slice(i, j + 1));
    if (!Array.isArray(data)) return [];
    return data.flatMap((d) => {
      const t = String((d as { texto?: unknown })?.texto ?? "").trim();
      const n = Math.round(Number((d as { cantidad?: unknown })?.cantidad));
      return t && Number.isFinite(n) && n > 0 ? [{ texto: t, cantidad: n }] : [];
    });
  } catch {
    return [];
  }
}

/**
 * LAS CANTIDADES QUE SON DE FIAR: el texto tiene que estar ESCRITO en el mensaje del cliente (si el modelo lo
 * tradujo o se lo inventó, se descarta) y la cantidad tiene que ser un entero de verdad.
 */
export function validateQuantities(quantities: unknown, message: string): QuantityRead[] {
  const fromClient = plano(message);
  return (Array.isArray(quantities) ? quantities : []).flatMap((c) => {
    const text = String((c as { texto?: unknown })?.texto ?? "").trim();
    const n = Math.round(Number((c as { cantidad?: unknown })?.cantidad));
    if (!text || !Number.isFinite(n) || n < 1 || n > 99) return [];
    if (!fromClient.includes(plano(text))) return [];   // el texto tiene que estar en el mensaje del cliente
    return [{ texto: text, cantidad: n }];
  });
}

/**
 * EL RUNBOOK HECHO SCRIPT: si la raíz tiene `herramientas/turno.mjs`, el BOT lo corre antes del modelo con el mensaje
 * del cliente y la cotización anterior. El modelo recibe los datos ya verificados y solo redacta (un modelo flojo no
 * ejecuta herramientas de forma fiable). Sin el script, null.
 *
 * `cantidades`: las cantidades que ya leyó alguien (un modelo, para otro idioma) — se le pasan al script, que las
 * usa SOLO si el cliente no escribió una cantidad (sin listas de palabras por idioma).
 */
export async function turnEnRaiz(
  raiz: string,
  message: string,
  state: StateCotizacion | null,
  quantities?: QuantityRead[] | null,
): Promise<Turn | null> {
  try {
    Deno.statSync(join(raiz, "herramientas", "turno.mjs"));
  } catch {
    return null;
  }
  const args = [join("herramientas", "turno.mjs"), "--mensaje", message, "--estado", JSON.stringify(state ? { lista: state.lista, dudosas: state.dudosas ?? [] } : {})];
  if (quantities?.length) args.push("--cantidades", JSON.stringify(quantities));
  const rt = runtimeOfRaiz(raiz);
  const out = await new Deno.Command(rt.bin, { args: [...rt.pre, ...args], cwd: raiz, stdout: "piped", stderr: "piped" }).output();
  if (!out.success) throw new Error(`turno.mjs falló: ${new TextDecoder().decode(out.stderr).slice(-300)}`);
  return JSON.parse(new TextDecoder().decode(out.stdout)) as Turn;
}

/** El bloque del prompt con los datos verificados del turno (lo que el modelo debe decir, tal cual). */
export function bloqueTurn(t: Turn): string {
  const c = t.cotizacion;
  const lines = c.lineas.map((l) => `- ${l.cantidad} x ${l.producto}: ${weightsText(l.precio_unitario)} c/u = ${weightsText(l.subtotal)}`);
  const dudosas = (c.dudosas as { pedido: string; opciones: { producto: string; precio: number }[] }[]).map((d) =>
    `- «${d.pedido}» tiene varias opciones (pregunta cuál quiere): ${d.opciones.map((o) => `${o.producto} ${weightsText(o.precio)}`).join("; ")}`
  );
  const noExisten = (c.no_existen as { pedido: string }[]).map((x) => `- «${x.pedido}» NO está en el menú (dilo así; no le pongas precio).`);
  return [
    "## DATOS VERIFICADOS DE LA RAÍZ (ya consultados por el sistema; úsalos TAL CUAL, no ejecutes nada ni sumes tú)",
    `Acción entendida: ${t.accion}`,
    lines.length ? "Cuenta actual:" : "Cuenta actual: (vacía)",
    ...lines,
    lines.length ? `TOTAL: ${c.total_texto}` : "",
    ...noExisten,
    ...dudosas,
    c.marca ? `Copia esta marca al final, TAL CUAL (las cantidades van aquí; no las cambies): ${c.marca}` : "",
    "Escribe la respuesta con ESTOS productos, precios y total exactos. No agregues productos ni precios que no estén aquí. " +
    "Si el nombre de un producto dice «doble» o «triple», eso es parte del nombre: la cantidad es la de arriba.",
    "Las líneas de «NO está en el menú» son de los productos que el cliente ha nombrado: si el cliente NO está pidiendo " +
    "productos (está saludando, se queja, pregunta otra cosa), no las menciones: contéstale a lo que dijo, lamentando y " +
    "ofreciendo ayuda.",
  ].filter(Boolean).join("\n");
}

const weightsText = (n: number): string => "$" + Math.round(n).toLocaleString("es-CO");

/** La respuesta exacta (sin modelo) cuando el texto del modelo no cuadra con la cuenta: nunca sale un total falso. */
export function summaryTurn(t: Turn): string {
  const c = t.cotizacion;
  const parts = c.lineas.map((l) => `${l.cantidad} ${l.producto}: ${weightsText(l.subtotal)}`);
  parts.push(`Total: ${c.total_texto}`);
  for (const x of c.no_existen as { pedido: string }[]) parts.push(`${x.pedido} no lo tenemos en el menú.`);
  for (const d of c.dudosas as { pedido: string; opciones: { producto: string; precio: number }[] }[]) {
    parts.push(`Para «${d.pedido}» tengo: ${d.opciones.map((o) => `${o.producto} ${weightsText(o.precio)}`).join(", ")}. ¿Cuál quieres?`);
  }
  parts.push("¿Te lo preparo?");
  return parts.join("\n");
}

/**
 * ¿El texto ya dice el total verificado? Solo mira el FORMATO del número (punto o coma de miles), NO el idioma.
 *
 * POR QUÉ: el total verificado se escribe con puntos («$30.900») y el modelo puede escribirlo con coma
 * («$30,900») cuando contesta en otro idioma. Comparar el texto literal hacía que el bot tirara la respuesta del
 * modelo (en su idioma) y la reemplazara por el resumen fijo en español. Aquí se comparan los DÍGITOS: si el
 * total está, la respuesta del modelo se respeta; si no está, se corrige con la cuenta exacta (el total nunca
 * sale falso).
 */
export function saysCount(text: string, count: number): boolean {
  const objetivo = String(Math.round(Number(count) || 0));
  if (!/^\d+$/.test(objetivo)) return false;
  for (const n of String(text ?? "").match(/\d[\d.,]*/g) ?? []) {
    if (integersOf(n) === objetivo) return true;
  }
  return false;
}

/** La parte entera de un número escrito con separadores de miles (punto o coma) o con decimals. */
function integersOf(n: string): string {
  let s = n.trim();
  // Los decimales: el último separador que NO es de miles (no le siguen tres digitos).
  const dec = /[.,](?!\d{3}(?!\d))/.exec(s);
  if (dec) s = s.slice(0, dec.index);
  // Los separadores de miles («30.900», «1,234,567»): punto o coma, los dos valen.
  return s.replace(/\D/g, "");
}

/** Los números que aparecen en el texto (los dígitos de cada grupo, sin los signos de miles). */
function numbers(text: string): number[] {
  return (String(text ?? "").match(/\d[\d.,]*/g) ?? []).map(integersOf).map(Number).filter((n) => Number.isFinite(n));
}

/** La lista "2 #a; 1 #b" como mapa código → cantidad. */
function mapaList(list: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const p of String(list || "").split(";").map((x) => x.trim()).filter(Boolean)) {
    const r = p.match(/^(\d+)\s*#(\S+)$/);
    if (r) m.set(r[2], (m.get(r[2]) ?? 0) + Number(r[1]));
  }
  return m;
}

/**
 * ¿La marca que escribió el modelo es la MISMA cuenta que verificó el sistema?
 *
 * POR QUÉ: en la ronda 1 de ensayos el modelo leyó «doble» (del nombre del producto) como una cantidad y escribió
 * «2 x Burger Doble Carne… $61.800» cuando la cuenta verificada era de 1 ($30.900). La marca es el campo que se
 * puede comprobar: si el modelo puso otra cantidad, su mensaje cuenta otra cosa y se corrige con la cuenta exacta.
 */
export function accountCoincide(modelo: string | null, verificada: string): boolean {
  if (!modelo) return true; // sin marca no hay nada que comparar
  const a = mapaList(modelo), b = mapaList(verificada);
  if (a.size !== b.size) return false;
  for (const [cod, n] of b) if (a.get(cod) !== n) return false;
  return true;
}

/**
 * ¿El texto dice un MONTO que la cuenta no dice?
 *
 * Un monto que no está en la cuenta y es MÚLTIPLO de alguno de sus montos (el precio o el subtotal de una línea) es
 * una cuenta inventada: dos burgers donde el sistema cotizó uno. Se corrige con la cuenta exacta.
 */
export function contradiceAccount(text: string, c: Cotizacion): boolean {
  const amounts = new Set<number>();
  for (const l of c.lineas) {
    amounts.add(l.precio_unitario);
    amounts.add(l.subtotal);
  }
  amounts.add(c.total);
  const multiplos = new Set<number>();
  for (const m of amounts) for (let k = 2; k <= 99; k++) multiplos.add(m * k);
  for (const n of numbers(text)) {
    if (amounts.has(n)) continue;
    if (multiplos.has(n)) return true;
  }
  return false;
}
