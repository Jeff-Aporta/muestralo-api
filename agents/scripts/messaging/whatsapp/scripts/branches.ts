/**
 * Muestra el registro de bifurcaciones que tiene el bot cargado (y de dónde lo saca).
 *
 *   deno task ramas
 */
import { loadConfig } from "../src/core/config.ts";
import { loadSecrets } from "../src/core/config.ts";
import { loadRegistro } from "../src/gateway/branches.ts";

const cfg = loadConfig(loadSecrets());
const registry = loadRegistro(cfg.ramas);
console.log(JSON.stringify({ registro: cfg.ramas, ...registry }, null, 2));
