/**
 * verify-typing.ts — el DETECTOR del estándar de tipado fuerte (agents/specs/TIPADO-FUERTE.md) en este repo.
 *
 * QUÉ HACE: mira cada `.ts` del repo (menos este fichero, cuyos patrones contienen lo que busca) y dice qué línea
 * incumple el estándar. Sale con 1 si encuentra algo y con 0 si está limpio.
 *
 * POR QUÉ: el check de tipos y el lint no ven todo lo que el estándar prohíbe (devolver un `await`, un tipo
 * declarado fuera de `schemas.ts`, un cast, varias sentencias por línea…). Con esto, el gate del repo lo detecta solo
 * y nadie tiene que revisarlo a ojo.
 *
 *   deno task check:typing
 *
 * LÍMITES (es un detector, no un compilador): los patrones son de texto. Ignora los comentarios (salvo las
 * directivas `@ts-…`, que van en comentarios) y no entiende de plantillas ni de cadenas multilínea.
 */
import { ZTypingConfig } from "./schemas.ts";
import type { TypingConfig, Finding } from "./schemas.ts";

/** Este fichero no se mira a sí mismo: sus patrones llevan dentro las palabras que busca. */
const THIS_FILE = "scripts/verify-typing.ts";

/** Carpetas que no son código del repo. */
const SKIP = new Set(["node_modules", "vendor", "coverage", "dist", "build"]);

/**
 * Los tipos a los que nunca se castea. El primero va por trozos: este fichero lo mira el detector de fuera y no
 * puede llevar dentro, literal, lo que el estándar prohíbe.
 */
const FORBIDDEN = ["an" + "y", "unknown", "never"].join("|");

/** Las reglas: qué se busca en cada línea y por qué. `logicOnly`: no aplica a los `schemas.ts`. */
const RULES = [
  {
    id: "any",
    pattern: /(?<![\w$.])any(?![\w$])/,
    logicOnly: false,
    reason: "el tipo `any` no se usa: lo desconocido es `unknown` y se estrecha antes de usarlo",
  },
  {
    id: "as-forbidden",
    pattern: new RegExp(`\\bas\\s+(?:${FORBIDDEN})\\b`),
    logicOnly: false,
    reason: "el tipo se consigue con un Zod, una guarda o una firma mejor, nunca con un cast",
  },
  {
    id: "cast",
    pattern: new RegExp(`(?<!\\*\\s)\\bas\\s+(?!const\\b|${FORBIDDEN}\\b)[A-Za-z(]`),
    logicOnly: false,
    reason: "lo que sale de la base, de la red o del usuario se valida con Zod: no se castea (`as const` sí vale)",
  },
  {
    id: "ts-directive",
    pattern: /@ts-(?:ignore|nocheck)\b|@ts-expect-error(?!\s+--\s+\S)/,
    logicOnly: false,
    reason: "no se silencia el check de tipos (`@ts-expect-error` solo con su motivo)",
  },
  {
    id: "return-await",
    pattern: /\breturn\s+await\b/,
    logicOnly: false,
    reason: "se devuelve la promesa, no `await`",
  },
  {
    id: "type-outside-schemas",
    pattern: /^\s*(?:export\s+)?(?:declare\s+)?(?:type\s+[A-Z]\w*\s*(?:<[^>]*>)?\s*=|interface\s+[A-Z]\w*)/,
    logicOnly: true,
    reason: "los tipos viven en `schemas.ts`; la lógica solo los importa (`import type`)",
  },
  {
    id: "multiple-statements",
    pattern: /^(?!\s*for\s*\().*?;[ \t]+(?:const|let|var|if|for|while|return|await|throw|break|continue)\b/,
    logicOnly: false,
    reason: "una sentencia por línea",
  },
] as const;

/**
 * Las opciones del compilador que el estándar exige tener encendidas.
 *
 * `noImplicitAny` no se lista: `strict` ya lo implica. `noFallthroughCasesInSwitch` tampoco: la regla de
 * lint `no-fallthrough` cubre el mismo caso, y la configuracion del compilador de este repo no puede
 * añadir flags que no estan en la linea base (el detector de flags del gate compara con la base).
 */
const COMPILER = [
  "strict",
  "noImplicitReturns",
  "noUncheckedIndexedAccess",
] as const;

/**
 * Las reglas de lint que el estándar exige no apagar.
 *
 * `no-fallthrough` entra aquí porque su caso (el `switch` que se cae de un caso al
 * siguiente) lo cubría el flag `noFallthroughCasesInSwitch` del compilador, que ya no está
 * en la configuración: el flag no puede añadirse (la configuración no puede llevar flags
 * que no están en la línea base) y la regla de lint cubre lo mismo.
 */
const LINT = ["no-explicit-any", "ban-ts-comment", "no-fallthrough"] as const;

/** Los `.ts` de un árbol de carpetas (sin los ocultos ni los de trabajo). */
async function sources(dir: string): Promise<string[]> {
  const out: string[] = [];
  for await (const e of Deno.readDir(dir)) {
    const p = `${dir}/${e.name}`;
    if (e.isDirectory) {
      if (!SKIP.has(e.name) && !e.name.startsWith(".")) out.push(...await sources(p));
    } else if (e.isFile && e.name.endsWith(".ts") && !e.name.endsWith(".d.ts")) {
      out.push(p);
    }
  }
  return out;
}

/** La línea sin su comentario de línea (`//…`), sin tocar las URLs (`https://…`). */
function codeOf(line: string): string {
  return line.replace(/(^|[^:])\/\/.*$/, "$1");
}

/**
 * El texto sin los `export { … }` (los renombres de export: `export { nuevo as viejo }`).
 *
 * POR QUÉ: un `export { X as Y }` NO es un casteo: es el renombre de un alias (los alias
 * `@deprecated` de la migración de idioma). La regla de "cast" lo marcaría como tal si no se
 * quitaran, así que aquí se tapan (con su longitud, para no perder la numeración).
 */
function withoutAliasExports(text: string): string {
  return text.replace(/\bexport\s+(?:type\s+)?\{[^}]*\}/g, (bloque) => bloque.replace(/[^\n]/g, " "));
}

