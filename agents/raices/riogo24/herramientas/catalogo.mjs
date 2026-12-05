// catalogo.mjs — LA CAPA DER DE LA RAÍZ: el catálogo del menú, leído con un CONTROLADOR DER de solo lectura.
//
// El catálogo es una COPIA local (datos/catalogo.sqlite) que deja `exportar.mjs` desde la API de la app. La raíz no
// ve la API: solo ve esta base. Antes se leía a mano con `node:sqlite` (SQL crudo); ahora se lee con el controlador
// de DER: las entidades (`productos`, `categorias`) se DECLARAN aquí y las filas salen como POJOs, con la relación
// `cat` ya resuelta.
//
// DER se consume por CDN con el SHA fijo (deno.json), igual que el resto de la familia: el pin está en un solo sitio
// y este fichero no lo repite.
//
// SOLO LECTURA: la base se abre con `readOnly: true` y el adaptador de DER (`nodeSqliteAdapter`) no escribe nada.
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineEntity, defineSchema } from '@Jeff-Aporta/DER/index.ts';
import { listar, pk } from '@Jeff-Aporta/DER/src/00-common/banderas.ts';
import { ServerController, nodeSqliteAdapter, sqliteDatabase } from '@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts';

/** La carpeta de la raíz (la que tiene AGENTS.md). */
export const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');

/** El producto del menú: las columnas de `productos` y su relación con la categoría. */
const ProductoEntity = defineEntity({
  schema: defineSchema({
    columns: {
      codigo: { type: 'string', length: 40, pk, listar },
      iitem: { type: 'string', length: 40 },
      nombre: { type: 'string', length: 200, listar },
      descripcion: { type: 'string', listar },
      categoria: { type: 'string', length: 60, listar },
      precio: { type: 'int', listar },
      activo: { type: 'bool', listar },
      destacado: { type: 'bool' },
      envio: { type: 'int' },
    },
    // La columna `categoria` de `productos` es el código de la categoría (`categorias.icategoria`).
    relations: { cat: { kind: 'one', target: 'categoria', on: { categoria: 'icategoria' } } },
  }),
  singular: 'producto',
  plural: 'productos',
});

/** La categoría del menú: las columnas de `categorias`. */
const CategoriaEntity = defineEntity({
  schema: defineSchema({
    columns: {
      icategoria: { type: 'string', length: 60, pk, listar },
      nombre: { type: 'string', length: 200, listar },
      orden: { type: 'int', listar },
    },
  }),
  singular: 'categoria',
  plural: 'categorias',
});

/** El catálogo abierto: la conexión DER y sus dos controladores. */
export function abrir() {
  const ruta = join(RAIZ, 'datos', 'catalogo.sqlite');
  // `readOnly: true`: la raíz SOLO lee el catálogo (lo escribe `exportar.mjs` desde la API).
  const db = sqliteDatabase(nodeSqliteAdapter(new DatabaseSync(ruta, { readOnly: true })));
  return {
    db,
    productos: new ServerController(ProductoEntity, { db }),
    categorias: new ServerController(CategoriaEntity, { db }),
  };
}

// Las filas del catálogo no cambian mientras corre el proceso: se leen una vez y se cachean.
let cacheProductos = null;
let cacheCategorias = null;

/** Los productos ACTIVOS del menú, con su categoría ya resuelta (`cat`). */
export async function productosActivos(cat) {
  if (!cacheProductos) {
    cacheProductos = await cat.productos.query({
      where: { activo: true },
      include: { cat: true },
      pageSize: cat.productos.entity.maxPageSize,
    });
  }
  return cacheProductos;
}

/** Las categorías del menú, en el orden del menú. */
export async function categoriasDelMenu(cat) {
  if (!cacheCategorias) {
    cacheCategorias = await cat.categorias.query({ orderBy: ['orden'], pageSize: cat.categorias.entity.maxPageSize });
  }
  return cacheCategorias;
}

/** Un producto por su código (null si no está activo en el menú). */
export async function productoPorCodigo(cat, codigo) {
  const filas = await cat.productos.query({ where: { codigo: String(codigo), activo: true }, pageSize: 1 });
  return filas[0] ?? null;
}
