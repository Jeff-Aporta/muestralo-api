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
 *      `config/branches.yml` → `tema:`), el veredicto es ese: en cualquier idioma y sin listas de frases.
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
import { asData } from "../core/guard.ts";
import { log } from "../core/log.ts";
import { logFailure } from "../core/log.ts";
import { readJson } from "../core/json-file.ts";
import { writeJson } from "../core/json-file.ts";
import type { Embebedor } from "./clean-response.ts";
import type { Launcher } from "./launcher.ts";
import type { AjustesTopic } from "../gateway/branches.ts";

/** El veredicto del filtro: en tema, fuera de tema o indefinido (no se sabe). */
export type VerdictTopic = "en_tema" | "fuera_de_tema" | "indefinido";

/** La diferencia de parecido a partir de la cual el veredicto es CLARO (y no hace falta preguntar al modelo). */
export const MARGIN_TOPIC_POR_DEFECTO = 0.1;

/**
 * La diferencia de parecido que hace falta para PENALIZAR (decidir «fuera de tema»): es MAYOR que la de «en tema».
 *
 * POR QUÉ: equivocarse al penalizar a un cliente daña más que gastar un turno de modelo. Medido con el bge-m3 de
 * verdad (app `demo`): el enojo, las groserías y pedir una persona quedan entre -0,04 y +0,21 de diferencia,
 * y lo que está fuera de tema, entre -0,09 y -0,44: la zona gris se la deja al modelo, que conoce esas reglas.
 */
export const MARGIN_OUTSIDE_TOPIC_POR_DEFECTO = 0.2;

/** El parecido MÍNIMO a un ejemplo de la clase que gana: si no llega, hay duda y decide el modelo. */
export const MINIMO_TOPIC_POR_DEFECTO = 0.45;

/** Lo que el filtro sabe de la app (el tema y sus ejemplos reales). */
export type AppTopic = {
  slug: string;
  nombre?: string;
  ejemplos?: { en_tema?: string[]; fuera_de_tema?: string[] } | null;
};

/** El turno que se mira. */
export type TurnTopic = {
  /** Lo que escribió la persona. */
  texto: string;
  /** Quién lo escribió (el teléfono): con esto se cuenta y se penaliza. */
  telefono: string | null;
  /** La app que atiende (con ella se cuenta y se penaliza). */
  app: AppTopic | null;
};

