/**
 * REGISTRO DE INTENTOS DE PROMPT-INJECTION: cada mensaje que el filtro bloquea queda anotado (quién, cuándo,
 * por qué y un extracto corto). No es un error del sistema: es un intento de abuso, y se guarda aparte.
 */
import { escribirJson } from "./json-archivo.ts";
import { leerJson } from "./json-archivo.ts";

/** Un intento bloqueado. */
export type Intento = { iintento: number; fh: string; canal: string; app: string | null; telefono: string | null; motivos: string[]; extracto: string };

/** El registro de intentos. */
export type RegistroIntentos = {
  registrar: (i: Omit<Intento, "iintento" | "fh">) => Promise<Intento>;
  listar: () => Promise<Intento[]>;
};

type Fichero = { ultimo: number; intentos: Intento[] };

/** Cuántos intentos se guardan como mucho (los más viejos se descartan). */
const TOPE = 2000;

/** Crea el registro de intentos sobre un fichero JSON. */
export function crearRegistroIntentos(ruta: string): RegistroIntentos {
  return {
    async registrar(i) {
      const f = await leerJson<Fichero>(ruta, { ultimo: 0, intentos: [] });
      const nuevo: Intento = { ...i, extracto: i.extracto.slice(0, 200), iintento: f.ultimo + 1, fh: new Date().toISOString() };
      f.ultimo = nuevo.iintento;
      f.intentos = [...f.intentos, nuevo].slice(-TOPE);
      await escribirJson(ruta, f);
      return nuevo;
    },
    async listar() {
      return (await leerJson<Fichero>(ruta, { ultimo: 0, intentos: [] })).intentos;
    },
  };
}
