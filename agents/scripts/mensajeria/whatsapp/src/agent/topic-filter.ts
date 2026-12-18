/**
 * EL FILTRO DE TEMA: el bot contesta de lo que es de la app y avisa (y se calla) cuando no.
 *
 * POR QUÉ: un número amarrado a una empresa/app no es un chat general. Si alguien pregunta por otra cosa
 * («¿quién es Álvaro Uribe Vélez?»), el bot NO contesta eso: pide amablemente que se vuelva al tema de la app.
 * Y si insiste, el bot se calla un rato (no contesta lo que no es del tema).
 *
 * CÓMO SE DECIDE (en este orden, y el más barato primero):
 *   1. EL EMBEBEDOR LOCAL (bge-m3 multilingüe, sin modelo y sin cuota): el mensaje se compara por SIGNIFICADO
 *      (coseno) con los EJEMPLOS REALES de la app (`app.yml` → `tema.ejemplos.en_tema` / `fuera_de_tema`). Los
 *      vectores de los ejemplos se cachean por app. Si la diferencia es CLARA (el `margen` y el `minimo` de
 *      `config/ramas.yml` → `tema:`), el veredicto es ese: en cualquier idioma y sin listas de frases.
 *   2. Si no está claro (o no hay embebedor, o la app no declara ejemplos), decide el MODELO, con los ejemplos
 *      reales de la app.
 *   3. Si tampoco hay veredicto, el mensaje se trata como EN TEMA: nunca se avisa ni se penaliza por una caída.
 *
 * POR QUÉ EL EMBEBEDOR Y NO EL CLASIFICADOR: el tema depende de CADA app (son sus ejemplos), así que no puede ser
 * una tarea global del clasificador local: esa tarea (`en_tema`) no existe y el servicio contestaba 400, de modo
 * que siempre acababa preguntando al modelo (un turno de LLM por cada mensaje). Con el embebedor, el mensaje se
 * compara con los ejemplos de SU app y solo se pregunta al modelo cuando hay duda de verdad.
 *
 * LAS REGLAS (las del autor):
 *   - Aviso 1, aviso 2 y aviso 3: una sola oración, amable, que reencarrila al tema de la app. NO se contesta
 *     lo que se preguntó.
 *   - Tras el tercer aviso, el usuario queda PENALIZADO dos horas: durante ese tiempo el bot NO responde lo
 *     que no es del tema (ni contesta, ni avisa: se calla).
 *   - Pasadas las dos horas, el contador vuelve a cero y valen tres avisos otra vez.
 *   - El contador y la penalización son POR USUARIO y POR APP, y quedan guardados (sobreviven al reinicio).
 *
 * Ver `specs/prueba-app.md` (el QUÉ) y `specs/whatsapp.md`.
 */
import { log } from "../core/log.ts";
import { logError } from "../core/log.ts";
import { leerJson } from "../core/json-file.ts";
import { escribirJson } from "../core/json-file.ts";
import type { Embebedor } from "./clean-response.ts";
import type { Lanzador } from "./launcher.ts";
import type { AjustesTema } from "../gateway/branches.ts";

/** El veredicto del filtro: en tema, fuera de tema o indefinido (no se sabe). */
export type VeredictoTema = "en_tema" | "fuera_de_tema" | "indefinido";

/** La diferencia de parecido a partir de la cual el veredicto es CLARO (y no hace falta preguntar al modelo). */
export const MARGEN_TEMA_POR_DEFECTO = 0.1;

/**
 * La diferencia de parecido que hace falta para PENALIZAR (decidir «fuera de tema»): es MAYOR que la de «en tema».
 *
 * POR QUÉ: equivocarse al penalizar a un cliente daña más que gastar un turno de modelo. Medido con el bge-m3 de
 * verdad (app `demo`): el enojo, las groserías y pedir una persona quedan entre -0,04 y +0,21 de diferencia,
 * y lo que está fuera de tema, entre -0,09 y -0,44: la zona gris se la deja al modelo, que conoce esas reglas.
 */
export const MARGEN_FUERA_TEMA_POR_DEFECTO = 0.2;

/** El parecido MÍNIMO a un ejemplo de la clase que gana: si no llega, hay duda y decide el modelo. */
export const MINIMO_TEMA_POR_DEFECTO = 0.45;

