// turno.mjs — EL RUNBOOK DE COTIZAR, hecho script: lo corre el BOT antes de llamar al modelo, con el mensaje del
// cliente y el estado de la cotización anterior. Así el modelo no tiene que ejecutar nada ni sumar: recibe los datos
// ya verificados y solo redacta.
//
//   deno run -A herramientas/turno.mjs --mensaje "2 hamburguesas doble y una coca" [--estado '<json del turno anterior>']
//   [--cantidades '<json: [{"texto":"two burgers","cantidad":2}]>']
//
// Entiende: cotización NUEVA, AGREGAR, QUITAR y ELEGIR entre opciones que quedaron dudosas («la burger doble carne»).
// LA ACCIÓN se decide por INTENCIÓN, en cualquier idioma: el clasificador local (tarea `carrito`, 127.0.0.1:8087; en el
// VPS lo corre el bot, que sí lo alcanza). Sin clasificador: nunca se quita nada y lo nombrado se suma si ya hay cuenta.
// Devuelve JSON: { accion, cotizacion, estado } — `estado` es lo que el bot guarda para el siguiente turno.
import { abrir, candidatos, numeroEnElNombre, plano, productoPorSignificado, siguienteCantidad } from './comun.mjs';
import { cotizar } from './cotizar.mjs';

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] ?? '' : ''; };
const mensaje = opt('--mensaje');
let previo = { lista: '', dudosas: [] };
try { previo = { ...previo, ...JSON.parse(opt('--estado') || '{}') }; } catch { /* sin estado */ }
// Las cantidades que YA leyó quien llama (el bot, con un modelo que entiende el idioma del cliente):
// [{"texto": "two burgers", "cantidad": 2}]. Así ninguna cantidad depende de una lista de palabras por idioma.
let cantidadesLlamada = [];
try { cantidadesLlamada = JSON.parse(opt('--cantidades') || '[]'); } catch { cantidadesLlamada = []; }

const cat = abrir();
// Normalizado SIN perder las comas (separan productos).
const t = String(mensaje).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9ñ,;\n ]+/g, ' ').replace(/[ \t]+/g, ' ').trim();

/** La intención sobre la cuenta (nueva | agregar | quitar), por el clasificador local; `null` si no está. */
async function intencionCarrito(texto) {
  try {
    const r = await fetch(process.env.CLASIF_URL || 'http://127.0.0.1:8087/clasificar', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tarea: 'carrito', texto, etiquetas: ['nueva', 'agregar', 'quitar'] }),
      signal: AbortSignal.timeout(1500),
    });
    const j = await r.json();
    return ['nueva', 'agregar', 'quitar'].includes(j?.etiqueta) ? j.etiqueta : null;
  } catch {
    return null;
  }
}
const intencion = String(mensaje).trim() ? await intencionCarrito(String(mensaje)) : null;
// Palabras de la frase que no son producto (se quitan antes de BUSCAR en el catálogo, que está en español). No deciden
// ninguna acción: la acción la decide el clasificador.
const RUIDO = /\b(hola|buenas|buenos|dias|tardes|noches|por favor|porfa|gracias|cuanto|cuantos|cuesta|cuestan|vale|valen|sale|salen|me|precio|precios|de|del|la|el|los|las|quiero|quisiera|queria|regalame|dame|mandame|dar|para|llevar|pedir|pedido|quita|quitale|quitame|saca|sacale|elimina|eliminale|borra|borrale|sin|ya|no|cancela|cancelale|agrega|agregale|agregame|anade|anadele|suma|sumale|tambien|ademas|ponle|ponme|mejor|entonces|solo|nada|mas|todo|eso|esa|ese|seria|serian|y|e|o|a|al|lo|le|te|si|que|cual|cuales|tienen|hay|total|con|normal|normales|sencilla|sencillo|unas|unos|porfavor|listo|bueno|vale|ok)\b/g;

/**
 * ¿El texto que dio quien pasa las cantidades está DENTRO del texto del segmento?
 *
 * SOLO en un sentido (el del segmento): si el texto que dio es más largo que el segmento, no cuenta. Si no, un
 * pedido entero («quiero dos hamburguesas y una coca») se leería como la cantidad de cada producto.
 */
const casaTexto = (segmento, texto) => {
  const x = plano(segmento), y = plano(texto);
  return y.length > 0 && x.includes(y);
};

