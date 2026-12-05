// buscar.mjs — ¿existe este producto y cuánto vale? También lista una categoría o el menú.
//
//   deno run -A herramientas/buscar.mjs "hamburguesa"        → los productos que casan, con precio y código
//   deno run -A herramientas/buscar.mjs --categorias          → las categorías del menú
//   deno run -A herramientas/buscar.mjs --categoria cervezas  → los productos de una categoría
//
// El catálogo se lee con el CONTROLADOR DER de solo lectura (herramientas/catalogo.mjs).
// Si no sale nada, el producto NO está en el menú: se dice así, nunca se inventa.
import { abrir, candidatos, plano, sinCantidad } from './comun.mjs';
import { categoriasDelMenu, productosActivos } from './catalogo.mjs';

const args = process.argv.slice(2);
const cat = abrir();
if (args[0] === '--categorias') {
  // Las categorías del menú, con cuántos productos activos tiene cada una.
  const categorias = await categoriasDelMenu(cat);
  const productos = await productosActivos(cat);
  const cuenta = new Map();
  for (const p of productos) cuenta.set(p.categoria, (cuenta.get(p.categoria) ?? 0) + 1);
  const r = categorias.map((c) => ({ id: c.icategoria, nombre: c.nombre, productos: cuenta.get(c.icategoria) ?? 0 }));
  console.log(JSON.stringify(r, null, 1));
} else if (args[0] === '--categoria') {
  const q = plano(args.slice(1).join(' ')).replace(/ /g, '-');
  const productos = await productosActivos(cat);
  const r = productos.filter((p) => String(p.categoria).toLowerCase().includes(q.toLowerCase()))
    .map((p) => ({ codigo: p.codigo, nombre: p.nombre, precio: p.precio }))
    .sort((a, b) => a.precio - b.precio);
  console.log(JSON.stringify(r.length ? r : { encontrados: 0, nota: 'Esa categoría no existe. Usa --categorias.' }, null, 1));
} else {
  // La cantidad que escribió el cliente no es parte del producto: «2 hamburguesa doble» busca «hamburguesa doble».
  const texto = args.join(' ');
  const r = (await candidatos(cat, sinCantidad(texto), 8)).map(({ puntaje: _, ...x }) => x);
  console.log(JSON.stringify(r.length ? r : { encontrados: 0, nota: `"${texto}" no está en el menú. No lo ofrezcas ni le pongas precio.` }, null, 1));
}
