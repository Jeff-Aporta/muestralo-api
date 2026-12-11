/**
 * Muestra el registro de bifurcaciones que tiene el bot cargado (y de dónde lo saca).
 *
 *   deno task ramas
 */
import { cargarConfig } from "../src/config.ts";
import { cargarSecretos } from "../src/config.ts";
import { cargarRegistro } from "../src/ramas.ts";

const cfg = cargarConfig(cargarSecretos());
const registro = cargarRegistro(cfg.ramas);
console.log(JSON.stringify({ registro: cfg.ramas, ...registro }, null, 2));
