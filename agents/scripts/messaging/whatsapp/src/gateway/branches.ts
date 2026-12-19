/**
 * REGISTRO DE BIFURCACIONES: qué puede hacer el bot aparte de hablar, con qué modelo y con qué canal.
 *
 * El registro es un YAML (`config/branches.yml`, ruta en `WA_RAMAS`) para que añadir una lógica de negocio sea
 * «una entrada más», no un cambio de código: cada rama declara su acción (qué ejecuta el bot), el modelo con el que se lanza su sub-agente, su perfil dsh y los canales
 * en los que vale. La charla, la clasificación y las ramas de negocio usan el modelo del registro
 * (`minimax-m3` —MiniMax M3 sin razonamiento— con `qwen` de OpenRouter de respaldo) salvo el código, que no se
 * atiende aquí: se deriva a Telegram (agentes dsh).
 *
 * LA DETECCIÓN NO ES DE AQUÍ: la rama se decide por INTENCIÓN con el clasificador local (tarea `enrutador`, una
 * etiqueta por id de rama: añadir una rama = sus ejemplos en `datos/enrutador.jsonl` del clasificador) y, si duda,
 * con el modelo. No hay patrones de frases (dependerían del idioma).
 *
 * Ver `README.md` → «Bifurcaciones».
 */
import { parse } from "@std/yaml";
import { loadPersonalidad } from "../agent/personality.ts";

/** Los canales donde puede valer una rama. */
export type Canal = "whatsapp" | "telegram";

/** Qué hace el bot cuando la rama salta (el código la implementa; una rama sin acción solo conversa). */
export type Action =
  | "reportar_error"
  | "crear_pedido"
  | "crear_reserva"
  | "verificar_pago"
  | "reenviar_link"
  | "crear_pago"
  | "solicitar_factura"
  | "queja"
  | "consultar_estado"
  | "rechazar_codigo"
  | "acceso_enlace"
  | "actualizar_nombre"
  | "contacto_humano"
  | "ninguna";

/** Una rama del registro. */
export type Rama = {
  id: string;
  titulo: string;
  descripcion: string;
  /** Modelo (alias de `dsh-modelo`) con el que se lanza el sub-agente de la rama. */
  modelo: string;
  /**
   * LA PILA de la rama (alias o alias,alias): si el primero falla o no hay cuota, se prueba el siguiente.
   * Si la rama no la declara, hereda la de la charla (`charla.pila`): así todas contestan con MiniMax y, si no
   * hay cuota, con el respaldo de OpenRouter.
   */
  pila: string;
  /** Perfil dsh del sub-agente. */
  perfil: string;
  /** Canales en los que la rama vale. */
  canales: Canal[];
  /** Acción que ejecuta el bot. */
  accion: Action;
  /** Acción por canal (si el canal no está, `accion`): p. ej. por WhatsApp se rechaza y por Telegram se lanza. */
  accionPorCanal: Record<string, Action>;
  /** `iapp` de api-crm por defecto (la app.yml puede sobrescribirlo). */
  iapp: string | null;
  /** Si la rama necesita la API de api-crm. */
  api: boolean;
  /** Si la rama está activa. */
  activa: boolean;
  /** Instrucciones extra para el sub-agente. */
  instrucciones: string;
  /**
   * EL LINEAMIENTO DE LA RAMA: qué tiene que hacer el agente en este caso.
   *
   * NO está en el YAML (que solo lleva lo mecánico): se lee de `agents/assistant-cli/assistant-wpp.md`, en la sección
   * `### rama <id>`. Ahí lo escribe quien manda; el YAML no dice cómo se habla de cada cosa.
   */
  lineamiento: string;
};

/** Cómo se habla (la charla normal) y cómo se clasifica (el paso barato). */
export type Ajustes = {
  modelo: string;
  pila: string;
  perfil: string;
  timeoutMs: number;
};

/** Los ajustes del paso de clasificación: el modelo (respaldo) y el clasificador local (primero). */
export type AjustesClassification = Ajustes & {
  /** Si el paso de clasificación se usa. */
  activa: boolean;
  /** La base del clasificador local (el servicio HTTP de la máquina). */
  localUrl: string;
  /** El corte de la llamada al clasificador local (ms). */
  localTimeoutMs: number;
  /** Si se consulta el clasificador local antes de llamar al modelo. */
  localActivo: boolean;
};