/**
 * Los productos que nombra el mensaje: [{ cantidad, texto, de }].
 *
 * LA CANTIDAD es la que el cliente escribió DE EXPLÍCITO, o nada (1): nunca sale de una palabra del nombre del
 * producto ni de un número que es parte de ese nombre («3 l manzana» → el producto es «Manzana 3 L»: el 3 no
 * cuenta unidades). Para eso el catálogo dice si ese número es del nombre.
 *
 * `de`: de dónde salió la cantidad ('escrita' si la escribió el cliente, 'lectura' si la pasó quien llama con
 * --cantidades, null si no dijo ninguna).
 */
async function segmentos(texto, cat) {
  const partes = texto.split(/,|;|\n|\s+y\s+|\s+e\s+|\s+o\s+|\s+u\s+|\s+mas\s+|\s+con\s+/).map((s) => s.trim()).filter(Boolean);
  // El controlador DER es asíncrono: cada segmento busca sus candidatos por su cuenta.
  const salida = await Promise.all(partes.map(async (s) => {
    let cantidad = null;
    let de = null;                // de dónde salió la cantidad (null = no dijo ninguna)
    let textoLectura = '';        // el texto que dio quien pasó la cantidad ('lectura')
    // Primero el ruido («hola, cuánto me salen…»): así la cantidad queda al principio.
    const entero = ` ${s} `.replace(RUIDO, ' ').replace(/\s+/g, ' ').trim();
    let resto = entero;
    for (;;) {
      const q = siguienteCantidad(resto);
      if (!q) break;
      const cs = q.resto.length > 2 ? (await candidatos(cat, q.resto, 5)) : [];
      if (!cs.length) { resto = q.resto; continue; }       // ese número no era de un producto: el siguiente
      // El número es del NOMBRE de alguno de los productos que nombra el resto («3 l manzana» → «Manzana 3 L»):
      // entonces no cuenta unidades. Si no, es la cantidad que escribió el cliente.
      if (!cs.some((c) => numeroEnElNombre(c.nombre, q.token, q.resto))) { cantidad = q.n; resto = q.resto; de = 'escrita'; }
      break;
    }
    if (cantidad === null) {
      resto = entero;                                      // sin cantidad válida, el texto se queda entero
      // Si quien llama ya la leyó (otro idioma), esa manda: no hay listas de palabras por idioma.
      const dada = cantidadesLlamada.find((q) => casaTexto(resto, q?.texto ?? ''));
      const n = Math.round(Number(dada?.cantidad));
      if (dada && Number.isFinite(n) && n > 0) { cantidad = n; de = 'lectura'; textoLectura = dada.texto ?? ''; }
    }
    return { cantidad, de, texto: resto.replace(/\s+/g, ' ').trim(), texto_lectura: textoLectura };
  }));
  return salida.filter((s) => s.texto.length > 2);
}