/** Lo que decide el filtro con un turno. */
export type DecisionTopic = {
  /** El veredicto. */
  veredicto: VerdictTopic;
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
export type StateTopic = {
  /** Los avisos que lleva (los que ya se le dieron). */
  avisos: number;
  /** Hasta cuándo está penalizada (`null` = no está). */
  penalizadoHasta: string | null;
};

/** El almacén del contador y de la penalización (por usuario y por app). */
export type StorageTopic = {
  /** El estado de la persona en la app (y lo limpia si la penalización ya venció). */
  estado: (phone: string, app: string) => Promise<StateTopic>;
  /** Suma un aviso. */
  avisar: (phone: string, app: string) => Promise<StateTopic>;
  /** Empieza (o renueva) la penalización. */
  penalizar: (phone: string, app: string, minutes: number) => Promise<StateTopic>;
};

/** El filtro de tema. */
export type FilterTopic = {
  /** Mira un turno y decide: qué se responde, si se avisa y si se calla. */
  evaluar: (turn: TurnTopic) => Promise<DecisionTopic>;
};

/** El modelo que decide cuando el clasificador local no está seguro. */
export type DecideTopic = (text: string, app: AppTopic | null) => Promise<VerdictTopic>;

/** La clave del registro: usuario + app (el contador es de las dos cosas). */
export function keyTopic(phone: string, app: string): string {
  return `${String(phone ?? "").replace(/\D/g, "")}|${String(app ?? "").trim().toLowerCase()}`;
}

type Fichero = { registros: Record<string, StateTopic> };

/** Crea el almacén (un fichero JSON: sobrevive a un reinicio). */
export function createStorageTopic(route: string): StorageTopic {
  const read = async (): Promise<Fichero> => {
    const f = await readJson<Fichero>(route, { registros: {} });
    return { registros: (f.registros ?? {}) as Record<string, StateTopic> };
  };
  const write = async (f: Fichero): Promise<void> => {
    await writeJson(route, f);
  };
  /** El estado vivo de una clave (y limpia el registro si la penalización ya venció). */
  const vivo = async (f: Fichero, key: string): Promise<StateTopic> => {
    const r = f.registros[key];
    if (!r) return { avisos: 0, penalizadoHasta: null };
    const penalizadoUntil = r.penalizadoHasta ?? null;
    if (penalizadoUntil && new Date(penalizadoUntil).getTime() <= Date.now()) {
      // La penalización venció: el contador vuelve a cero (vuelven a valer tres avisos).
      const clean: StateTopic = { avisos: 0, penalizadoHasta: null };
      f.registros[key] = clean;
      await write(f);
      return clean;
    }
    return { avisos: Number(r.avisos ?? 0), penalizadoHasta: penalizadoUntil };
  };
  return {
    async estado(phone, app) {
      const f = await read();
      return await vivo(f, keyTopic(phone, app));
    },
    async avisar(phone, app) {
      const f = await read();
      const key = keyTopic(phone, app);
      const current = await vivo(f, key);
      const created: StateTopic = { ...current, avisos: current.avisos + 1 };
      f.registros[key] = created;
      await write(f);
      return created;
    },
    async penalizar(phone, app, minutes) {
      const f = await read();
      const key = keyTopic(phone, app);
      const current = await vivo(f, key);
      const created: StateTopic = {
        avisos: current.avisos,
        penalizadoHasta: new Date(Date.now() + Math.max(1, minutes) * 60_000).toISOString(),
      };
      f.registros[key] = created;
      await write(f);
      return created;
    },
  };
}

/** Los ajustes por defecto del filtro (los del autor: tres avisos y dos horas). */
export const DEFAULT_SETTINGS_TOPIC: AjustesTopic = {
  activa: true,
  avisos: 3,
  penalizacionMin: 120,
  margen: MARGIN_TOPIC_POR_DEFECTO,
  margenFuera: MARGIN_OUTSIDE_TOPIC_POR_DEFECTO,
  minimo: MINIMO_TOPIC_POR_DEFECTO,
  timeoutMs: 1500,
};

/**
 * EL AVISO DE TEMA: UNA sola oración, amable, que reencarrila al tema de la app. NO contesta lo que se preguntó.
 *
 * El último aviso (el tercero) dice además que es el último: la persona sabe a qué atenerse.
 */
export function topicNotice(app: AppTopic | null, avisos: number, maxAvisos: number): string {
  const name = String(app?.nombre ?? app?.slug ?? "").trim() || "este servicio";
  if (avisos >= maxAvisos) {
    return `Esta es la última vez que te lo recuerdo: solo respondo de ${name}, así que cuéntame lo que necesites de ${name}.`;
  }
  return `Esa pregunta no va con ${name} y prefiero no salirme del tema: cuéntame lo que necesites de ${name} y con gusto te ayudo.`;
}

/** El prompt del modelo que juzga si el mensaje va con el tema de la app. */
export const PROMPT_TOPIC = [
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
export function createDecideTopic(launcher: Launcher, op: { modelo: string; perfil: string; timeoutMs?: number }): DecideTopic {
  return async (text: string, app: AppTopic | null) => {
    const examples = app?.ejemplos ?? {};
    const inside = (examples.en_tema ?? []).slice(0, 6);
    const outside = (examples.fuera_de_tema ?? []).slice(0, 6);
    const prompt = [
      PROMPT_TOPIC,
      "",
      "## App",
      String(app?.nombre ?? app?.slug ?? ""),
      "",
      "## Ejemplos que SI van con el tema",
      inside.length ? inside.map((e) => `- ${e}`).join("\n") : "- (sin ejemplos)",
      "",
      "## Ejemplos que NO van con el tema",
      outside.length ? outside.map((e) => `- ${e}`).join("\n") : "- (sin ejemplos)",
      "",
      "## Ultimo mensaje de la persona",
      asData(text),
      "",
      "Responde solo:",
    ].join("\n");
    try {
      const r = await launcher({ modelo: op.modelo, perfil: op.perfil, prompt, timeoutMs: op.timeoutMs ?? 60_000 });
      const t = String(r?.texto ?? "").toLowerCase().trim();
      // OJO: `en_tema` está dentro de `fuera_de_tema`: primero se mira la que es más larga.
      if (t.includes("fuera_de_tema")) return "fuera_de_tema";
      if (t.includes("en_tema")) return "en_tema";
      return "indefinido";
    } catch (e) {
      logFailure("tema_modelo_error", e);
      return "indefinido";
    }
  };
}

/** Las opciones del filtro. */
export type OptionsFilterTopic = {
  /** Los ajustes (los del registro de bifurcaciones). */
  ajustes?: Partial<AjustesTopic>;
  /** El almacén del contador y de la penalización. */
  almacen: StorageTopic;
  /** El embebedor local (bge-m3 multilingüe): decide por significado, sin modelo y sin cuota. */
  embebedor?: Embebedor | null;
  /** El modelo que decide cuando el embebedor no está seguro. */
  decidir?: DecideTopic | null;
};

/** Los vectores de los ejemplos de una app (se cachean: los ejemplos no cambian en cada mensaje). */
type VectoresTopic = { dentro: number[][]; fuera: number[][] };

/** El parecido entre dos vectores (coseno). */
const coseno = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/** El mayor parecido con una lista de vectores (-1 si la lista está vacía: esa clase no puede ganar). */
const maxCoseno = (vectores: number[][], v: number[]) =>
  vectores.length ? Math.max(...vectores.map((r) => coseno(r, v))) : -1;

/** Cuántas apps se guardan en la caché de los vectores (los ejemplos de cada una). */
const MAX_CACHE_TOPIC = 32;

/** Crea el filtro de tema. */
export function createFilterTopic(op: OptionsFilterTopic): FilterTopic {
  const settings: AjustesTopic = { ...DEFAULT_SETTINGS_TOPIC, ...(op.ajustes ?? {}) };
  const maxAvisos = Math.max(1, Number(settings.avisos) || DEFAULT_SETTINGS_TOPIC.avisos);
  const minutes = Math.max(1, Number(settings.penalizacionMin) || DEFAULT_SETTINGS_TOPIC.penalizacionMin);
  const margin = Number(settings.margen ?? DEFAULT_SETTINGS_TOPIC.margen) || DEFAULT_SETTINGS_TOPIC.margen;
  const marginOutside = Number(settings.margenFuera ?? DEFAULT_SETTINGS_TOPIC.margenFuera) ||
    DEFAULT_SETTINGS_TOPIC.margenFuera;
  const minimo = Number(settings.minimo ?? DEFAULT_SETTINGS_TOPIC.minimo) || DEFAULT_SETTINGS_TOPIC.minimo;

  // LOS VECTORES DE LOS EJEMPLOS, POR APP (cacheados): los ejemplos del `app.yml` no cambian en cada mensaje.
  const cache = new Map<string, VectoresTopic>();

  /** Los ejemplos de la app, limpios (los que el `app.yml` declare). */
  const examplesOf = (app: AppTopic | null): { dentro: string[]; fuera: string[] } => {
    const e = app?.ejemplos ?? {};
    return {
      dentro: (e.en_tema ?? []).map((s) => String(s ?? "").trim()).filter(Boolean),
      fuera: (e.fuera_de_tema ?? []).map((s) => String(s ?? "").trim()).filter(Boolean),
    };
  };

  /** La clave de la caché: la app y sus ejemplos (si cambian los ejemplos, cambia la clave). */
  const keyOf = (app: AppTopic | null, inside: string[], outside: string[]) =>
    `${app?.slug ?? ""}|${inside.join("\u0001")}|${outside.join("\u0001")}`;

  /** Los vectores de los ejemplos de la app (o null si no hay embebedor, no hay ejemplos o el servicio falla). */
  const vectoresOf = async (app: AppTopic | null): Promise<VectoresTopic | null> => {
    if (!op.embebedor) return null;
    const { dentro: inside, fuera: outside } = examplesOf(app);
    if (!inside.length && !outside.length) return null; // sin ejemplos, el tema no se puede decidir por significado
    const key = keyOf(app, inside, outside);
    const saved = cache.get(key);
    if (saved) return saved;
    const v = await op.embebedor([...inside, ...outside]).catch((e) => {
      logFailure("tema_embebedor_error", e);
      return null;
    });
    if (!v || v.length !== inside.length + outside.length) return null;
    const vectores: VectoresTopic = { dentro: v.slice(0, inside.length), fuera: v.slice(inside.length) };
    cache.set(key, vectores);
    if (cache.size > MAX_CACHE_TOPIC) {
      const primera = cache.keys().next().value;
      if (primera !== undefined) cache.delete(primera);
    }
    return vectores;
  };

  /** EL VEREDICTO POR SIGNIFICADO: el mensaje frente a los ejemplos de SU app (coseno, en cualquier idioma). */
  const porEmbededor = async (text: string, app: AppTopic | null): Promise<VerdictTopic> => {
    if (!op.embebedor) return "indefinido";
    const vectores = await vectoresOf(app);
    if (!vectores) return "indefinido";
    const vm = await op.embebedor([text]).catch((e) => {
      logFailure("tema_embebedor_error", e);
      return null;
    });
    if (!vm || vm.length !== 1) return "indefinido";
    const simEn = maxCoseno(vectores.dentro, vm[0]);
    const simOutside = maxCoseno(vectores.fuera, vm[0]);
    const dif = simEn - simOutside;
    if (dif >= margin && simEn >= minimo) {
      log("tema_veredicto", { fuente: "embebedor", etiqueta: "en_tema", simEn, simFuera: simOutside, dif });
      return "en_tema";
    }
    // PENALIZAR (decidir «fuera de tema») pide MÁS diferencia: equivocarse al penalizar a un cliente daña más que
    // gastar un turno de modelo. La zona gris (el enojo, las groserías, pedir una persona) se la deja al modelo.
    if (-dif >= marginOutside && simOutside >= minimo) {
      log("tema_veredicto", { fuente: "embebedor", etiqueta: "fuera_de_tema", simEn, simFuera: simOutside, dif });
      return "fuera_de_tema";
    }
    // Duda: no se decide con el parecido (pregunta al modelo, que conoce las reglas: el enojo, las groserías y
    // pedir una persona SON del tema).
    log("tema_duda", { simEn, simFuera: simOutside, dif, margen: margin, margenFuera: marginOutside, minimo });
    return "indefinido";
  };

  /** El veredicto: el embebedor primero (por significado) y, si hay duda, el modelo. */
  const verdict = async (text: string, app: AppTopic | null): Promise<VerdictTopic> => {
    const porSignificado = await porEmbededor(text, app);
    if (porSignificado !== "indefinido") return porSignificado;
    if (op.decidir) {
      const v = await op.decidir(text, app).catch(() => "indefinido" as VerdictTopic);
      if (v === "en_tema" || v === "fuera_de_tema") {
        log("tema_veredicto", { fuente: "modelo", etiqueta: v });
        return v;
      }
    }
    // Sin veredicto: EN TEMA. Nunca se avisa ni se penaliza por una caída del embebedor o del modelo.
    return "indefinido";
  };

  return {
    async evaluar(turn: TurnTopic): Promise<DecisionTopic> {
      const text = String(turn.texto ?? "").trim();
      const slug = String(turn.app?.slug ?? "").trim();
      const phone = String(turn.telefono ?? "").replace(/\D/g, "");
      if (!settings.activa || !text || !slug || !phone) {
        return { veredicto: "en_tema", respuesta: null, silencio: false, avisos: 0, penalizado: false, ignorado: false };
      }
      const state = await op.almacen.estado(phone, slug);
      const penalizado = !!state.penalizadoHasta && new Date(state.penalizadoHasta).getTime() > Date.now();

      const v = await verdict(text, turn.app);
      if (v !== "fuera_de_tema") {
        return { veredicto: "en_tema", respuesta: null, silencio: false, avisos: state.avisos, penalizado, ignorado: false };
      }

      if (penalizado) {
        // Durante la penalización el bot NO responde lo que no es del tema: ni contesta ni avisa.
        log("tema_penalizado", { telefono: phone, app: slug, avisos: state.avisos });
        return { veredicto: "fuera_de_tema", respuesta: null, silencio: true, avisos: state.avisos, penalizado: true, ignorado: true };
      }

      const avisos = state.avisos + 1;
      await op.almacen.avisar(phone, slug);
      const penaliza = avisos >= maxAvisos;
      if (penaliza) await op.almacen.penalizar(phone, slug, minutes);
      log("tema_aviso", { telefono: phone, app: slug, avisos, penalizado: penaliza });
      return {
        veredicto: "fuera_de_tema",
        respuesta: topicNotice(turn.app, avisos, maxAvisos),
        silencio: false,
        avisos,
        penalizado: penaliza,
        ignorado: false,
      };
    },
  };
}
