/**
 * Plugin de clientes (lado servidor): los verbos del DER de clientes.
 *
 * QUÉ GARANTIZA (lo observable):
 * - `registrar` es IDEMPOTENTE por contacto: si el contacto (app, canal, valor) ya es de un cliente, lo actualiza y
 *   devuelve ese mismo cliente; no crea otro.
 * - `porContacto` reconoce al cliente que escribe y NUNCA lo busca entre las de otra app.
 * - `ficha` devuelve al cliente con sus contactos y contextos (o `null`).
 * - `seed()` crea las tablas en el motor que sea.
 *
 * ```ts
 * const clientes = crearClientes({ db });
 * await clientes.seed();
 * const c = await clientes.registrar({ iapp: "tienda", nombre: "Ana", contacto: { canal: "wpp", valor: "573000001003" } });
 * ```
 */
import { Obj, ValidationError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import type { QuerySpec } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type {
  ExtraRouteInput,
  ServerPlugin,
  ServerPluginDef,
  ServerPluginRuntime,
} from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ahora, idNuevo, validado } from "@Jeff-Aporta/DER/src/03-plugins/common/tablas.ts";
import { rowPorPk, rowsOf, saveRow } from "../tables.ts";
import { clientsPlugin } from "./index.ts";
import {
  type ClientChannel,
  type Client,
  type ClientInput,
  type CustomerContact,
  type CustomerContext,
  type ContextInput,
  type ClientRecord,
  type ClientVerbs,
  ZClientChannel,
  ZClientRow,
  ZClientInput,
  ZClientContactRow,
  ZClientContextRow,
  ZContextInput,
} from "./schemas.ts";

export * from "./index.ts";

/** El cliente de una app que tiene ese contacto (null si no hay). */
async function porContact(
  plugin: ServerPlugin,
  iapp: string,
  canal: ClientChannel,
  value: string,
): Promise<Client | null> {
  const query: QuerySpec<CustomerContact> = { where: { canal, valor: value }, pageSize: 50 };
  const contacts = await rowsOf(plugin, "contactos", query, ZClientContactRow);
  for (const c of contacts) {
    const client = await rowPorPk(plugin, "clientes", { icliente: c.icliente }, ZClientRow);
    if (client && client.iapp === iapp) return client;
  }
  return null;
}

/** Alta (o actualización por contacto) de un cliente. */
async function register(plugin: ServerPlugin, input: ClientInput): Promise<Client> {
  const d = validado(ZClientInput, input);
  const previo = d.contacto ? await porContact(plugin, d.iapp, d.contacto.canal, d.contacto.valor) : null;
  const icliente = previo?.icliente ?? idNuevo();
  const data: Record<string, unknown> = {
    iapp: d.iapp,
    nombre: d.nombre,
    fhcre: previo?.fhcre ?? ahora(),
    fhult: ahora(),
    bactivo: previo?.bactivo ?? true,
  };
  if (d.tdocumento !== undefined) data["tdocumento"] = d.tdocumento;
  if (d.documento !== undefined) data["documento"] = d.documento;
  if (d.jperfil !== undefined) data["jperfil"] = d.jperfil;
  if (d.jmapa !== undefined) data["jmapa"] = d.jmapa;
  const client = await saveRow(plugin, "clientes", { icliente }, data, ZClientRow);
  if (d.contacto && !previo) {
    await saveRow(plugin, "contactos", { icontacto: idNuevo() }, {
      icliente,
      canal: d.contacto.canal,
      valor: d.contacto.valor,
      bprincipal: true,
      bverificado: false,
      fhcre: ahora(),
    }, ZClientContactRow);
  }
  return client;
}