/** Lo que el filtro sabe de la app (el tema y sus ejemplos reales). */
export type AppTema = {
  slug: string;
  nombre?: string;
  ejemplos?: { en_tema?: string[]; fuera_de_tema?: string[] } | null;
};

/** El turno que se mira. */
export type TurnoTema = {
  /** Lo que escribió la persona. */
  texto: string;
  /** Quién lo escribió (el teléfono): con esto se cuenta y se penaliza. */
  telefono: string | null;
  /** La app que atiende (con ella se cuenta y se penaliza). */
  app: AppTema | null;
};

/** Lo que decide el filtro con un turno. */
export type DecisionTema = {
  /** El veredicto. */
  veredicto: VeredictoTema;
  /** El texto a responder (`null` = no se contesta). */
  respuesta: string | null;
  /** Si el bot se calla (penalización en curso). */
  silencio: boolean;
  /** Los avisos que lleva la persona (después de este turno). */
  avisos: number;
  /** Si la persona está penalizada (o entra en penalización con este turno). */
  penalizado: boolean;
  /** Si el mensaje se ignoró por estar penalizado. */
  ignorado: boolean;
};

/** El estado guardado de una persona en una app. */
export type EstadoTema = {
  /** Los avisos que lleva (los que ya se le dieron). */
  avisos: number;
  /** Hasta cuándo está penalizada (`null` = no está). */
  penalizadoHasta: string | null;
};

/** El almacén del contador y de la penalización (por usuario y por app). */
export type AlmacenTema = {
  /** El estado de la persona en la app (y lo limpia si la penalización ya venció). */
  estado: (telefono: string, app: string) => Promise<EstadoTema>;
  /** Suma un aviso. */
  avisar: (telefono: string, app: string) => Promise<EstadoTema>;
  /** Empieza (o renueva) la penalización. */
  penalizar: (telefono: string, app: string, minutos: number) => Promise<EstadoTema>;
};

/** El filtro de tema. */
export type FiltroTema = {
  /** Mira un turno y decide: qué se responde, si se avisa y si se calla. */
  evaluar: (turno: TurnoTema) => Promise<DecisionTema>;
};

/** El modelo que decide cuando el clasificador local no está seguro. */
export type DecidirTema = (texto: string, app: AppTema | null) => Promise<VeredictoTema>;

/** La clave del registro: usuario + app (el contador es de las dos cosas). */
export function claveTema(telefono: string, app: string): string {
  return `${String(telefono ?? "").replace(/\D/g, "")}|${String(app ?? "").trim().toLowerCase()}`;
}

type Fichero = { registros: Record<string, EstadoTema> };

/** Crea el almacén (un fichero JSON: sobrevive a un reinicio). */
export function crearAlmacenTema(ruta: string): AlmacenTema {
  const leer = async (): Promise<Fichero> => {
    const f = await leerJson<Fichero>(ruta, { registros: {} });
    return { registros: (f.registros ?? {}) as Record<string, EstadoTema> };
  };
  const escribir = async (f: Fichero): Promise<void> => {
    await escribirJson(ruta, f);
  };
  /** El estado vivo de una clave (y limpia el registro si la penalización ya venció). */
  const vivo = async (f: Fichero, clave: string): Promise<EstadoTema> => {
    const r = f.registros[clave];
    if (!r) return { avisos: 0, penalizadoHasta: null };
    const penalizadoHasta = r.penalizadoHasta ?? null;
    if (penalizadoHasta && new Date(penalizadoHasta).getTime() <= Date.now()) {
      // La penalización venció: el contador vuelve a cero (vuelven a valer tres avisos).
      const limpio: EstadoTema = { avisos: 0, penalizadoHasta: null };
      f.registros[clave] = limpio;
      await escribir(f);
      return limpio;
    }
    return { avisos: Number(r.avisos ?? 0), penalizadoHasta };
  };
  return {
    async estado(telefono, app) {
      const f = await leer();
      return await vivo(f, claveTema(telefono, app));
    },
    async avisar(telefono, app) {
      const f = await leer();
      const clave = claveTema(telefono, app);
      const actual = await vivo(f, clave);
      const nuevo: EstadoTema = { ...actual, avisos: actual.avisos + 1 };
      f.registros[clave] = nuevo;
      await escribir(f);
      return nuevo;
    },
    async penalizar(telefono, app, minutos) {
      const f = await leer();
      const clave = claveTema(telefono, app);
      const actual = await vivo(f, clave);
      const nuevo: EstadoTema = {
        avisos: actual.avisos,
        penalizadoHasta: new Date(Date.now() + Math.max(1, minutos) * 60_000).toISOString(),
      };
      f.registros[clave] = nuevo;
      await escribir(f);
      return nuevo;
    },
  };
}

