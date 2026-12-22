#!/usr/bin/env node
/**
 * check-units.mjs - COMPROBADOR DE LAS UNIDADES DEL BOT: ninguna unidad puede apuntar a una ruta que no exista.
 *
 * QUE ES: cuando una carpeta del repo se renombra (por ejemplo `agents/scripts/mensajeria` ->
 * `agents/scripts/messaging`, o `src/index.ts` -> `src/core/index.ts`) y las unidades systemd no se actualizan,
 * el servicio arranca pero cae al instante (con CHDIR invalido o con un fichero que no esta). El sintoma es
 * silencioso: "los mensajes no llegan" y no hay ningun error claro.
 *
 * QUE COMPRUEBA: de cada unidad (o drop-in) saca el `WorkingDirectory=` y el `ExecStart=` y comprueba que la
 * ruta exista EN EL REPO (las unidades apuntan a la carpeta de despliegue, que es una copia del repo: si la ruta
 * existe en el repo, existe en el despliegue).
 *
 * USO:
 *   node check-units.mjs [carpeta-de-unidades] [raiz-del-repo]
 * Sale con codigo 1 si hay algun fallo (y los lista).
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** La carpeta del bot DENTRO del repo (donde vive el codigo que se despliega). */
export function raizBotEnRepo(raiz) {
  return join(raiz, "agents", "scripts", "messaging", "whatsapp");
}

/** Las raices de despliegue que equivalen a la carpeta del bot en el repo. */
export const RAICES_DESPLIEGUE = [
  "/opt/whatsapp-bot",
  "/opt/muestralo-wpp",
  "/root/work/transversales/muestralo-full/base/muestralo-api/agents/scripts/messaging/whatsapp",
];

/** Las lineas de una unidad que digan `Clave=valor` (con continuaciones `\`). */
export function directivas(unit, clave) {
  const texto = readFileSync(unit, "utf8").replace(/\\\n\s*/g, " ");
  const salida = [];
  for (const linea of texto.split("\n")) {
    const m = linea.match(new RegExp(`^\\s*${clave}\\s*=\\s*(.+)$`));
    if (m) salida.push(m[1].trim());
  }
  return salida;
}

/**
 * La ruta que una unidad declara, traducida al repo (o `null` si no es una ruta del repo).
 *
 * - Una ruta absoluta de despliegue (`/opt/whatsapp-bot/...`) -> la misma ruta dentro del repo.
 * - Una ruta relativa -> se resuelve contra el `WorkingDirectory` de la unidad (traducido).
 */
export function rutaEnRepo(valor, raiz, workingDirectory) {
  const base = raizBotEnRepo(raiz);
  if (isAbsolute(valor)) {
    for (const despliegue of RAICES_DESPLIEGUE) {
      if (valor === despliegue) return base;
      if (valor.startsWith(`${despliegue}/`)) return join(base, valor.slice(despliegue.length + 1));
    }
    return null;
  }
  if (!workingDirectory) return null;
  return resolve(workingDirectory, valor);
}

/**
 * Comprueba todas las unidades de una carpeta. Devuelve la lista de fallos (cadena con el motivo).
 */
export function comprobarUnidades({ raiz, carpeta }) {
  const fallos = [];
  const unidades = readdirSync(carpeta).filter((f) => f.endsWith(".service") || f.endsWith(".conf"));
  for (const nombre of unidades) {
    const unidad = join(carpeta, nombre);
    const working = directivas(unidad, "WorkingDirectory")[0] ?? null;
    const workingEnRepo = working ? rutaEnRepo(working, raiz, null) : null;
    if (working && workingEnRepo && !existsSync(workingEnRepo)) {
      fallos.push(`${nombre}: el WorkingDirectory=${working} no existe en el repo (${workingEnRepo})`);
    }
    for (const exec of directivas(unidad, "ExecStart")) {
      // el binario (deno, cloudflared) no se comprueba: no es del repo.
      const partes = exec.split(/\s+/).filter(Boolean);
      const candidato = partes.find((p) => p.endsWith(".ts") || p.endsWith(".sh") || p.endsWith(".mjs") || p.endsWith(".js"));
      if (!candidato) continue;
      const enRepo = rutaEnRepo(candidato, raiz, workingEnRepo);
      if (!enRepo) continue;
      if (!existsSync(enRepo)) fallos.push(`${nombre}: el ExecStart=${candidato} no existe en el repo (${enRepo})`);
    }
  }
  return fallos;
}

/** La CLI: comprueba la carpeta de unidades y sale con codigo 1 si hay fallos. */
function principal() {
  const aqui = dirname(fileURLToPath(import.meta.url));
  const carpeta = resolve(process.argv[2] ?? aqui);
  const raiz = resolve(process.argv[3] ?? join(aqui, "..", "..", "..", "..", ".."));
  const fallos = comprobarUnidades({ raiz, carpeta });
  if (fallos.length) {
    console.error("Unidades con rutas que no existen:");
    for (const f of fallos) console.error(`- ${f}`);
    process.exit(1);
  }
  console.log("Todas las unidades apuntan a rutas que existen.");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) principal();