/**
 * LOS AJUSTES DEL FILTRO DE TEMA: qué se avisa, cuántas veces y cuánto se calla el bot.
 *
 * Los valores por defecto son los del autor: TRES avisos y DOS HORAS de penalización.
 */
export type AjustesTopic = {
  /** Si el filtro está activo. */
  activa: boolean;
  /** Cuántos avisos se dan antes de penalizar. */
  avisos: number;
  /** Cuánto dura la penalización (minutos). */
  penalizacionMin: number;
  /** La diferencia de parecido (coseno) a partir de la cual el veredicto del embebedor es claro. */
  margen: number;
  /** La diferencia de parecido que hace falta para PENALIZAR (decidir «fuera de tema»): mayor que la de «en tema». */
  margenFuera: number;
  /** El parecido mínimo a un ejemplo de la clase que gana (si no llega, hay duda y decide el modelo). */
  minimo: number;
  /** El corte de la llamada al modelo que decide (ms). */
  timeoutMs: number;
};

/** El registro completo. */
export type RegistroRamas = {
  charla: Ajustes;
  clasificacion: AjustesClassification;
  tema: AjustesTopic;
  ramas: Rama[];
};

const list = (v: unknown): string[] => ((v ?? []) as unknown[]).map((x) => String(x).trim()).filter(Boolean);

const ACTIONS: Action[] = [
  "reportar_error",
  "crear_pedido",
  "crear_reserva",
  "verificar_pago",
  "reenviar_link",
  "crear_pago",
  "solicitar_factura",
  "queja",
  "consultar_estado",
  "rechazar_codigo",
  "acceso_enlace",
  "actualizar_nombre",
  "contacto_humano",
  "ninguna",
];

/** Ajustes de un bloque del YAML (`modelo` + `pila` opcional + `perfil` + `timeout_ms`). */
function settingsOf(d: Record<string, any>, def: Ajustes): Ajustes {
  const modelo = String(d?.modelo ?? def.modelo).trim();
  // La pila: la que declara el bloque; si declara modelo pero no pila, ese modelo solo; si no declara nada,
  // la del registro por defecto (con el respaldo).
  const pila = String(d?.pila ?? (d?.modelo ? modelo : def.pila)).trim();
  return {
    modelo,
    pila,
    perfil: String(d?.perfil ?? def.perfil).trim(),
    timeoutMs: Number(d?.timeout_ms ?? def.timeoutMs) || def.timeoutMs,
  };
}

/**
 * Lee el registro de un YAML (texto). Si el YAML está vacío o roto, devuelve el registro por defecto.
 *
 * `lineamientos` son los guidelines de cada rama (de `agents/assistant-cli/assistant-wpp.md`). Si no se pasan, cada
 * rama se queda con la `descripcion` del propio YAML (o vacía).
 */
