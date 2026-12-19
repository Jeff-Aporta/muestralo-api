import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync } from "node:fs";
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
for (const line of g(["diff", "--cached", "--name-status", "-M"]).split("\n")) {
  if (!line.trim()) continue;
  const [status, ...resto] = line.split("\t");
  if (status.startsWith("R")) movidos.set(resto[0], resto[1]);
}
/** @type {Map<string, string>} ruta nueva -> ruta vieja */
const newPaths = new Map([...movidos].map(([oldPath, newPath]) => [newPath, oldPath]));

const SALTAR = new Set(["node_modules", ".git", "dist", "vendor", "build", "coverage", ".deno", ".tmp", ".cache", "capturas", "iconify", "assets"]);
const CODE = new Set([".ts", ".tsx", ".mts", ".js", ".mjs", ".cjs", ".html", ".md", ".json", ".scss"]);

/** @returns {string[]} */
function ficheros(dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (SALTAR.has(e.name)) continue;
    const route = resolve(dir, e.name);
    if (e.isDirectory()) out.push(...ficheros(route));
    else if (CODE.has(route.slice(route.lastIndexOf(".")))) out.push(route);
  }
  return out;
}

/** Ruta relativa desde `desde` hasta `hasta`, con `./` al principio y separadores POSIX. */
function relativa(desde, upTo) {
  let r = relative(desde, upTo).split(sep).join("/");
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
function findMoved(relViejo) {
  if (movidos.has(relViejo)) return movidos.get(relViejo);
  const m = /\.(js|mjs|ts|tsx|mts|json|scss|md)$/.exec(relViejo);
  if (!m) return null;
  const extViejo = m[1];
  const base = relViejo.slice(0, -extViejo.length - 1);
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs"]) {
    const cand = base + ext;
    if (!movidos.has(cand)) continue;
    const newPath = movidos.get(cand);
    // el import conserva SU extension (un `.ts` se importa como `.js`)
    const m2 = /\.[^./]+$/.exec(newPath);
    const newExt = m2 ? m2[0] : "";
    return newPath.slice(0, newPath.length - newExt.length) + "." + extViejo;
  }
  return null;
}

const patron = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"']+)\2/g;
let tocados = 0;
let imports = 0;
for (const route of ficheros(raiz)) {
  const rel = relative(raiz, route).split(sep).join("/");
  const txt = readFileSync(route, "utf8");
  const newDir = dirname(route);
  const oldRoute = newPaths.get(rel) ?? rel;
  const dirViejo = resolve(raiz, dirname(oldRoute));
  const newPath = txt.replace(patron, (all, pre, comilla, esp) => {
    if (!esp.startsWith(".")) return all;
    const destinoViejo = resolve(dirViejo, esp);
    const relViejo = relative(raiz, destinoViejo).split(sep).join("/");
    const movido = findMoved(relViejo);
    const newTarget = movido ?? relViejo;
    const newSpec = relativa(newDir, resolve(raiz, newTarget));
    if (newSpec === esp) return all;
    imports++;
    return pre + comilla + newSpec + comilla;
  });
  if (newPath !== txt) {
    writeFileSync(route, newPath);
    tocados++;
  }
}
console.log(`imports reescritos: ${imports} en ${tocados} ficheros`);