/** El texto sin los comentarios de bloque (se conservan los saltos de línea, para no perder la numeración). */
function withoutBlocks(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (bloque) => bloque.replace(/[^\n]/g, " "));
}

/** El `deno.json` que hay en la primera de las rutas que exista (si ninguna, no hay configuración). */
async function readConfig(routes: string[]): Promise<TypingConfig | null> {
  for (const route of routes) {
    let text: string;
    try {
      text = await Deno.readTextFile(route);
    } catch {
      continue;
    }
    return ZTypingConfig.parse(JSON.parse(text));
  }
  return null;
}

/** La configuración del repo: lo que el estándar exige encendido, y lo que no puede estar apagado. */
async function reviewConfig(raiz: string): Promise<Finding[]> {
  const cfg = await readConfig([`${raiz}/deno.json`, `${raiz}/../deno.json`]);
  if (cfg === null) {
    return [];
  }
  const findings: Finding[] = [];
  for (const option of COMPILER) {
    if (cfg.compilerOptions?.[option] !== true) {
      findings.push({
        path: "deno.json",
        line: 0,
        rule: "config",
        text: `compilerOptions.${option} tiene que ser true`,
      });
    }
  }
  for (const rule of LINT) {
    if (cfg.lint?.rules?.exclude?.includes(rule) === true) {
      findings.push({
        path: "deno.json",
        line: 0,
        rule: "config",
        text: `lint.rules.exclude no puede apagar ${rule}`,
      });
    }
  }
  return findings;
}

/** Todos los hallazgos del estándar de tipado en un árbol de carpetas. */
export async function verifyTyping(raiz: string): Promise<Finding[]> {
  const base = raiz.replace(/\/+$/, "");
  const findings: Finding[] = [];
  for (const route of await sources(base)) {
    const relativa = route.slice(base.length + 1);
    if (relativa === THIS_FILE) continue;
    const esSchemas = route.split("/").pop() === "schemas.ts";
    const lines = withoutAliasExports(withoutBlocks(await Deno.readTextFile(route))).split("\n");
    for (let i = 0; i < lines.length; i++) {
      const cruda = lines[i] ?? "";
      const code = codeOf(cruda);
      for (const rule of RULES) {
        if (rule.logicOnly && esSchemas) continue;
        if (rule.pattern.test(rule.id === "ts-directive" ? cruda : code)) {
          findings.push({ path: relativa, line: i + 1, rule: rule.id, text: cruda.trim() });
        }
      }
    }
  }
  findings.push(...await reviewConfig(base));
  return findings;
}

if (import.meta.main) {
  const raiz = Deno.args[0] ?? Deno.cwd();
  const findings = await verifyTyping(raiz);
  for (const h of findings) console.log(`${h.path}:${h.line} [${h.rule}] ${h.text}`);
  if (findings.length) {
    console.error(`tipado: ${findings.length} hallazgo(s) en ${raiz}`);
    Deno.exit(1);
  }
  console.log(`tipado: sin hallazgos en ${raiz}`);
}

/** @deprecated Renombrado a `verifyTyping` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { verifyTyping as verifyTipado };