/** Los ajustes por defecto del filtro (los del autor: tres avisos y dos horas). */
export const AJUSTES_TEMA_POR_DEFECTO: AjustesTema = {
  activa: true,
  avisos: 3,
  penalizacionMin: 120,
  margen: MARGEN_TEMA_POR_DEFECTO,
  margenFuera: MARGEN_FUERA_TEMA_POR_DEFECTO,
  minimo: MINIMO_TEMA_POR_DEFECTO,
  timeoutMs: 1500,
};

/**
 * EL AVISO DE TEMA: UNA sola oración, amable, que reencarrila al tema de la app. NO contesta lo que se preguntó.
 *
 * El último aviso (el tercero) dice además que es el último: la persona sabe a qué atenerse.
 */
export function avisoDeTema(app: AppTema | null, avisos: number, maxAvisos: number): string {
  const nombre = String(app?.nombre ?? app?.slug ?? "").trim() || "este servicio";
  if (avisos >= maxAvisos) {
    return `Esta es la última vez que te lo recuerdo: solo respondo de ${nombre}, así que cuéntame lo que necesites de ${nombre}.`;
  }
  return `Esa pregunta no va con ${nombre} y prefiero no salirme del tema: cuéntame lo que necesites de ${nombre} y con gusto te ayudo.`;
}

/** El prompt del modelo que juzga si el mensaje va con el tema de la app. */
export const PROMPT_TEMA = [
  "Eres un filtro de tema. Lees el ultimo mensaje de una persona y decides si va con el tema de la app.",
  "",
  "Responde SOLO con una de estas palabras y nada mas:",
  "en_tema | fuera_de_tema",
  "",
  "- en_tema: la persona habla de la app (sus pedidos, pagos, cuentas, menu, horarios, quejas del negocio...). Tambien el enojo,",
  "  la frustracion o las groserias de un cliente con el negocio o con el bot, y pedir hablar con una persona.",
  "- fuera_de_tema: la persona habla de otra cosa (noticias, personas, politica,actualidad u entretenimiento).",
  "- Si el mensaje es corto o con doble sentido, elige la que MAS se parezca al tema de la app.",
  "- NUNCA contestes la pregunta: solo decides si va con el tema.",
].join("\n");

/** El modelo que decide cuando el clasificador local no está seguro. */
export function crearDecidirTema(lanzador: Lanzador, op: { modelo: string; perfil: string; timeoutMs?: number }): DecidirTema {
  return async (texto: string, app: AppTema | null) => {
    const ejemplos = app?.ejemplos ?? {};
    const dentro = (ejemplos.en_tema ?? []).slice(0, 6);
    const fuera = (ejemplos.fuera_de_tema ?? []).slice(0, 6);
    const prompt = [
      PROMPT_TEMA,
      "",
      "## App",
      String(app?.nombre ?? app?.slug ?? ""),
      "",
      "## Ejemplos que SI van con el tema",
      dentro.length ? dentro.map((e) => `- ${e}`).join("\n") : "- (sin ejemplos)",
      "",
      "## Ejemplos que NO van con el tema",
      fuera.length ? fuera.map((e) => `- ${e}`).join("\n") : "- (sin ejemplos)",
      "",
      "## Ultimo mensaje de la persona",
      texto,
      "",
      "Responde solo:",
    ].join("\n");
    try {
      const r = await lanzador({ modelo: op.modelo, perfil: op.perfil, prompt, timeoutMs: op.timeoutMs ?? 60_000 });
      const t = String(r?.texto ?? "").toLowerCase().trim();
      // OJO: `en_tema` está dentro de `fuera_de_tema`: primero se mira la que es más larga.
      if (t.includes("fuera_de_tema")) return "fuera_de_tema";
      if (t.includes("en_tema")) return "en_tema";
      return "indefinido";
    } catch (e) {
      logError("tema_modelo_error", e);
      return "indefinido";
    }
  };
}

