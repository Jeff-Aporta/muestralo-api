// cotizar.mjs — la cuenta de un pedido con los precios REALES del catálogo. El agente nunca suma de cabeza.
//
//   deno run -A herramientas/cotizar.mjs "2 hamburguesa doble; 1 coca cola"
//   deno run -A herramientas/cotizar.mjs "2 #100000661; 1 #112300018"     (por código, cuando ya se eligió)
//
// Cada línea: cantidad (opcional, 1 por defecto) + el producto como lo dijo el cliente, o #código.
// Para QUITAR o CAMBIAR algo: se vuelve a correr con la lista completa ya corregida (la cuenta es siempre nueva).
// Devuelve JSON: líneas con precio, las que NO existen, las DUDOSAS (con opciones) y el total de lo confirmado.
import { fileURLToPath } from 'node:url';
import { abrir, candidatos, pesos } from './comun.mjs';
import { productoPorCodigo } from './catalogo.mjs';

/** Cotiza una lista "2 x; 1 #cod" contra el catálogo. */
export async function cotizar(entrada, cat = abrir()) {
  const lineas = [], noExisten = [], dudosas = [];
  for (const crudo of String(entrada).split(/[;\n]+/).map((s) => s.trim()).filter(Boolean)) {
    // La cantidad es la que está escrita al principio. La «x» solo se come si es signo de multiplicar («2 x
    // burgers»); si es parte de una palabra («x10 nuggets», «nuggets x10») se queda con el nombre del producto.
    const m = crudo.match(/^(\d+)\s*(?:[x×]\s+)?(.+)$/i);
    const cantidad = m ? Math.max(1, Number(m[1])) : 1;
    const texto = (m ? m[2] : crudo).trim();
    if (texto.startsWith('#')) {
      const p = await productoPorCodigo(cat, texto.slice(1));
      if (p) lineas.push({ cantidad, codigo: p.codigo, producto: p.nombre, precio_unitario: p.precio, subtotal: p.precio * cantidad });
      else noExisten.push({ pedido: texto, cantidad });
      continue;
    }
    const c = await candidatos(cat, texto);
    if (!c.length) { noExisten.push({ pedido: texto, cantidad }); continue; }
    // Seguro solo si el primero gana claro (o es el único).
    if (c.length === 1 || c[0].puntaje === 100 || c[0].puntaje - c[1].puntaje >= 15) {
      const p = c[0];
      lineas.push({ cantidad, codigo: p.codigo, producto: p.nombre, precio_unitario: p.precio, subtotal: p.precio * cantidad });
    } else {
      dudosas.push({ pedido: texto, cantidad, opciones: c.map((o) => ({ codigo: o.codigo, producto: o.nombre, precio: o.precio })) });
    }
  }
  // Mismas líneas juntas (2 #x + 1 #x = 3 #x).
  const juntas = [];
  for (const l of lineas) {
    const ya = juntas.find((j) => j.codigo === l.codigo);
    if (ya) { ya.cantidad += l.cantidad; ya.subtotal = ya.cantidad * ya.precio_unitario; } else juntas.push({ ...l });
  }
  // Las dudas y lo que no existe, también juntas: el mismo pedido repetido es UNA duda (con la cantidad sumada),
  // no dos. Si no, al elegir entre las opciones se contaría dos veces.
  const unaDuda = (lista) => {
    const out = [];
    for (const d of lista) {
      const ya = out.find((x) => x.pedido === d.pedido);
      if (ya) ya.cantidad = (ya.cantidad ?? 1) + (d.cantidad ?? 1);
      else out.push({ ...d });
    }
    return out;
  };
  const dudas = unaDuda(dudosas);
  const noHay = unaDuda(noExisten);
  const total = juntas.reduce((s, l) => s + l.subtotal, 0);
  return {
    lineas: juntas,
    no_existen: noHay,
    dudosas: dudas,
    total,
    total_texto: pesos(total),
    completo: !noHay.length && !dudas.length,
    marca: juntas.length ? `[[cotizacion: ${juntas.map((l) => `${l.cantidad} #${l.codigo}`).join('; ')}]]` : '',
    nota: 'Precios en COP del catálogo de la app. Total solo de las líneas confirmadas. El envío se cobra aparte si aplica.',
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const entrada = process.argv.slice(2).join(' ').trim();
  if (!entrada) console.log(JSON.stringify({ error: 'uso: deno run -A herramientas/cotizar.mjs "2 producto; 1 otro producto"' }));
  else console.log(JSON.stringify(await cotizar(entrada), null, 1));
}
