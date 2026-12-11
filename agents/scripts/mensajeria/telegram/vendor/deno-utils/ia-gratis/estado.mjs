// ia-gratis/estado.mjs — el estado de enfriamiento de las llaves.
//
// Una llave que falla (429/402/5xx o cuota) entra en enfriamiento: se salta hasta que se enfría.
// El estado es un objeto { id: { hasta, paso } } y se puede guardar en un fichero (configurable)
// para que varios procesos del mismo nodo no machaquen la misma llave.
//
// Escalón del enfriamiento: 20 s → 60 s → 3 min → 5 min (tope). Si la respuesta trae `retry-after`,
// ese manda.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const TOPE_MS = 300000;   // 5 minutos
const PASO_INICIAL_MS = 20000;  // 20 segundos

/** El identificador de una llave (proveedor + cola de la llave). NUNCA la llave entera. */
export const idLlave = (p) => `${p.prov}:${String(p.key ?? '').slice(-6)}`;

/** Un estado en memoria (sin fichero). */
export function estadoEnMemoria() {
  let datos = {};
  let turno = 0;
  return {
    leer: () => datos,
    guardar: (nuevo) => { datos = nuevo ?? {}; },
    hasta: (id) => datos[id]?.hasta ?? 0,
    paso: (id) => datos[id]?.paso ?? 0,
    /** El siguiente número de rotación (reparte la carga entre las llaves libres). */
    siguiente: () => turno++,
    enfriar: (id, ms) => {
      const previo = datos[id];
      const paso = ms ?? Math.min(TOPE_MS, previo?.paso ? previo.paso * 3 : PASO_INICIAL_MS);
      datos[id] = { hasta: Date.now() + paso, paso };
      return paso;
    },
    sana: (id) => { if (datos[id]) delete datos[id]; },
    libre: (id) => (datos[id]?.hasta ?? 0) < Date.now(),
  };
}

/** Un estado que además se guarda en un fichero JSON (para compartirlo entre procesos). */
export function estadoEnFichero(ruta) {
  const base = estadoEnMemoria();
  const cargar = () => {
    try { base.guardar(JSON.parse(readFileSync(ruta, 'utf8'))); } catch { base.guardar({}); }
  };
  const persistir = () => {
    try {
      mkdirSync(dirname(ruta), { recursive: true });
      writeFileSync(ruta, JSON.stringify(base.leer()));
    } catch { /* sin disco: se sigue en memoria */ }
  };
  cargar();
  return {
    leer: base.leer,
    guardar: (nuevo) => { base.guardar(nuevo); persistir(); },
    hasta: base.hasta,
    paso: base.paso,
    siguiente: base.siguiente,
    enfriar: (id, ms) => { const p = base.enfriar(id, ms); persistir(); return p; },
    sana: (id) => { base.sana(id); persistir(); },
    libre: base.libre,
  };
}

/**
 * El estado a usar: el que le pase el consumidor (fichero o memoria).
 * @param {object|string} [opciones] `{ estado }` ya construido, o la ruta del fichero, o nada (memoria).
 */
export function estadoDe(opciones = {}) {
  if (opciones && typeof opciones.leer === 'function') return opciones;
  if (typeof opciones === 'string') return estadoEnFichero(opciones);
  if (opciones?.ruta) return estadoEnFichero(opciones.ruta);
  return estadoEnMemoria();
}
