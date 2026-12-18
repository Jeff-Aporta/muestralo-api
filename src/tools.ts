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
 *
 * Los TIPOS y los Zod están en `src/schemas.ts`: aquí solo la lógica.
 */
import { z } from "zod";
import { ZInclude } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { Include, Where } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { Pojo } from "@Jeff-Aporta/DER/src/01-objects/pojo.ts";
import type { ServerController } from "@Jeff-Aporta/DER/src/02-controllers/server/controller.ts";
import type {
  ControllersPorSistema,
  DefParaHerramientas,
  Herramientas,
  PedidoGet,
  PedidoInsert,
  PedidoUpdate,
  PoliticaHerramientas,
  SesionHerramientas,
  VerboHerramienta,
} from "./schemas.ts";
import { ZGet, ZInsert, ZUpdate } from "./schemas.ts";

export { ZGet, ZInsert, ZUpdate } from "./schemas.ts";
export type {
  ControllersPorSistema,
  DefParaHerramientas,
  Herramientas,
  PedidoGet,
  PedidoInsert,
  PedidoUpdate,
  PoliticaHerramientas,
  Resultado,
  SesionHerramientas,
  VerboHerramienta,
} from "./schemas.ts";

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
  defs: Record<string, DefParaHerramientas>,
  politica?: PoliticaHerramientas,
  sesion?: SesionHerramientas,
): Herramientas {
  /** La columna de alcance de una entidad (undefined: sin alcance). Con alcance y sin sesión, se rechaza. */
  const alcanceDe = (sistema: string, entidad: string): string | undefined =>
    politica?.alcance?.[`${sistema}.${entidad}`];
  /** Si una fila cumple el alcance (compara como texto). */
  const cumple = (fila: Record<string, unknown>, columna: string): boolean =>
    String(fila[columna] ?? "") === sesion?.id;
  /** Busca el controller o devuelve el motivo del rechazo. */
  function buscar(
    verbo: VerboHerramienta,
    sistema: string,
    entidad: string,
  ): { motivo: string } | { controller: ServerController<Pojo> } {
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

  /** El `include` del pedido, validado con el Zod de DER (lo que no es un include, no se pide). */
  const includeDe = (pedido: { include?: Record<string, unknown> | undefined }): Include | undefined =>
    pedido.include === undefined ? undefined : ZInclude.parse(pedido.include);

  return {
    async get(entrada: unknown) {
      const leido = ZGet.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p: PedidoGet = leido.data;
      const b = buscar("get", p.sistema, p.entidad);
      if ("motivo" in b) return { ok: false, motivo: b.motivo };
      try {
        const c = b.controller;
        const col = alcanceDe(p.sistema, p.entidad);
        if (col && !sesion) return { ok: false, motivo: "Esta consulta exige una sesión identificada." };
        if (p.pks) {
          const pks = c.entity.zod.pk.parse(p.pks);
          const fila = await c.selectOne(c.entity.toPojo(pks), includeDe(p));
          const json = fila?.toJSON();
          const filas = json && (!col || cumple(json, col)) ? [json] : [];
          return { ok: true, filas, total: filas.length };
        }
        const where: Where = { ...p.where, ...(col ? { [col]: sesion?.id } : {}) };
        const filas = await c.select({ where, include: includeDe(p), limit: p.limite ?? 50 });
        return { ok: true, filas: filas.map((f) => f.toJSON()), total: filas.length };
      } catch (e) {
        return invalido(e);
      }
    },

    async insert(entrada: unknown) {
      const leido = ZInsert.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p: PedidoInsert = leido.data;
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

    async update(entrada: unknown) {
      const leido = ZUpdate.safeParse(entrada);
      if (!leido.success) return invalido(leido.error);
      const p: PedidoUpdate = leido.data;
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