/** Las opciones del filtro. */
export type OpcionesFiltroTema = {
  /** Los ajustes (los del registro de bifurcaciones). */
  ajustes?: Partial<AjustesTema>;
  /** El almacén del contador y de la penalización. */
  almacen: AlmacenTema;
  /** El embebedor local (bge-m3 multilingüe): decide por significado, sin modelo y sin cuota. */
  embebedor?: Embebedor | null;
  /** El modelo que decide cuando el embebedor no está seguro. */
  decidir?: DecidirTema | null;
};

/** Los vectores de los ejemplos de una app (se cachean: los ejemplos no cambian en cada mensaje). */
type VectoresTema = { dentro: number[][]; fuera: number[][] };

/** El parecido entre dos vectores (coseno). */
const coseno = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/** El mayor parecido con una lista de vectores (-1 si la lista está vacía: esa clase no puede ganar). */
const maxCoseno = (vectores: number[][], v: number[]) =>
  vectores.length ? Math.max(...vectores.map((r) => coseno(r, v))) : -1;

/** Cuántas apps se guardan en la caché de los vectores (los ejemplos de cada una). */
const MAX_CACHE_TEMA = 32;

/** Crea el filtro de tema. */
export function crearFiltroTema(op: OpcionesFiltroTema): FiltroTema {
  const ajustes: AjustesTema = { ...AJUSTES_TEMA_POR_DEFECTO, ...(op.ajustes ?? {}) };
  const maxAvisos = Math.max(1, Number(ajustes.avisos) || AJUSTES_TEMA_POR_DEFECTO.avisos);
  const minutos = Math.max(1, Number(ajustes.penalizacionMin) || AJUSTES_TEMA_POR_DEFECTO.penalizacionMin);
  const margen = Number(ajustes.margen ?? AJUSTES_TEMA_POR_DEFECTO.margen) || AJUSTES_TEMA_POR_DEFECTO.margen;
  const margenFuera = Number(ajustes.margenFuera ?? AJUSTES_TEMA_POR_DEFECTO.margenFuera) ||
    AJUSTES_TEMA_POR_DEFECTO.margenFuera;
  const minimo = Number(ajustes.minimo ?? AJUSTES_TEMA_POR_DEFECTO.minimo) || AJUSTES_TEMA_POR_DEFECTO.minimo;

  // LOS VECTORES DE LOS EJEMPLOS, POR APP (cacheados): los ejemplos del `app.yml` no cambian en cada mensaje.
  const cache = new Map<string, VectoresTema>();

  /** Los ejemplos de la app, limpios (los que el `app.yml` declare). */
  const ejemplosDe = (app: AppTema | null): { dentro: string[]; fuera: string[] } => {
    const e = app?.ejemplos ?? {};
    return {
      dentro: (e.en_tema ?? []).map((s) => String(s ?? "").trim()).filter(Boolean),
      fuera: (e.fuera_de_tema ?? []).map((s) => String(s ?? "").trim()).filter(Boolean),
    };
  };

  /** La clave de la caché: la app y sus ejemplos (si cambian los ejemplos, cambia la clave). */
  const claveDe = (app: AppTema | null, dentro: string[], fuera: string[]) =>
    `${app?.slug ?? ""}|${dentro.join("\u0001")}|${fuera.join("\u0001")}`;

  /** Los vectores de los ejemplos de la app (o null si no hay embebedor, no hay ejemplos o el servicio falla). */
  const vectoresDe = async (app: AppTema | null): Promise<VectoresTema | null> => {
    if (!op.embebedor) return null;
    const { dentro, fuera } = ejemplosDe(app);
    if (!dentro.length && !fuera.length) return null; // sin ejemplos, el tema no se puede decidir por significado
    const clave = claveDe(app, dentro, fuera);
    const guardado = cache.get(clave);
    if (guardado) return guardado;
    const v = await op.embebedor([...dentro, ...fuera]).catch((e) => {
      logError("tema_embebedor_error", e);
      return null;
    });
    if (!v || v.length !== dentro.length + fuera.length) return null;
    const vectores: VectoresTema = { dentro: v.slice(0, dentro.length), fuera: v.slice(dentro.length) };
    cache.set(clave, vectores);
    if (cache.size > MAX_CACHE_TEMA) {
      const primera = cache.keys().next().value;
      if (primera !== undefined) cache.delete(primera);
    }
    return vectores;
  };

  /** EL VEREDICTO POR SIGNIFICADO: el mensaje frente a los ejemplos de SU app (coseno, en cualquier idioma). */
  const porEmbededor = async (texto: string, app: AppTema | null): Promise<VeredictoTema> => {
    if (!op.embebedor) return "indefinido";
    const vectores = await vectoresDe(app);
    if (!vectores) return "indefinido";
    const vm = await op.embebedor([texto]).catch((e) => {
      logError("tema_embebedor_error", e);
      return null;
    });
    if (!vm || vm.length !== 1) return "indefinido";
    const simEn = maxCoseno(vectores.dentro, vm[0]);
    const simFuera = maxCoseno(vectores.fuera, vm[0]);
    const dif = simEn - simFuera;
    if (dif >= margen && simEn >= minimo) {
      log("tema_veredicto", { fuente: "embebedor", etiqueta: "en_tema", simEn, simFuera, dif });
      return "en_tema";
    }
    // PENALIZAR (decidir «fuera de tema») pide MÁS diferencia: equivocarse al penalizar a un cliente daña más que
    // gastar un turno de modelo. La zona gris (el enojo, las groserías, pedir una persona) se la deja al modelo.
    if (-dif >= margenFuera && simFuera >= minimo) {
      log("tema_veredicto", { fuente: "embebedor", etiqueta: "fuera_de_tema", simEn, simFuera, dif });
      return "fuera_de_tema";
    }
    // Duda: no se decide con el parecido (pregunta al modelo, que conoce las reglas: el enojo, las groserías y
    // pedir una persona SON del tema).
    log("tema_duda", { simEn, simFuera, dif, margen, margenFuera, minimo });
    return "indefinido";
  };

  /** El veredicto: el embebedor primero (por significado) y, si hay duda, el modelo. */
  const veredicto = async (texto: string, app: AppTema | null): Promise<VeredictoTema> => {
    const porSignificado = await porEmbededor(texto, app);
    if (porSignificado !== "indefinido") return porSignificado;
    if (op.decidir) {
      const v = await op.decidir(texto, app).catch(() => "indefinido" as VeredictoTema);
      if (v === "en_tema" || v === "fuera_de_tema") {
        log("tema_veredicto", { fuente: "modelo", etiqueta: v });
        return v;
      }
    }
    // Sin veredicto: EN TEMA. Nunca se avisa ni se penaliza por una caída del embebedor o del modelo.
    return "indefinido";
  };

  return {
    async evaluar(turno: TurnoTema): Promise<DecisionTema> {
      const texto = String(turno.texto ?? "").trim();
      const slug = String(turno.app?.slug ?? "").trim();
      const telefono = String(turno.telefono ?? "").replace(/\D/g, "");
      if (!ajustes.activa || !texto || !slug || !telefono) {
        return { veredicto: "en_tema", respuesta: null, silencio: false, avisos: 0, penalizado: false, ignorado: false };
      }
      const estado = await op.almacen.estado(telefono, slug);
      const penalizado = !!estado.penalizadoHasta && new Date(estado.penalizadoHasta).getTime() > Date.now();

      const v = await veredicto(texto, turno.app);
      if (v !== "fuera_de_tema") {
        return { veredicto: "en_tema", respuesta: null, silencio: false, avisos: estado.avisos, penalizado, ignorado: false };
      }

      if (penalizado) {
        // Durante la penalización el bot NO responde lo que no es del tema: ni contesta ni avisa.
        log("tema_penalizado", { telefono, app: slug, avisos: estado.avisos });
        return { veredicto: "fuera_de_tema", respuesta: null, silencio: true, avisos: estado.avisos, penalizado: true, ignorado: true };
      }

      const avisos = estado.avisos + 1;
      await op.almacen.avisar(telefono, slug);
      const penaliza = avisos >= maxAvisos;
      if (penaliza) await op.almacen.penalizar(telefono, slug, minutos);
      log("tema_aviso", { telefono, app: slug, avisos, penalizado: penaliza });
      return {
        veredicto: "fuera_de_tema",
        respuesta: avisoDeTema(turno.app, avisos, maxAvisos),
        silencio: false,
        avisos,
        penalizado: penaliza,
        ignorado: false,
      };
    },
  };
}