/** La lista "2 #a; 1 #b" como mapa código → cantidad. */
const mapa = (lista) => {
  const m = new Map();
  for (const p of String(lista || '').split(';').map((x) => x.trim()).filter(Boolean)) {
    const r = p.match(/^(\d+)\s*#(\S+)$/);
    if (r) m.set(r[2], (m.get(r[2]) ?? 0) + Number(r[1]));
  }
  return m;
};
const lista = (m) => [...m].filter(([, n]) => n > 0).map(([c, n]) => `${n} #${c}`).join('; ');

/**
 * Las dudas repetidas se juntan (el mismo pedido): una sola duda con la cantidad sumada. Si no, al elegir entre
 * las opciones el mismo pedido se contaría dos veces.
 */
const juntarDudas = (ds) => {
  const out = [];
  for (const d of ds) {
    const ya = out.find((x) => x.pedido === d.pedido);
    if (ya) ya.cantidad = (ya.cantidad ?? 1) + (d.cantidad ?? 1);
    else out.push({ ...d });
  }
  return out;
};

const segs = await segmentos(t, cat);
let accion = 'ninguna';
let actual = mapa(previo.lista);
let dudosas = juntarDudas(previo.dudosas ?? []);
let noExisten = [];

// Lo que no casa por palabras (otro idioma, otra forma de decirlo) se busca POR SIGNIFICADO. Para QUITAR, solo entre
// lo que ya está en la cuenta.
for (const s of segs) {
  if ((await candidatos(cat, s.texto, 1)).length) continue;
  const p = await productoPorSignificado(cat, s.texto, intencion === 'quitar' ? new Set(actual.keys()) : null);
  if (!p) continue;
  s.leido = s.texto;                 // el texto tal como lo escribió el cliente
  s.texto = p.nombre;                // el producto del menú
  s.por_significado = true;
}

// UNA PALABRA DEL NOMBRE NUNCA ES UNA CANTIDAD («doble», «triple», «x10»): si la cantidad vino de una lectura y esa
// palabra es del nombre del producto, no cuenta unidades.
for (const s of segs) {
  if (s.de !== 'lectura' || !s.texto_lectura) continue;
  const nombre = s.por_significado ? s.texto : ((await candidatos(cat, s.texto, 1))[0]?.nombre ?? '');
  if (plano(nombre).split(' ').filter(Boolean).includes(plano(s.texto_lectura))) {
    s.cantidad = null;
    s.de = null;
  }
}

// 1) ELEGIR: el mensaje escoge una de las opciones que quedaron dudosas.
const elegidas = [];
for (const d of dudosas) {
  const ops = d.opciones ?? [];
  // Los candidatos de cada segmento se calculan UNA vez (el controlador DER es asíncrono) y se reutilizan.
  const candsPorSeg = await Promise.all(segs.map((s) => candidatos(cat, s.texto, 20)));
  const mejor = ops.map((o) => ({ o, p: segs.length ? Math.max(...candsPorSeg.map((cs) => cs.find((c) => c.codigo === o.codigo)?.puntaje ?? 0)) : 0 }))
    .sort((a, b) => b.p - a.p);
  if (mejor[0] && mejor[0].p > 0 && (!mejor[1] || mejor[0].p > mejor[1].p)) elegidas.push({ d, o: mejor[0].o });
}
if (elegidas.length && intencion !== 'quitar') {
  accion = 'elegir';
  for (const { d, o } of elegidas) {
    actual.set(o.codigo, (actual.get(o.codigo) ?? 0) + (d.cantidad || 1));
    dudosas = dudosas.filter((x) => x !== d);
  }
} else if (intencion === 'quitar' && actual.size) {
  // 2) QUITAR: lo nombrado sale de la cotización (o baja de cantidad si se dice cuántos).
  accion = 'quitar';
  for (const s of segs) {
    const cods = new Set((await candidatos(cat, s.texto, 20)).map((c) => c.codigo));
    for (const [cod, n] of actual) {
      if (!cods.has(cod)) continue;
      actual.set(cod, s.cantidad ? Math.max(0, n - s.cantidad) : 0);
      break;
    }
    dudosas = dudosas.filter((d) => !(d.opciones ?? []).some((o) => cods.has(o.codigo)));
  }
} else if (segs.length) {
  // 3) AGREGAR a lo que había, o 4) COTIZACIÓN NUEVA.
  const r = await cotizar(segs.map((s) => `${s.cantidad ?? 1} ${s.texto}`).join('; '), cat);
  // Lo que no casó con nada pero era solo una palabra suelta (ruido), no se reporta como «no existe».
  noExisten = r.no_existen;
  if (!r.lineas.length && !r.dudosas.length) accion = noExisten.length ? 'no_existe' : 'ninguna'; // nunca vacía la cuenta
  else {
    // Nueva solo si no hay cuenta o si el clasificador dice que arranca una nueva; si no, se suma a la que hay.
    accion = actual.size && intencion !== 'nueva' ? 'agregar' : 'nueva';
    if (accion === 'nueva') { actual = new Map(); dudosas = []; }
    for (const l of r.lineas) actual.set(l.codigo, (actual.get(l.codigo) ?? 0) + l.cantidad);
    dudosas = juntarDudas([...dudosas, ...r.dudosas]);
  }
}

const cot = await cotizar(lista(actual) || '', cat);
// LOS TEXTOS CUYA CANTIDAD NO SE PUDO LEER: los que se casaron por SIGNIFICADO (o sea: el cliente no los dijo con
// las palabras del menú, casi siempre porque escribió en otro idioma) y sin una cantidad escrita. Quien llama puede
// pedirle a un modelo las cantidades de esos textos y volver a pasar esta cuenta con --cantidades (sin listas de
// palabras por idioma). Con el precio del catálogo, la cuenta nunca se inventa.
const necesitaCantidades = [...new Map(
  segs.filter((s) => s.por_significado && !s.cantidad && s.leido)
    .map((s) => [s.leido, { texto: s.leido, producto: s.texto }]),
).values()];
const salida = {
  accion,
  cotizacion: {
    lineas: cot.lineas,
    no_existen: noExisten,
    dudosas,
    total: cot.total,
    total_texto: cot.total_texto,
    marca: cot.marca,
  },
  estado: { lista: lista(actual), dudosas },
  necesita_cantidades: necesitaCantidades,
};
console.log(JSON.stringify(salida, null, 1));
