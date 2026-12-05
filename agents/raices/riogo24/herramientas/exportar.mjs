// exportar.mjs — trae el catálogo de la app desde api-crm y lo deja en datos/catalogo.sqlite (la raíz del agente).
// Lo corre el bot (o el despliegue), NUNCA el agente: el agente no ve la API, solo la base que queda aquí.
//
//   deno run -A herramientas/exportar.mjs [URL_API] [IAPP]
//   por defecto: $WA_CRM_API (o http://127.0.0.1:8431/api) e iapp riogo24.
// ESTE ES EL CAMINO DE ESCRITURA (trae el catálogo de la API y deja la copia local): aquí la base se crea con
// `node:sqlite` a propósito, porque DER no siembra este esquema (es una copia del catálogo de la API, no el de la app).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), '..');
const api = (process.argv[2] || process.env.WA_CRM_API || 'http://127.0.0.1:8431/api').replace(/\/$/, '');
const iapp = process.argv[3] || 'riogo24';
const cab = { 'x-app': iapp, ...(process.env.WA_CRM_TOKEN ? { authorization: `Bearer ${process.env.WA_CRM_TOKEN}` } : {}) };
const pedir = async (ruta) => {
  const r = await fetch(api + ruta, { headers: cab, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${ruta} -> ${r.status}`);
  return r.json();
};

// El catálogo viene paginado (20 por página): se recorre entero.
const items = [];
for (let p = 1; p < 200; p++) {
  const j = await pedir(`/catalogo/items?pagina=${p}`);
  const lote = j.items ?? [];
  items.push(...lote);
  if (!lote.length || (j.total && items.length >= j.total)) break;
}
const categorias = (await pedir('/catalogo/categorias').catch(() => [])) ?? [];

mkdirSync(join(RAIZ, 'datos'), { recursive: true });
const destino = join(RAIZ, 'datos', 'catalogo.sqlite');
const tmp = destino + '.tmp';
rmSync(tmp, { force: true });
const db = new DatabaseSync(tmp);
db.exec(`
  CREATE TABLE categorias (icategoria TEXT PRIMARY KEY, nombre TEXT, orden INTEGER);
  CREATE TABLE productos (codigo TEXT PRIMARY KEY, iitem TEXT, nombre TEXT, descripcion TEXT, categoria TEXT,
                          precio INTEGER, activo INTEGER, destacado INTEGER, envio INTEGER);
  CREATE TABLE promociones (id INTEGER PRIMARY KEY, titulo TEXT, detalle TEXT, desde TEXT, hasta TEXT);
  CREATE TABLE meta (clave TEXT PRIMARY KEY, valor TEXT);`);
const ic = db.prepare('INSERT OR REPLACE INTO categorias VALUES (?,?,?)');
for (const c of Array.isArray(categorias) ? categorias : categorias.items ?? []) ic.run(c.icategoria, c.nombre, c.orden ?? null);
const ip = db.prepare('INSERT OR REPLACE INTO productos VALUES (?,?,?,?,?,?,?,?,?)');
for (const i of items) {
  ip.run(String(i.codigo ?? i.iitem), i.iitem, String(i.nombre).replace(/\s+/g, ' ').trim(), i.descripcion ?? '', i.icategoria ?? '',
    Math.round(Number(i.precio) || 0), i.bactivo === false ? 0 : 1, i.bdestacado ? 1 : 0, Number(i.jextras?.envioCOP) || null);
}
const im = db.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)');
im.run('iapp', iapp);
im.run('exportado', new Date().toISOString());
im.run('moneda', 'COP');
db.close();
renameSync(tmp, destino);
console.log(JSON.stringify({ ok: true, productos: items.length, categorias: (Array.isArray(categorias) ? categorias : []).length, destino }));