/** El cliente con sus contactos y contextos. */
async function ficha(plugin: ServerPlugin, icliente: string): Promise<ClientRecord | null> {
  const client = await rowPorPk(plugin, "clientes", { icliente }, ZClientRow);
  if (!client) return null;
  const queryContacts: QuerySpec<CustomerContact> = { where: { icliente }, pageSize: 200 };
  const contacts = await rowsOf(plugin, "contactos", queryContacts, ZClientContactRow);
  const queryContexts: QuerySpec<CustomerContext> = { where: { icliente }, orderBy: ["-fhcre"], pageSize: 200 };
  const contexts = await rowsOf(plugin, "contextos", queryContexts, ZClientContextRow);
  return { cliente: client, contactos: contacts, contextos: contexts };
}

/** Anota un contexto (resumen, embedding, mapa o nota) de un cliente que existe. */
async function anotarContext(plugin: ServerPlugin, input: ContextInput): Promise<CustomerContext> {
  const d = validado(ZContextInput, input);
  if (!(await rowPorPk(plugin, "clientes", { icliente: d.icliente }, ZClientRow))) {
    throw new ValidationError(`El cliente "${d.icliente}" no existe`);
  }
  return saveRow(plugin, "contextos", { icontexto: idNuevo() }, {
    icliente: d.icliente,
    tipo: d.tipo,
    texto: d.texto ?? null,
    jdatos: d.jdatos ?? null,
    modelo: d.modelo ?? null,
    fhcre: ahora(),
  }, ZClientContextRow);
}

/** Los verbos del plugin, atados a un plugin armado (lo que `setup` y `crearClientes` le cuelgan). */
function verbosOf(plugin: ServerPlugin): ClientVerbs {
  return {
    registrar: (input) => register(plugin, input),
    porContacto: (iapp, canal, value) => porContact(plugin, iapp, canal, value),
    ficha: (icliente) => ficha(plugin, icliente),
    anotarContexto: (input) => anotarContext(plugin, input),
  };
}

/** JSON del server de clientes: `clientesPlugin` + handlers + verbos de servidor + seed. */
export const clientsServer: ServerPluginDef = Obj.insert(clientsPlugin, {
  entities: {
    contactos: { indexes: [{ columns: ["canal", "valor"], name: "ix_clientes_contactos_canal_valor" }] },
    contextos: { indexes: [{ columns: ["icliente", "tipo"], name: "ix_clientes_contextos_cliente" }] },
  },
  irregularPaths: {
    porContacto: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<Client | null> {
        const iapp = i.query.get("iapp");
        const canal = i.query.get("canal");
        const value = i.query.get("valor");
        if (!iapp || !canal || !value) throw new ValidationError("Faltan `iapp`, `canal` o `valor`");
        return porContact(this, iapp, validado(ZClientChannel, canal), value);
      },
    },
    ficha: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<ClientRecord | null> {
        const icliente = i.query.get("icliente");
        if (!icliente) throw new ValidationError("Falta `icliente`");
        return ficha(this, icliente);
      },
    },
    registrar: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<Client> {
        return register(this, validado(ZClientInput, i.body));
      },
    },
  },
  /** En el server, los verbos son métodos directos (sin HTTP). */
  setup(this: ServerPlugin) {
    Object.assign(this, verbosOf(this));
  },
  /** Crea sus tablas (y les suma columnas nuevas) en cualquier motor. */
  async seed(this: ServerPlugin) {
    for (const c of this.list) {
      await c.seed();
      await c.syncSchema({ keepExtra: true });
    }
  },
});

/** `createServer(clientesServer, runtime)` con los verbos tipados. */
export function createClients(runtime: ServerPluginRuntime): ServerPlugin & ClientVerbs {
  const plugin = createServer(clientsServer, runtime);
  return Object.assign(plugin, verbosOf(plugin));
}

/** @deprecated Renombrado a `clientsPlugin` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { clientsPlugin as clientesPlugin };
/** @deprecated Renombrado a `clientsServer` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { clientsServer as clientesServer };
/** @deprecated Renombrado a `createClients` (migración de idioma, 11-dic-2026). Se retira en la Ola 6. */
export { createClients as crearClientes };
