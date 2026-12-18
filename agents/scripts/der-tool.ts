#!/usr/bin/env -S deno run -A
/**
 * herramienta-der.ts — LA HERRAMIENTA DE LOS AGENTES: `get`, `insert` y `update` sobre los controllers de DER de una app.
 *
 * Es un CLI delgado sobre `src/herramientas.ts`: arma el API de la app (sin servirlo), toma sus controllers por
 * el punto de acceso único (`src/index.ts`) y ejecuta UN verbo. Nunca toca la base de datos por SQL.
 *
 * ```sh
 * deno run -A agents/scripts/herramienta-der.ts --app-dir <carpeta-de-la-app> --canal wpp get '{"sistema":"app","entidad":"pedido","pks":{"ipedido":42}}'
 * deno run -A agents/scripts/herramienta-der.ts --app-dir <carpeta-de-la-app> --canal wpp insert '{"sistema":"app","entidad":"pedido","datos":{...}}'
 * deno run -A agents/scripts/herramienta-der.ts --app-dir <carpeta-de-la-app> --canal wpp update '{"sistema":"app","entidad":"cita","pks":{"icita":7},"cambios":{"horario":"15:30"}}'
 * ```
 *
 * - `--cliente <id>`: el id de la sesión del cliente (lo exige el `alcance` de la política: con alcance, el canal
 *   solo ve y toca las filas cuya columna de alcance vale ese id).
 * - `--canal wpp|tg|admin`: la política. Se lee de `<app-dir>/root/agentes/politica-<canal>.json`
 *   (`{ "get": ["app.pedido"], "insert": [...], "update": [...], "alcance": { "app.pedido": "icliente" } }`). **Sin archivo, el canal `wpp` y el `tg` no
 *   pueden nada** (se rechaza por defecto); `admin` puede todo.
 * - Las entidades de la app se llaman `app.<nombre de la entidad>`; las de los plugins, `<plugin>.<entidad>`.
 * - Salida: un JSON (`{ ok: true, ... }` o `{ ok: false, motivo }`). Código 0 si `ok`, 1 si se rechazó, 2 si el uso es
 *   incorrecto.
 *
 * El procedimiento completo está en `agents/runbooks/herramientas-der.md`.
 *
 * Los TIPOS están en `src/schemas.ts` (y en `agents/scripts/schemas.ts`): aquí solo la lógica.
 */
import { construirApi } from "../../src/api.ts";
import { cargarApp } from "../../src/config.ts";
import { controllersDe } from "../../src/der.ts";
import { definiciones, herramientasDe } from "../../src/index.ts";
import type { CanalHerramienta, PoliticaHerramientas, VerboHerramienta } from "../../src/index.ts";
import { ZCanalHerramienta, ZPoliticaHerramientas, ZVerboHerramienta } from "../../src/index.ts";

export type {
  CanalHerramienta,
  CanalHerramienta as Canal,
  PoliticaHerramientas,
  VerboHerramienta,
} from "../../src/index.ts";

/** Lee la política de un canal (undefined = todo permitido, solo para `admin`; vacía = nada). */
export async function politicaDe(appDir: string, canal: CanalHerramienta): Promise<PoliticaHerramientas | undefined> {
  if (canal === "admin") return undefined;
  try {
    const texto = await Deno.readTextFile(`${appDir}/root/agentes/politica-${canal}.json`);
    // Frontera: el JSON del disco se valida con su Zod (lo que no encaja, no se aplica: se rechaza todo).
    return ZPoliticaHerramientas.parse(JSON.parse(texto));
  } catch {
    return {};
  }
}

/** Ejecuta un verbo sobre una app y devuelve el resultado. */
export async function ejecutar(
  appDir: string,
  canal: CanalHerramienta,
  verbo: VerboHerramienta,
  pedido: unknown,
  sesion?: { id: string },
): Promise<{ ok: boolean }> {
  const app = await cargarApp(appDir);
  const api = await construirApi({ config: app.config, extension: app.extension, base: app.dir });
  await api.seed();
  const defs = definiciones({
    plugins: api.plugins,
    entidades: app.extension.entidades ?? [],
    pluginsApp: (app.extension.plugins ?? []).map((p) => p.name),
  });
  // Las entidades que la app registró por su extensión se ofrecen bajo el sistema `app`.
  const entidades = app.extension.entidades ?? [];
  const pares: [string, ReturnType<typeof controllersDe>[number]][] = controllersDe(entidades, api.db).map((c, i) => [
    entidades[i]?.name ?? String(i),
    c,
  ]);
  const controllersApp = Object.fromEntries(pares);
  const defApp = {
    name: "app",
    entities: Object.fromEntries(entidades.map((e) => [e.name, { administrable: true }])),
  };
  const h = herramientasDe(
    { ...defs.controllers, app: controllersApp },
    { ...defs.defs, app: defApp },
    await politicaDe(appDir, canal),
    sesion,
  );
  switch (verbo) {
    case "get":
      return h.get(pedido);
    case "insert":
      return h.insert(pedido);
    case "update":
      return h.update(pedido);
    default:
      throw new Error(`Verbo desconocido: ${String(verbo)}`);
  }
}

if (import.meta.main) {
  const args = [...Deno.args];
  const tomar = (nombre: string): string | undefined => {
    const i = args.indexOf(nombre);
    if (i < 0) return undefined;
    return args.splice(i, 2)[1];
  };
  const appDir = tomar("--app-dir");
  const canal = ZCanalHerramienta.safeParse(tomar("--canal") ?? "wpp");
  const cliente = tomar("--cliente");
  const [verboCrudo, json] = args;
  const verbo = ZVerboHerramienta.safeParse(verboCrudo);
  if (!appDir || !verbo.success || !json || !canal.success) {
    console.error("Uso: der.ts --app-dir <carpeta> [--canal wpp|tg|admin] get|insert|update '<json>'");
    Deno.exit(2);
  }
  const r = await ejecutar(
    appDir,
    canal.data,
    verbo.data,
    JSON.parse(json),
    cliente ? { id: cliente } : undefined,
  );
  console.log(JSON.stringify(r, null, 2));
  Deno.exit(r.ok ? 0 : 1);
}
