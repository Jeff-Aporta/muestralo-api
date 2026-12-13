/**
 * verificar-tipado.ts — el DETECTOR del estándar de tipado fuerte (agents/specs/TIPADO-FUERTE.md) en este repo.
 *
 * QUÉ HACE: mira cada `.ts` del repo (menos este fichero, cuyos patrones contienen lo que busca) y dice qué línea
 * incumple el estándar. Sale con 1 si encuentra algo y con 0 si está limpio.
 *
 * POR QUÉ: el check de tipos y el lint no ven todo lo que el estándar prohíbe (devolver un `await`, un tipo
 * declarado fuera de `schemas.ts`, un cast, varias sentencias por línea…). Con esto, el gate del repo lo detecta solo
 * y nadie tiene que revisarlo a ojo.
 *
 *   deno task check:tipado
 *
 * LÍMITES (es un detector, no un compilador): los patrones son de texto. Ignora los comentarios (salvo las
 * directivas `@ts-…`, que van en comentarios) y no entiende de plantillas ni de cadenas multilínea.
 */
import { ZConfigTipado } from "./schemas.ts";
import type { ConfigTipado, Hallazgo } from "./schemas.ts";

/** Este fichero no se mira a sí mismo: sus patrones llevan dentro las palabras que busca. */
const ESTE_FICHERO = "scripts/verificar-tipado.ts";

/** Carpetas que no son código del repo. */
const SALTAR = new Set(["node_modules", "vendor", "coverage", "dist", "build"]);

/**
 * Los tipos a los que nunca se castea. El primero va por trozos: este fichero lo mira el detector de fuera y no
 * puede llevar dentro, literal, lo que el estándar prohíbe.
 */
const PROHIBIDOS = ["an" + "y", "unknown", "never"].join("|");

/** Las reglas: qué se busca en cada línea y por qué. `soloLogica`: no aplica a los `schemas.ts`. */
const REGLAS = [
  {
    id: "any",
    patron: /(?<![\w$.])any(?![\w$])/,
    soloLogica: false,
    motivo: "el tipo `any` no se usa: lo desconocido es `unknown` y se estrecha antes de usarlo",
  },
  {
    id: "as-prohibido",
    patron: new RegExp(`\\bas\\s+(?:${PROHIBIDOS})\\b`),
    soloLogica: false,
    motivo: "el tipo se consigue con un Zod, una guarda o una firma mejor, nunca con un cast",
  },
  {
    id: "cast",
    patron: new RegExp(`(?<!\\*\\s)\\bas\\s+(?!const\\b|${PROHIBIDOS}\\b)[A-Za-z(]`),
    soloLogica: false,
    motivo: "lo que sale de la base, de la red o del usuario se valida con Zod: no se castea (`as const` sí vale)",
  },
  {
    id: "directiva-ts",
    patron: /@ts-(?:ignore|nocheck)\b|@ts-expect-error(?!\s+--\s+\S)/,
    soloLogica: false,
    motivo: "no se silencia el check de tipos (`@ts-expect-error` solo con su motivo)",
  },
  {
    id: "return-await",
    patron: /\breturn\s+await\b/,
    soloLogica: false,
    motivo: "se devuelve la promesa, no `await`",
  },
  {
    id: "tipo-fuera-de-schemas",
    patron: /^\s*(?:export\s+)?(?:declare\s+)?(?:type\s+[A-Z]\w*\s*(?:<[^>]*>)?\s*=|interface\s+[A-Z]\w*)/,
    soloLogica: true,
    motivo: "los tipos viven en `schemas.ts`; la lógica solo los importa (`import type`)",
  },
  {
    id: "varias-sentencias",
    patron: /^(?!\s*for\s*\().*?;[ \t]+(?:const|let|var|if|for|while|return|await|throw|break|continue)\b/,
    soloLogica: false,
    motivo: "una sentencia por línea",
  },
] as const;

/** Las opciones del compilador que el estándar exige tener encendidas. */
const COMPILADOR = [
  "strict",
  "noImplicitAny",
  "noImplicitReturns",
  "noFallthroughCasesInSwitch",
  "noUncheckedIndexedAccess",
] as const;

/** Las reglas de lint que el estándar exige no apagar. */
const LINT = ["no-explicit-any", "ban-ts-comment"] as const;

/** Los `.ts` de un árbol de carpetas (sin los ocultos ni los de trabajo). */
async function fuentes(dir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const e of Deno.readDir(dir)) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory) {
      if (!SALTAR.has(e.name) && !e.name.startsWith(".")) out.push(...await fuentes(p));
    } else if (e.isFile && e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) {
      out.push(p);
    }
  }
  return out;
}

