/**
 * tools.ts — LAS HERRAMIENTAS DE LOS AGENTES: `get`, `insert` y `update` sobre los controllers de DER.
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
 * `agents/runbooks/der-tools.md`.
 *
 * Los TIPOS y los Zod están en `src/schemas.ts`: aquí solo la lógica.
 */
import { z } from "zod";
import { ZInclude } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { Include, Where } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { Pojo } from "@Jeff-Aporta/DER/src/01-objects/pojo.ts";
import type { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import type {
  ControllersBySystem,
  DefForTools,
  Tools,
  OrderGet,
  OrderInsert,
  OrderUpdate,
  ToolsPolicy,
  ToolsSession,
  ToolVerb,
} from "./schemas.ts";
import { ZGet, ZInsert, ZUpdate } from "./schemas.ts";

export { ZGet, ZInsert, ZUpdate } from "./schemas.ts";
export type {
  ControllersBySystem,
  DefForTools,
  Tools,
  OrderGet,
  OrderInsert,
  OrderUpdate,
  ToolsPolicy,
  Result,
  ToolsSession,
  ToolVerb,
} from "./schemas.ts";

/** Si la política permite `sistema.entidad` para un verbo (sin política, todo se permite). */
export function allowed(
  policy: ToolsPolicy | undefined,
  verbo: ToolVerb,
  system: string,
  entity: string,
): boolean {
  if (!policy) return true;
  const list = policy[verbo] ?? [];
  return list.includes(`${system}.${entity}`) || list.includes(`${system}.*`);
}

/**
 * Arma las herramientas sobre los controllers de DER.
 *
 * @param controllers los controllers del server (por sistema y entidad).
 * @param defs la definición de cada sistema (para saber qué entidades son `administrable`).
 * @param politica lo que el canal puede hacer (sin política: todo).
 */
export function toolsOf(
  controllers: ControllersBySystem,
  defs: Record<string, DefForTools>,
  policy?: ToolsPolicy,
  session?: ToolsSession,
): Tools {
  /** La columna de alcance de una entidad (undefined: sin alcance). Con alcance y sin sesión, se rechaza. */
  const scopeOf = (system: string, entity: string): string | undefined =>
    policy?.alcance?.[`${system}.${entity}`];
  /** Si una fila cumple el alcance (compara como texto). */
  const cumple = (row: Record<string, unknown>, columna: string): boolean =>
    String(row[columna] ?? "") === session?.id;
  /** Busca el controller o devuelve el motivo del rechazo. */
  function search(
    verbo: ToolVerb,
    system: string,
    entity: string,
  ): { motivo: string } | { controller: ServerController<Pojo> } {
    if (!allowed(policy, verbo, system, entity)) {
      return { motivo: `El canal no tiene permitido «${verbo}» sobre ${system}.${entity}.` };
    }
    const controller = controllers[system]?.[entity];
    if (!controller) return { motivo: `No existe la entidad ${system}.${entity}.` };
    if (verbo !== "get" && defs[system]?.entities?.[entity]?.administrable !== true) {
      return { motivo: `La entidad ${system}.${entity} no admite escrituras.` };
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

  /** El `include` del pedido, validado con el Zod de DER (lo que no es un include, no se pide). */
  const includeOf = (pedido: { include?: Record<string, unknown> | undefined }): Include | undefined =>
    pedido.include === undefined ? undefined : ZInclude.parse(pedido.include);

  return {
    async get(input: unknown) {
      const read = ZGet.safeParse(input);
      if (!read.success) return invalido(read.error);
      const p: OrderGet = read.data;
      const b = search("get", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = scopeOf(p.sistema, p.entidad);
        if (col && !session) return { ok: false, motivo: "Esta consulta exige una sesión identificada." };
        if (p.pks) {
          const pks = c.entity.zod.pk.parse(p.pks);
          const row = await c.selectOne(c.entity.toPojo(pks), includeOf(p));
          const json = row?.toJSON();
          const rows = json && (!col || cumple(json, col)) ? [json] : [];
          return { ok: true, filas: rows, total: rows.length };
        }
        const where: Where = { ...p.where, ...(col ? { [col]: session?.id } : {}) };
        const rows = await c.select({ where, include: includeOf(p), limit: p.limite ?? 50 });
        return { ok: true, filas: rows.map((f) => f.toJSON()), total: rows.length };
      } catch (e) {
        return invalido(e);
      }
    },

    async insert(input: unknown) {
      const read = ZInsert.safeParse(input);
      if (!read.success) return invalido(read.error);
      const p: OrderInsert = read.data;
      const b = search("insert", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = scopeOf(p.sistema, p.entidad);
        if (col && !session) return { ok: false, motivo: "Esta escritura exige una sesión identificada." };
        const data = c.entity.zod.insert.parse({ ...p.datos, ...(col ? { [col]: session?.id } : {}) });
        const row = await c.insertOne(c.entity.toPojo(data));
        return { ok: true, fila: row.toJSON() };
      } catch (e) {
        return invalido(e);
      }
    },

    async update(input: unknown) {
      const read = ZUpdate.safeParse(input);
      if (!read.success) return invalido(read.error);
      const p: OrderUpdate = read.data;
      const b = search("update", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = scopeOf(p.sistema, p.entidad);
        if (col && !session) return { ok: false, motivo: "Esta escritura exige una sesión identificada." };
        if (col) {
          if (col in p.cambios) return { ok: false, motivo: `El campo «${col}» no se puede cambiar desde este canal.` };
          const current = await c.selectOne(c.entity.toPojo(c.entity.zod.pk.parse(p.pks)), undefined);
          if (!current || !cumple(current.toJSON(), col)) {
            return { ok: false, motivo: "No existe el registro que se quiere modificar." };
          }
        }
        const data = c.entity.zod.update.parse({ ...p.cambios, ...p.pks });
        const row = await c.updateOne(c.entity.toPojo(data));
        if (!row) return { ok: false, motivo: "No existe el registro que se quiere modificar." };
        return { ok: true, fila: row.toJSON() };
      } catch (e) {
        return invalido(e);
      }
    },
  };
}
