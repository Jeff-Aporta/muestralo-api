/**
 * herramientas.ts — LAS HERRAMIENTAS DE LOS AGENTES: `get`, `insert` y `update` sobre los controllers de DER.
 *
 * Las usa el asistente (WhatsApp o Telegram) y cualquier script de agente. Reglas:
 *
 * 1. **Todo pasa por los controllers del server** (los que entrega `definiciones` del punto de acceso único,
 *    `src/index.ts`). Nunca por SQL ni por la base de datos.
 * 2. **Todo se valida con el Zod de la entidad** (`entity.zod`): lo que no encaja, no se escribe.
 * 3. **Una política decide qué puede hacer cada canal** (`PoliticaHerramientas`): lo que no está permitido
 *    expresamente se rechaza. Sin política, nada se restringe (uso administrativo, de confianza).
 * 4. **Solo se escribe en entidades `administrable`**; las demás se rechazan aunque la política las permita.
 * 5. **El alcance** (`politica.alcance`): con él, un canal de cara al cliente solo ve y toca las filas de SU sesión.
 *
 * Cada verbo devuelve `{ ok, ... }` (nunca lanza por un rechazo): el agente lee el motivo y se lo explica a la
 * persona. Las recetas de uso (consultar un pedido, crear un pedido, modificar una cita) están en
 * `agents/runbooks/herramientas-der.md`.
 */
import type { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import type { ServerPluginDef } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { z } from "zod";

/** Los controllers por sistema (plugin) y entidad: lo que devuelve `definiciones(...).controllers`. */
export type ControllersPorSistema = Record<string, Record<string, ServerController<any>>>;

/** Los verbos de las herramientas. */
export type VerboHerramienta = "get" | "insert" | "update";

/**
 * Qué se permite. Cada lista tiene entradas `sistema.entidad` (o `sistema.*` para todas las del sistema).
 * Lo que no figura, se rechaza.
 */
export type PoliticaHerramientas = Partial<Record<VerboHerramienta, readonly string[]>> & {
  /**
   * El ALCANCE por entidad (`sistema.entidad` → columna): la columna que debe valer lo mismo que el id de la
   * sesión. Con alcance, el canal solo ve y toca SUS filas: el `get` filtra por esa columna, el `insert` la fija
   * (aunque el cliente mande otra) y el `update` solo modifica filas que cumplen (y no deja cambiar la columna).
   */
  alcance?: Record<string, string> | undefined;
};

/** La sesión de quien habla con el canal (su id es lo que el alcance exige). */
export type SesionHerramientas = { id: string };

/** Zod del pedido de lectura. */
export const ZGet = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  /** Las llaves primarias: si vienen, se consulta UN registro. */
  pks: z.record(z.string(), z.unknown()).optional(),
  /** Un filtro de igualdad por columna (para listar). */
  where: z.record(z.string(), z.unknown()).optional(),
  /** Las relaciones que se piden junto con la fila (`{ lineas: true }`). */
  include: z.record(z.string(), z.unknown()).optional(),
  /** Tope de filas al listar (1 a 200; por defecto 50). */
  limite: z.number().int().min(1).max(200).optional(),
});
/** El pedido de lectura. */
export type PedidoGet = z.infer<typeof ZGet>;

/** Zod del pedido de creación. */
export const ZInsert = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  datos: z.record(z.string(), z.unknown()),
});
/** El pedido de creación. */
export type PedidoInsert = z.infer<typeof ZInsert>;

/** Zod del pedido de modificación. */
export const ZUpdate = z.strictObject({
  sistema: z.string().min(1),
  entidad: z.string().min(1),
  pks: z.record(z.string(), z.unknown()),
  cambios: z.record(z.string(), z.unknown()),
});
/** El pedido de modificación. */
export type PedidoUpdate = z.infer<typeof ZUpdate>;

/** Lo que devuelven las herramientas: o `ok` con el dato, o `ok: false` con el motivo. */
export type Resultado<T> = ({ ok: true } & T) | { ok: false; motivo: string; detalle?: unknown };

/** Las herramientas armadas. */
export type Herramientas = {
  get(pedido: PedidoGet): Promise<Resultado<{ filas: unknown[]; total: number }>>;
  insert(pedido: PedidoInsert): Promise<Resultado<{ fila: unknown }>>;
  update(pedido: PedidoUpdate): Promise<Resultado<{ fila: unknown }>>;
};

/** Si la política permite `sistema.entidad` para un verbo (sin política, todo se permite). */
export function permitido(
  politica: PoliticaHerramientas | undefined,
  verbo: VerboHerramienta,
  sistema: string,
  entidad: string,
): boolean {
  if (!politica) return true;
  const lista = politica[verbo] ?? [];
  return lista.includes(`${sistema}.${entidad}`) || lista.includes(`${sistema}.*`);
}

