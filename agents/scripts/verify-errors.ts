#!/usr/bin/env -S deno run -A
// verify-errors.ts — LOS ERRORES DE LA APP, POR CONSULTA (SOLO LECTURA).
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
//   deno run -A agents/scripts/verify-errors.ts
//   deno run -A agents/scripts/verify-errors.ts --app.sqlite /otra/ruta/app.sqlite
//
// CODIGOS: 0 verde (consultado) · 1 error (no se pudo abrir la base).

import { existsSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import type { RowError, GroupErrors } from "./schemas.ts";

/** La raiz de este repo (el script vive en `agents/scripts/`). */
const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
/** La base de la app por defecto: la de su `root/`. */
const BASE_POR_DEFECTO = join(RAIZ, "root", "db", "app.sqlite");

/** Los argumentos: `--json` (por defecto) y `--app.sqlite <ruta>`. */
function argumentos(argv: string[]) {
  const output = { json: false, ruta: BASE_POR_DEFECTO, ayuda: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") output.json = true;
    else if (a === "--ayuda" || a === "--help" || a === "-h") output.ayuda = true;
    else if (a === "--app.sqlite") {
      const value = argv[i + 1];
      if (!value || value.startsWith("--")) throw new Error("--app.sqlite necesita la ruta de la base");
      i++;
      output.ruta = isAbsolute(value) ? value : resolve(Deno.cwd(), value);
    } else throw new Error(`Opción desconocida: ${a}`);
  }
  return output;
}

/** Una fila de la tabla, con lo justo (nada de datos de clientes ni de secretos). */
const SQL = `SELECT ierror, titulo, tipo, severidad, estado, ruta, huella, repeticiones, fhcre
  FROM ops_errores
  WHERE estado IN ('recibiendo','pendiente','en_proceso')
  ORDER BY fhcre ASC, ierror ASC`;

/** Agrupa las filas por `huella` (la misma huella es el mismo fallo: se cuenta, no se multiplica). */
/** El texto de un valor (o `null` si no es texto): las fechas de la tabla llegan como `unknown`. */
function textOpcional(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function agrupar(rows: RowError[]): GroupErrors[] {
  const groups = new Map<string, GroupErrors>();
  for (const f of rows) {
    const key = String(f.huella || `id:${f.ierror}`);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, {
        huella: f.huella ?? null,
        tipo: f.tipo ?? null,
        severidad: f.severidad ?? null,
        ruta: f.ruta ?? null,
        titulo: f.titulo ?? null,
        estado: f.estado ?? null,
        repeticiones: Number(f.repeticiones ?? 0),
        fhcre: textOpcional(f.fhcre),
        ierror: Number(f.ierror),
        ids: [Number(f.ierror)],
      });
      continue;
    }
    existing.repeticiones += Number(f.repeticiones ?? 0);
    existing.ids.push(Number(f.ierror));
    // la mas vieja manda: es la que ensena cuando paso
    const newValue = textOpcional(f.fhcre);
    if (existing.fhcre && newValue && newValue < existing.fhcre) existing.fhcre = newValue;
  }
  return [...groups.values()];
}

const HELP = `verify-errors.ts — los errores pendientes de la app (solo lectura).

  deno run -A agents/scripts/verify-errors.ts [--json] [--app.sqlite <ruta>]

  --json          (por defecto) imprime un JSON por stdout.
  --app.sqlite    la base que se consulta (por defecto: root/db/app.sqlite).
`;

let options: ReturnType<typeof argumentos>;
try {
  options = argumentos(Deno.args);
} catch (e) {
  console.error(`verify-errors: ${e instanceof Error ? e.message : String(e)}`);
  console.error(HELP);
  Deno.exit(1);
}

if (options.ayuda) {
  console.log(HELP);
  Deno.exit(0);
}

const output: {
  base: string;
  consulta: string;
  total: number;
  errores: GroupErrors[];
  nota?: string;
  mtime?: string;
} = { base: options.ruta, consulta: new Date().toISOString(), total: 0, errores: [] };

if (!existsSync(options.ruta)) {
  // no hay base todavia: no hay errores que ver
  output.nota = `aun no hay base en ${options.ruta}`;
  console.log(JSON.stringify(output, null, 2));
  Deno.exit(0);
}

let db: DatabaseSync | null = null;
try {
  db = new DatabaseSync(options.ruta, { readOnly: true });
  const rows: RowError[] = db.prepare(SQL).all();
  output.errores = agrupar(rows);
  output.total = output.errores.length;
} catch (e) {
  const message = e instanceof Error ? e.message : String(e);
  if (/no such table|ops_errores/i.test(message)) {
    // la app aun no ha sembrado la tabla: no hay errores
    output.nota = `la tabla de errores aun no existe en ${options.ruta}`;
    console.log(JSON.stringify(output, null, 2));
    Deno.exit(0);
  }
  console.error(`verify-errors: no se pudo leer ${options.ruta}: ${message}`);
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
  output.mtime = statSync(options.ruta).mtime.toISOString();
} catch {
  // nada que hacer
}

console.log(JSON.stringify(output, null, 2));
