/**
 * cooldown.test.ts — el cooldown de las pruebas NO se salta jamás.
 *
 * Este API no tiene memoria de cooldown (su batería corre entera), pero la REGLA es del ecosistema
 * entero: pedir el salto se RECHAZA, con un mensaje claro y un código de salida distinto de cero, en
 * vez de dejar la impresión de que `--sin-cooldown` o `TEST_COOLDOWN=0` apagan algo.
 *
 * Qué comprueba:
 *   1. la puerta rechaza `--sin-cooldown` y `TEST_COOLDOWN=0`, y no ejecuta ninguna prueba;
 *   2. las tareas de pruebas del repo pasan por esa puerta;
 *   3. en el repo no queda ninguna vía de saltarlo.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "node:path";
import { readFileSync, readdirSync, statSync } from "node:fs";

/** La raíz del repo (el test vive en `tests/`). */
const RAIZ = join(import.meta.dirname ?? ".", "..");

/** Este mismo fichero: aquí los nombres de las vías aparecen para poder buscarlos. */
const ESTE = "tests/cooldown.test.ts";

/** Lo que NO puede quedar en el repo: ninguna vía de apagar el cooldown ni de soltar un verde. */
const VIA_DE_SALTO = ["sinCooldown", "COOLDOWN_SUELTA", "opts.disabled", "disabled: true"];

/** Las carpetas de código del repo que se barren (los artefactos y el `.git` no). */
const CARPETAS = ["agents", "src", "tests", "utils"];

/** Lo que no se barre: artefactos, copias de trabajo y lo que no es código. */
const SALTAR = new Set(["node_modules", ".git", "dist", "coverage", ".tmp", "root", "deploy", "docs"]);

/** Corre un script del repo y devuelve su código de salida y todo lo que saidó. */
async function correr(args: string[], env: Record<string, string> = {}): Promise<{ codigo: number; salida: string }> {
  const dec = new TextDecoder();
  try {
    const r = await new Deno.Command(Deno.execPath(), {
      args: ["run", "-A", ...args],
      cwd: RAIZ,
      env: { ...Deno.env.toObject(), ...env },
      stdout: "piped",
      stderr: "piped",
      signal: AbortSignal.timeout(120_000),
    }).output();
    return { codigo: r.code, salida: dec.decode(r.stdout) + dec.decode(r.stderr) };
  } catch (e) {
    return { codigo: -1, salida: `timeout o fallo al correr: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Los ficheros de código del repo (con su ruta relativa y con `/`). */
function* ficherosCodigo(dir: string): Generator<string> {
  for (const nombre of readdirSync(dir)) {
    if (SALTAR.has(nombre) || nombre.startsWith(".")) continue;
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) yield* ficherosCodigo(ruta);
    else if (/\.(ts|mts|mjs|cjs|js)$/.test(nombre) && !nombre.endsWith(".d.ts")) yield ruta;
  }
}

Deno.test("la puerta rechaza --sin-cooldown: mensaje claro, código != 0 y ninguna prueba", async () => {
  const r = await correr(["agents/scripts/cooldown-no-se-salta.ts", "--sin-cooldown"]);
  assert(r.codigo !== 0, `el código de salida tiene que ser distinto de cero (fue ${r.codigo})`);
  assertStringIncludes(r.salida.toLowerCase(), "no se salta jamás");
  assert(!r.salida.includes("ok |"), "no se ejecuta ninguna prueba");
});

Deno.test("la puerta rechaza TEST_COOLDOWN=0: mensaje claro, código != 0 y ninguna prueba", async () => {
  const r = await correr(["agents/scripts/cooldown-no-se-salta.ts"], { TEST_COOLDOWN: "0" });
  assert(r.codigo !== 0, `el código de salida tiene que ser distinto de cero (fue ${r.codigo})`);
  assertStringIncludes(r.salida.toLowerCase(), "no se salta jamás");
  assert(!r.salida.includes("ok |"), "no se ejecuta ninguna prueba");
});

Deno.test("las tareas de pruebas del repo pasan por la puerta del cooldown", () => {
  const tareas = JSON.parse(readFileSync(join(RAIZ, "deno.json"), "utf8")).tasks as Record<string, string>;
  const conPuerta = (nombre: string, vistas: Set<string>): boolean => {
    if (vistas.has(nombre)) return false;
    vistas.add(nombre);
    const comando = tareas[nombre] ?? "";
    if (comando.includes("cooldown-no-se-salta.ts")) return true;
    for (const llamada of [...comando.matchAll(/deno task ([\w:-]+)/g)].map((m) => m[1] ?? "")) {
      if (llamada in tareas && conPuerta(llamada, vistas)) return true;
    }
    return false;
  };
  const sinPuerta = Object.keys(tareas)
    .filter((nombre) => /^test/.test(nombre) && !conPuerta(nombre, new Set()))
    .map((nombre) => nombre);
  assertEquals(sinPuerta, [], `estas tareas corren pruebas sin pasar por la puerta: ${sinPuerta.join(", ")}`);
});

Deno.test("en el repo no queda ninguna vía de apagar el cooldown ni de soltar un verde", () => {
  const malas: string[] = [];
  const raizRepo = readdirSync(RAIZ);
  for (const carpeta of CARPETAS) {
    if (!raizRepo.includes(carpeta)) continue;
    for (const ruta of ficherosCodigo(join(RAIZ, carpeta))) {
      const relativa = ruta.slice(RAIZ.length + 1).split("\\").join("/");
      if (relativa === ESTE) continue;
      readFileSync(ruta, "utf8").split("\n").forEach((linea, i) => {
        if (VIA_DE_SALTO.some((v) => linea.includes(v))) malas.push(`${relativa}:${i + 1} ${linea.trim().slice(0, 120)}`);
      });
    }
  }
  assertEquals(malas, [], malas.join("\n"));
});
