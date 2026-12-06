#!/usr/bin/env -S deno run -A
// verificar-errores.ts — LOS ERRORES DE LA APP, POR CONSULTA (SOLO LECTURA).
//
// POR QUE: la tabla de errores (`ops_errores`, la de DER) se llena SOLA (cada fallo ≥ 500 del server deja su fila)
// y NO invoca a nadie: el buzón no es un botón. Quien vigila la CONSULTA. Este script es la consulta más simple:
// abre la base de la app en SOLO LECTURA y dice qué errores hay pendientes.
//
// QUE HACE:
//   - Abre `root/db/app.sqlite` en solo lectura (`readOnly: true`): NO escribe, NO borra, NO cambia el mtime.
//   - Saca los errores PENDIENTES (`estado` ∈ `recibiendo|pendiente|en_proceso`).
//   - Los AGRUPA por `huella` (el mismo fallo no se multiplica: se cuenta en `repeticiones`).
//   - Imprime un JSON por stdout (por defecto; `--json` lo dice igual).
//
// QUE NO HACE (nunca):
//   - No borra filas: borrar es «atendido» y lo hace quien atiende (o la purga de medianoche del plugin).
//   - No invoca a nadie: ni a un admin, ni a un agente. La tabla es un buzón.
//
// USO:
//   deno run -A agents/scripts/verificar-errores.ts
//   deno run -A agents/scripts/verificar-errores.ts --app.sqlite /otra/ruta/app.sqlite
//
// CODIGOS: 0 verde (consultado) · 1 error (no se pudo abrir la base).

import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

/** La raiz de este repo (el script vive en `agents/scripts/`). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** La base de la app por defecto: la de su `root/`. */
const BASE_POR_DEFECTO = join(RAIZ, "root", "db", "app.sqlite");

/** Los argumentos: `--json` (por defecto) y `--app.sqlite <ruta>`. */
function argumentos(argv: string[]) {
  const salida = { json: false, ruta: BASE_POR_DEFECTO, ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") salida.json = true;
    else if (a === "--ayuda" || a === "--help" || a === "-h") salida.ayuda = true;
    else if (a === "--app.sqlite") {
      const valor = argv[i + 1];
      if (!valor || valor.startsWith("--")) throw new Error("--app.sqlite necesita la ruta de la base");
      i++;
      salida.ruta = isAbsolute(valor) ? valor : resolve(Deno.cwd(), valor);
    } else throw new Error(`Opción desconocida: ${a}`);
  }
  return salida;
}

/** Una fila de la tabla, con lo justo (nada de datos de clientes ni de secretos). */
const SQL = `SELECT ierror, titulo, tipo, severidad, estado, ruta, huella, repeticiones, fhcre
  FROM ops_errores
  WHERE estado IN ('recibiendo','pendiente','en_proceso')
  ORDER BY fhcre ASC, ierror ASC`;

/** Agrupa las filas por `huella` (la misma huella es el mismo fallo: se cuenta, no se multiplica). */
/** Una fila de `ops_errores`. */
type Fila = Record<string, unknown>;
/** Un error agrupado por huella. */
type Grupo = {
  huella: unknown;
  tipo: unknown;
  severidad: unknown;
  ruta: unknown;
  titulo: unknown;
  estado: unknown;
  repeticiones: number;
  fhcre: string | null;
  ierror: number;
  ids: number[];
};

function agrupar(filas: Fila[]): Grupo[] {
  const grupos = new Map<string, Grupo>();
  for (const f of filas) {
    const clave = String(f.huella || `id:${f.ierror}`);
    const existente = grupos.get(clave);
    if (!existente) {
      grupos.set(clave, {
        huella: f.huella ?? null,
        tipo: f.tipo ?? null,
        severidad: f.severidad ?? null,
        ruta: f.ruta ?? null,
        titulo: f.titulo ?? null,
        estado: f.estado ?? null,
        repeticiones: Number(f.repeticiones ?? 0),
        fhcre: (f.fhcre as string | null | undefined) ?? null,
        ierror: Number(f.ierror),
        ids: [Number(f.ierror)],
      });
      continue;
    }
    existente.repeticiones += Number(f.repeticiones ?? 0);
    existente.ids.push(Number(f.ierror));
    // la mas vieja manda: es la que ensena cuando paso
    const nueva = f.fhcre as string | null | undefined;
    if (existente.fhcre && nueva && nueva < existente.fhcre) existente.fhcre = nueva;
  }
  return [...grupos.values()];
}

const AYUDA = `verificar-errores.ts — los errores pendientes de la app (solo lectura).

  deno run -A agents/scripts/verificar-errores.ts [--json] [--app.sqlite <ruta>]

  --json          (por defecto) imprime un JSON por stdout.
  --app.sqlite    la base que se consulta (por defecto: root/db/app.sqlite).
`;

let opciones: ReturnType<typeof argumentos>;
try {
  opciones = argumentos(Deno.args);
} catch (e) {
  console.error(`verificar-errores: ${e instanceof Error ? e.message : String(e)}`);
  console.error(AYUDA);
  Deno.exit(1);
}

if (opciones.ayuda) {
  console.log(AYUDA);
  Deno.exit(0);
}

const salida: {
  base: string;
  consulta: string;
  total: number;
  errores: Grupo[];
  nota?: string;
  mtime?: string;
} = { base: opciones.ruta, consulta: new Date().toISOString(), total: 0, errores: [] };

if (!existsSync(opciones.ruta)) {
  // no hay base todavia: no hay errores que ver
  salida.nota = `aun no hay base en ${opciones.ruta}`;
  console.log(JSON.stringify(salida, null, 2));
  Deno.exit(0);
}

let db: DatabaseSync | null = null;
try {
  db = new DatabaseSync(opciones.ruta, { readOnly: true });
  const filas = db.prepare(SQL).all() as Fila[];
  salida.errores = agrupar(filas);
  salida.total = salida.errores.length;
} catch (e) {
  const mensaje = e instanceof Error ? e.message : String(e);
  if (/no such table|ops_errores/i.test(mensaje)) {
    // la app aun no ha sembrado la tabla: no hay errores
    salida.nota = `la tabla de errores aun no existe en ${opciones.ruta}`;
    console.log(JSON.stringify(salida, null, 2));
    Deno.exit(0);
  }
  console.error(`verificar-errores: no se pudo leer ${opciones.ruta}: ${mensaje}`);
  Deno.exit(1);
} finally {
  try {
    db?.close();
  } catch {
    // nada que hacer: solo lectura
  }
}

// El mtime de la base: prueba de que este script NO la toca.
try {
  salida.mtime = statSync(opciones.ruta).mtime.toISOString();
} catch {
  // nada que hacer
}

console.log(JSON.stringify(salida, null, 2));