export function readRegistry(text: string, lineamientos?: Map<string, string>): RegistroRamas {
  const def: RegistroRamas = {
    // LA CASCADA: primero MiniMax M3 (la llave con cuota la elige `minimax-elegir`) y, si no hay cuota o
    // falla por transporte, Qwen de OpenRouter.
    charla: { modelo: "minimax-m3", pila: "minimax-m3,nemo,nemo2,qwen", perfil: "dsh-whatsapp-minimax", timeoutMs: 180_000 },
    clasificacion: {
      modelo: "minimax-m3",
      pila: "minimax-m3,nemo,nemo2,qwen",
      perfil: "dsh-whatsapp-minimax",
      timeoutMs: 60_000,
      activa: true,
      localUrl: "http://127.0.0.1:8087",
      // El corte del clasificador local: con 1500 ms se caía con la carga del VPS y el modelo de respaldo
      // decidía de más (medido el 2-dic-2026: un «¿cuánto vale la burger?» acabó en la rama de código).
      localTimeoutMs: 4000,
      localActivo: true,
    },
    // EL FILTRO DE TEMA: tres avisos y dos horas de penalización (los del autor).
    tema: {
      activa: true,
      avisos: 3,
      penalizacionMin: 120,
      margen: 0.1,
      margenFuera: 0.2,
      minimo: 0.45,
      timeoutMs: 60_000,
    },
    ramas: [],
  };
  let crudo: unknown;
  try {
    crudo = parse(text);
  } catch {
    return def;
  }
  const d = (crudo ?? {}) as Record<string, any>;
  const charla = settingsOf(d["charla"] ?? {}, def.charla);
  // El bloque de clasificación: el modelo (respaldo) y el clasificador local (que va primero).
  const bloque = (d["clasificacion"] ?? {}) as Record<string, unknown>;
  const activa = bloque["activa"] as boolean | undefined;
  const localActive = bloque["local_activo"] as boolean | undefined;
  const localUrl = bloque["local_url"] as string | undefined;
  const localTimeoutMs = bloque["local_timeout_ms"] as number | undefined;
  const classification: AjustesClassification = {
    ...settingsOf(bloque, def.clasificacion),
    activa: activa !== false,
    localUrl: String(localUrl ?? def.clasificacion.localUrl).trim() || def.clasificacion.localUrl,
    localTimeoutMs: Number(localTimeoutMs ?? def.clasificacion.localTimeoutMs) ||
      def.clasificacion.localTimeoutMs,
    localActivo: localActive !== false,
  };
  // El bloque del filtro de tema: los avisos, la penalización y los umbrales del veredicto por significado.
  const bloqueTopic = (d["tema"] ?? {}) as Record<string, unknown>;
  const topicActiva = bloqueTopic["activa"] as boolean | undefined;
  const topic: AjustesTopic = {
    activa: topicActiva !== false,
    avisos: Number(bloqueTopic["avisos"] ?? def.tema.avisos) || def.tema.avisos,
    penalizacionMin: Number(bloqueTopic["penalizacion_min"] ?? def.tema.penalizacionMin) ||
      def.tema.penalizacionMin,
    margen: Number(bloqueTopic["margen"] ?? def.tema.margen) || def.tema.margen,
    margenFuera: Number(bloqueTopic["margen_fuera"] ?? def.tema.margenFuera) || def.tema.margenFuera,
    minimo: Number(bloqueTopic["minimo"] ?? def.tema.minimo) || def.tema.minimo,
    timeoutMs: Number(bloqueTopic["timeout_ms"] ?? def.tema.timeoutMs) || def.tema.timeoutMs,
  };
  const ramas: Rama[] = [];
  for (const r of (d["ramas"] ?? []) as Record<string, any>[]) {
    const id = String(r?.id ?? "").trim();
    if (!id) continue;
    const action = String(r?.accion ?? "ninguna") as Action;
    const porCanal: Record<string, Action> = {};
    for (const [canal, a] of Object.entries((r?.accion_por_canal ?? {}) as Record<string, string>)) {
      if (ACTIONS.includes(a as Action)) porCanal[canal] = a as Action;
    }
    const modelo = String(r?.modelo ?? charla.modelo).trim();
    ramas.push({
      id,
      titulo: String(r?.titulo ?? id),
      descripcion: String(r?.descripcion ?? ""),
      modelo,
      // La rama hereda la pila de la charla (MiniMax y, si no hay cuota, OpenRouter) si no declara la suya.
      pila: String(r?.pila ?? charla.pila).trim(),
      perfil: String(r?.perfil ?? charla.perfil).trim(),
      canales: list(r?.canales).filter((c): c is Canal => c === "whatsapp" || c === "telegram"),
      accion: ACTIONS.includes(action) ? action : "ninguna",
      accionPorCanal: porCanal,
      iapp: r?.iapp ? String(r.iapp) : null,
      api: r?.api === true,
      activa: r?.activa !== false,
      instrucciones: String(r?.instrucciones ?? ""),
      // El lineamiento manda: el `.md` de la personalidad. Sin él, la descripción del YAML.
      lineamiento: (lineamientos?.get(id) ?? String(r?.descripcion ?? "")).trim(),
    });
  }
  return { charla, clasificacion: classification, tema: topic, ramas };
}

/** Lee el registro de un fichero (si no existe, el registro por defecto). */
export function loadRegistry(route: string): RegistroRamas {
  try {
    return readRegistry(Deno.readTextFileSync(route), loadPersonalidad().ramas);
  } catch {
    return readRegistry("", loadPersonalidad().ramas);
  }
}

/** La rama con ese id (o null). */
export function ramaPorId(registry: RegistroRamas, id: string): Rama | null {
  return registry.ramas.find((r) => r.id === id) ?? null;
}

/** Las ramas que valen en un canal. */
export function ramasDelCanal(registry: RegistroRamas, canal: Canal): Rama[] {
  return registry.ramas.filter((r) => r.activa && r.canales.includes(canal));
}