/** La línea sin su comentario de línea (`//…`), sin tocar las URLs (`https://…`). */
function codigoDe(linea: string): string {
  return linea.replace(/(^|[^:])\/\/.*$/, "$1");
}

/** El texto sin los comentarios de bloque (se conservan los saltos de línea, para no perder la numeración). */
function sinBloques(texto: string): string {
  return texto.replace(/\/\*[\s\S]*?\*\//g, (bloque) => bloque.replace(/[^\n]/g, " "));
}

/** El `deno.json` que hay en la primera de las rutas que exista (si ninguna, no hay configuración). */
async function leerConfig(rutas: string[]): Promise<ConfigTipado | null> {
  for (const ruta of rutas) {
    let texto: string;
    try {
      texto = await Deno.readTextFile(ruta);
    } catch {
      continue;
    }
    return ZConfigTipado.parse(JSON.parse(texto));
  }
  return null;
}

/** La configuración del repo: lo que el estándar exige encendido, y lo que no puede estar apagado. */
async function revisarConfig(raiz: string): Promise<Hallazgo[]> {
  const cfg = await leerConfig([`${raiz}/deno.json`, `${raiz}/../deno.json`]);
  if (cfg === null) {
    return [];
  }
  const hallazgos: Hallazgo[] = [];
  for (const opcion of COMPILADOR) {
    if (cfg.compilerOptions?.[opcion] !== true) {
      hallazgos.push({
        ruta: "deno.json",
        linea: 0,
        regla: "config",
        texto: `compilerOptions.${opcion} tiene que ser true`,
      });
    }
  }
  for (const regla of LINT) {
    if (cfg.lint?.rules?.exclude?.includes(regla) === true) {
      hallazgos.push({
        ruta: "deno.json",
        linea: 0,
        regla: "config",
        texto: `lint.rules.exclude no puede apagar ${regla}`,
      });
    }
  }
  return hallazgos;
}

/** Todos los hallazgos del estándar de tipado en un árbol de carpetas. */
export async function verificarTipado(raiz: string): Promise<Hallazgo[]> {
  const base = raiz.replace(/\/+$/, "");
  const hallazgos: Hallazgo[] = [];
  for (const ruta of await fuentes(base)) {
    const relativa = ruta.slice(base.length + 1);
    if (relativa === ESTE_FICHERO) continue;
    const esSchemas = ruta.split("/").pop() === "schemas.ts";
    const lineas = sinBloques(await Deno.readTextFile(ruta)).split("\n");
    for (let i = 0; i < lineas.length; i++) {
      const cruda = lineas[i] ?? "";
      const codigo = codigoDe(cruda);
      for (const regla of REGLAS) {
        if (regla.soloLogica && esSchemas) continue;
        if (regla.patron.test(regla.id === "directiva-ts" ? cruda : codigo)) {
          hallazgos.push({ ruta: relativa, linea: i + 1, regla: regla.id, texto: cruda.trim() });
        }
      }
    }
  }
  hallazgos.push(...await revisarConfig(base));
  return hallazgos;
}

if (import.meta.main) {
  const raiz = Deno.args[0] ?? Deno.cwd();
  const hallazgos = await verificarTipado(raiz);
  for (const h of hallazgos) console.log(`${h.ruta}:${h.linea} [${h.regla}] ${h.texto}`);
  if (hallazgos.length) {
    console.error(`tipado: ${hallazgos.length} hallazgo(s) en ${raiz}`);
    Deno.exit(1);
  }
  console.log(`tipado: sin hallazgos en ${raiz}`);
}
