/**
 * REGISTRO DE INTENTOS DE PROMPT-INJECTION: cada mensaje que el filtro bloquea queda anotado (quién, cuándo,
 * por qué y el id del mensaje; el texto solo está en el chat del CRM). No es un error del sistema: es un intento de abuso, y se guarda aparte.
 */
import { writeJson } from "./json-file.ts";
import { readJson } from "./json-file.ts";

/** Un intento bloqueado. */
export type Attempt = { iintento: number; fh: string; canal: string; app: string | null; telefono: string | null; motivos: string[]; extracto: string };

/** El registro de intentos. */
export type RegistroAttempts = {
  registrar: (i: Omit<Attempt, "iintento" | "fh">) => Promise<Attempt>;
  listar: () => Promise<Attempt[]>;
};

type Fichero = { ultimo: number; intentos: Attempt[] };

/** Cuántos intentos se guardan como mucho (los más viejos se descartan). */
const TOPE = 2000;

/** Crea el registro de intentos sobre un fichero JSON. */
export function createAttemptsRegistry(route: string): RegistroAttempts {
  return {
    async registrar(i) {
      const f = await readJson<Fichero>(route, { ultimo: 0, intentos: [] });
      const created: Attempt = { ...i, extracto: i.extracto.slice(0, 200), iintento: f.ultimo + 1, fh: new Date().toISOString() };
      f.ultimo = created.iintento;
      f.intentos = [...f.intentos, created].slice(-TOPE);
      await writeJson(route, f);
      return created;
    },
    async listar() {
      return (await readJson<Fichero>(route, { ultimo: 0, intentos: [] })).intentos;
    },
  };
}