/**
 * Arma las herramientas sobre los controllers de DER.
 *
 * @param controllers los controllers del server (por sistema y entidad).
 * @param defs la definición de cada sistema (para saber qué entidades son `administrable`).
 * @param politica lo que el canal puede hacer (sin política: todo).
 */
export function herramientasDe(
  controllers: ControllersPorSistema,
  defs: Record<string, ServerPluginDef>,
  politica?: PoliticaHerramientas,
  sesion?: SesionHerramientas,
): Herramientas {
  /** La columna de alcance de una entidad (undefined: sin alcance). Con alcance y sin sesión, se rechaza. */
  const alcanceDe = (sistema: string, entidad: string): string | undefined =>
    politica?.alcance?.[`${sistema}.${entidad}`];
  /** Si una fila cumple el alcance (compara como texto). */
  const cumple = (fila: unknown, columna: string): boolean =>
    String((fila as Record<string, unknown>)[columna] ?? "") === sesion?.id;
  /** Busca el controller o devuelve el motivo del rechazo. */
  function buscar(
    verbo: VerboHerramienta,
    sistema: string,
    entidad: string,
  ): { motivo: string } | { controller: ServerController<any> } {
    if (!permitido(politica, verbo, sistema, entidad)) {
      return { motivo: `El canal no tiene permitido «${verbo}» sobre ${sistema}.${entidad}.` };
    }
    const controller = controllers[sistema]?.[entidad];
    if (!controller) return { motivo: `No existe la entidad ${sistema}.${entidad}.` };
    if (verbo !== "get" && defs[sistema]?.entities?.[entidad]?.administrable !== true) {
      return { motivo: `La entidad ${sistema}.${entidad} no admite escrituras.` };
    }
    return { controller };
  }

  /** Convierte un fallo de validación en un rechazo legible. */
  const invalido = (e: unknown): { ok: false; motivo: string; detalle?: unknown } =>
    e instanceof z.ZodError
      ? {
        ok: false,
        motivo: "Los datos no son válidos.",
        detalle: e.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      }
      : { ok: false, motivo: e instanceof Error ? e.message : String(e) };

  return {
    async get(entrada) {
      const leido = ZGet.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p = leido.data;
      const b = buscar("get", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = alcanceDe(p.sistema, p.entidad);
        if (col && !sesion) return { ok: false, motivo: "Esta consulta exige una sesión identificada." };
        if (p.pks) {
          const pks = c.entity.zod.pk.parse(p.pks);
          const fila = await c.selectOne(c.entity.toPojo(pks), p.include as never);
          const json = fila?.toJSON();
          const filas = json && (!col || cumple(json, col)) ? [json] : [];
          return { ok: true, filas, total: filas.length };
        }
        const filas = await c.select({
          where: { ...p.where, ...(col ? { [col]: sesion?.id } : {}) } as never,
          include: p.include as never,
          limit: p.limite ?? 50,
        });
        return { ok: true, filas: filas.map((f) => f.toJSON()), total: filas.length };
      } catch (e) {
        return invalido(e);
      }
    },

    async insert(entrada) {
      const leido = ZInsert.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p = leido.data;
      const b = buscar("insert", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = alcanceDe(p.sistema, p.entidad);
        if (col && !sesion) return { ok: false, motivo: "Esta escritura exige una sesión identificada." };
        const datos = c.entity.zod.insert.parse({ ...p.datos, ...(col ? { [col]: sesion?.id } : {}) });
        const fila = await c.insertOne(c.entity.toPojo(datos));
        return { ok: true, fila: fila.toJSON() };
      } catch (e) {
        return invalido(e);
      }
    },

    async update(entrada) {
      const leido = ZUpdate.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p = leido.data;
      const b = buscar("update", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = alcanceDe(p.sistema, p.entidad);
        if (col && !sesion) return { ok: false, motivo: "Esta escritura exige una sesión identificada." };
        if (col) {
          if (col in p.cambios) return { ok: false, motivo: `El campo «${col}» no se puede cambiar desde este canal.` };
          const actual = await c.selectOne(c.entity.toPojo(c.entity.zod.pk.parse(p.pks)), undefined);
          if (!actual || !cumple(actual.toJSON(), col)) {
            return { ok: false, motivo: "No existe el registro que se quiere modificar." };
          }
        }
        const datos = c.entity.zod.update.parse({ ...p.cambios, ...p.pks });
        const fila = await c.updateOne(c.entity.toPojo(datos));
        if (!fila) return { ok: false, motivo: "No existe el registro que se quiere modificar." };
        return { ok: true, fila: fila.toJSON() };
      } catch (e) {
        return invalido(e);
      }
    },
  };
}
