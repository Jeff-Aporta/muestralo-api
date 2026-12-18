import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

/**
 * `reimports.mjs` — reescribe los IMPORTES despues de los `git mv`.
 *
 * Por cada fichero movido se sabe su ruta vieja y su ruta nueva. Un import escrito como
 * `../src/app.ts` puede quedar mal si el importador se movio de nivel o si el importado se movio:
 * aqui se resuelve cada especificador contra la ruta VIEJA del importador, se aplica el mapa de
 * movimientos y se vuelve a calcular la ruta relativa desde la ruta NUEVA.
 */

const raiz = resolve(process.argv[2] ?? ".");
const g = (args) => execFileSync("git", args, { cwd: raiz, encoding: "utf8", maxBuffer: 1 << 28 });

/** @type {Map<string, string>} ruta vieja -> ruta nueva */
const movidos = new Map();
for (const linea of g(["diff", "--cached", "--name-status", "-M"]).split("\n")) {
  if (!linea.trim()) continue;
  const [estado, ...resto] = linea.split("\t");
  if (estado.startsWith("R")) movidos.set(resto[0], resto[1]);
}
/** @type {Map<string, string>} ruta nueva -> ruta vieja */
const nuevos = new Map([...movidos].map(([viejo, nuevo]) => [nuevo, viejo]));

const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache", "capturas", "iconify", "assets"]);
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".html", ".md", ".json", ".scss"]);

/** @returns {string[]} */
function ficheros(dir) {
  const out = [];
  let entradas = [];
  try { entradas = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entradas) {
    if (SALTAR.has(e.name)) continue;
    const ruta = resolve(dir, e.name);
    if (e.isDirectory()) out.push(...ficheros(ruta));
    else if (CODE.has(ruta.slice(ruta.lastIndexOf(".")))) out.push(ruta);
  }
  return out;
}

/** Ruta relativa desde `desde` hasta `hasta`, con `./` al principio y separadores POSIX. */
function relativa(desde, hasta) {
  let r = relative(desde, hasta).split(sep).join("/");
  if (!r.startsWith(".")) r = "./" + r;
  return r;
}

/**
 * Busca la ruta NUEVA de un destino viejo, PROBANDO todas las extensiones: un import puede
 * apuntar a `x.js` cuando el fichero real es `x.ts` (asi lo resuelve TypeScript).
 *
 * @param {string} relViejo
 * @returns {string|null}
 */
function buscarMovido(relViejo) {
  if (movidos.has(relViejo)) return movidos.get(relViejo);
  const m = /\.(js|mjs|ts|tsx|mts|json|scss|md)$/.exec(relViejo);
  if (!m) return null;
  const extViejo = m[1];
  const base = relViejo.slice(0, -extViejo.length - 1);
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs"]) {
    const cand = base + ext;
    if (!movidos.has(cand)) continue;
    const nuevo = movidos.get(cand);
    // el import conserva SU extension (un `.ts` se importa como `.js`)
    const m2 = /\.[^./]+$/.exec(nuevo);
    const extNuevo = m2 ? m2[0] : "";
    return nuevo.slice(0, nuevo.length - extNuevo.length) + "." + extViejo;
  }
  return null;
}

const patron = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"']+)\2/g;
let tocados = 0;
let imports = 0;
for (const ruta of ficheros(raiz)) {
  const rel = relative(raiz, ruta).split(sep).join("/");
  const txt = readFileSync(ruta, "utf8");
  const dirNuevo = dirname(ruta);
  const rutaVieja = nuevos.get(rel) ?? rel;
  const dirViejo = resolve(raiz, dirname(rutaVieja));
  const nuevo = txt.replace(patron, (todo, pre, comilla, esp) => {
    if (!esp.startsWith(".")) return todo;
    const destinoViejo = resolve(dirViejo, esp);
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = buscarMovido(relViejo);
    const destinoNuevo = movido ?? relViejo;
    const espNuevo = relativa(dirNuevo, resolve(raiz, destinoNuevo));
    if (espNuevo === esp) return todo;
    imports++;
    return pre + comilla + espNuevo + comilla;
  });
  if (nuevo !== txt) {
    writeFileSync(ruta, nuevo);
    tocados++;
  }
}
console.log(`imports reescritos: ${imports} en ${tocados} ficheros`);
