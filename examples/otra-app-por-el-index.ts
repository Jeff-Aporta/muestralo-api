#!/usr/bin/env -S deno run -A
/**
 * examples/otra-app-por-el-index.ts — EJEMPLO REAL: otra app usa SOLO el index.
 *
 * Qué demuestra (y por qué existe):
 *
 * 1. Una app arranca su API con el init de la base (`construirApi`), con su plugin propio y con un transversal.
 * 2. Otra app (la que habla con esta) toma SOLO el punto de acceso único (`src/index.ts`), pide las definiciones
 *    (tipos, esquemas y controllers, de una vez) y hace sus acciones **por los controllers de DER**.
 * 3. En ningún momento se escribe SQL ni se toca la base de datos: la base no se expone.
 *
 * ```bash
 * deno task ejemplo
 * ```
 */

import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import { autoincrement, listar, pk } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import { sqliteDatabase } from "@Jeff-Aporta/DER/src/02-controllers/server/sqlite.ts";
import { construirApi, definiciones, validarArchivoApp } from "../src/index.ts";
import type { ExtensionApp } from "../src/index.ts";

/** La base de datos de la app de ejemplo (en memoria: el ejemplo no deja rastro). */
const db = sqliteDatabase(":memory:");

/** El plugin de la PROPIA APP (lo crea la app y lo registra en su extensión). */
const pluginTienda = createServer({
  name: "tienda",
  entities: {
    producto: {
      name: "tienda.producto",
      singular: "producto",
      plural: "productos",
      table: "tienda_productos",
      exposed: true,
      administrable: true,
      schema: {
        columns: {
          id: { type: "int", pk, autoincrement },
          nombre: { type: "string", length: 80, nullable: false, listar },
          precio: { type: "int", nullable: false },
        },
      },
    },
  },
} as never, { db, env: {} });

/** La extensión de la app de ejemplo: su plugin y el transversal que necesita. */
const extension: ExtensionApp = {
  transversales: ["whatsapp"],
  plugins: [pluginTienda],
};

/** La app arranca (como `main.ts`, pero sin servir por HTTP). */
const base = await Deno.makeTempDir({ prefix: "muestralo-api-ejemplo-" });
const api = await construirApi({
  config: validarArchivoApp({ nombre: "Tienda de ejemplo", prefijo: "tienda", root: "./root" }),
  extension,
  base,
  db,
  env: { JWT_SECRET: "secreto-de-ejemplo-que-no-sirve-para-nada-12345" },
});
await api.seed();

// ------------------------------------------------------------------------------------- OTRA APP: solo el index

/** La otra app pide las definiciones: tipos, esquemas y controllers, de una vez. */
const { controllers, defs, catalogo } = definiciones({ plugins: api.plugins });

/** Y hace su acción por los controllers de DER (sin SQL, sin base de datos). */
const productos = controllers["tienda"]?.["producto"];
if (!productos) throw new Error("el plugin de la app no está montado");
await productos.post({ nombre: "Pan de tienda", precio: 2500 });
await productos.post({ nombre: "Leche de tienda", precio: 1800 });
const listado = await productos.list();

console.log(JSON.stringify({
  plugins: Object.keys(api.plugins),
  definiciones: Object.keys(defs),
  sistemas: catalogo.sistemas.map((s) => s.clave),
  productos: listado.map((p) => (p as { nombre: string; precio: number }).nombre),
}, null, 2));

/** Se limpia la carpeta temporal del ejemplo (no deja rastro). */
await Deno.remove(base, { recursive: true });
