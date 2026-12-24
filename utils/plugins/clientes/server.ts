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
 * const c = await clientes.registrar({ iapp: "tienda", nombre: "Ana", contacto: { canal: "wpp", valor: "573001234567" } });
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
import { ahora, idNuevo, validado } from "@Jeff-Aporta/DER/src/03-plugins/00-common/tables.ts";
import { filaPorPk, filasDe, guardarFila } from "../tablas.ts";
import { clientesPlugin } from "./index.ts";
import {
  type CanalCliente,
  type Cliente,
  type ClienteInput,
  type ContactoCliente,
  type ContextoCliente,
  type ContextoInput,
  type FichaCliente,
  type VerbosClientes,
  ZCanalCliente,
  ZClienteFila,
  ZClienteInput,
  ZContactoClienteFila,
  ZContextoClienteFila,
  ZContextoInput,
} from "./schemas.ts";

export * from "./index.ts";

/** El cliente de una app que tiene ese contacto (null si no hay). */
async function porContacto(
  plugin: ServerPlugin,
  iapp: string,
  canal: CanalCliente,
  valor: string,
): Promise<Cliente | null> {
  const consulta: QuerySpec<ContactoCliente> = { where: { canal, valor }, pageSize: 50 };
  const contactos = await filasDe(plugin, "contactos", consulta, ZContactoClienteFila);
  for (const c of contactos) {
    const cliente = await filaPorPk(plugin, "clientes", { icliente: c.icliente }, ZClienteFila);
    if (cliente && cliente.iapp === iapp) return cliente;
  }
  return null;
}

/** Alta (o actualización por contacto) de un cliente. */
async function registrar(plugin: ServerPlugin, input: ClienteInput): Promise<Cliente> {
  const d = validado(ZClienteInput, input);
  const previo = d.contacto ? await porContacto(plugin, d.iapp, d.contacto.canal, d.contacto.valor) : null;
  const icliente = previo?.icliente ?? idNuevo();
  const datos: Record<string, unknown> = {
    iapp: d.iapp,
    nombre: d.nombre,
    fhcre: previo?.fhcre ?? ahora(),
    fhult: ahora(),
    bactivo: previo?.bactivo ?? true,
  };
  if (d.tdocumento !== undefined) datos["tdocumento"] = d.tdocumento;
  if (d.documento !== undefined) datos["documento"] = d.documento;
  if (d.jperfil !== undefined) datos["jperfil"] = d.jperfil;
  if (d.jmapa !== undefined) datos["jmapa"] = d.jmapa;
  const cliente = await guardarFila(plugin, "clientes", { icliente }, datos, ZClienteFila);
  if (d.contacto && !previo) {
    await guardarFila(plugin, "contactos", { icontacto: idNuevo() }, {
      icliente,
      canal: d.contacto.canal,
      valor: d.contacto.valor,
      bprincipal: true,
      bverificado: false,
      fhcre: ahora(),
    }, ZContactoClienteFila);
  }
  return cliente;
}

/** El cliente con sus contactos y contextos. */
async function ficha(plugin: ServerPlugin, icliente: string): Promise<FichaCliente | null> {
  const cliente = await filaPorPk(plugin, "clientes", { icliente }, ZClienteFila);
  if (!cliente) return null;
  const consultaContactos: QuerySpec<ContactoCliente> = { where: { icliente }, pageSize: 200 };
  const contactos = await filasDe(plugin, "contactos", consultaContactos, ZContactoClienteFila);
  const consultaContextos: QuerySpec<ContextoCliente> = { where: { icliente }, orderBy: ["-fhcre"], pageSize: 200 };
  const contextos = await filasDe(plugin, "contextos", consultaContextos, ZContextoClienteFila);
  return { cliente, contactos, contextos };
}

/** Anota un contexto (resumen, embedding, mapa o nota) de un cliente que existe. */
async function anotarContexto(plugin: ServerPlugin, input: ContextoInput): Promise<ContextoCliente> {
  const d = validado(ZContextoInput, input);
  if (!(await filaPorPk(plugin, "clientes", { icliente: d.icliente }, ZClienteFila))) {
    throw new ValidationError(`El cliente "${d.icliente}" no existe`);
  }
  return guardarFila(plugin, "contextos", { icontexto: idNuevo() }, {
    icliente: d.icliente,
    tipo: d.tipo,
    texto: d.texto ?? null,
    jdatos: d.jdatos ?? null,
    modelo: d.modelo ?? null,
    fhcre: ahora(),
  }, ZContextoClienteFila);
}

/** Los verbos del plugin, atados a un plugin armado (lo que `setup` y `crearClientes` le cuelgan). */
function verbosDe(plugin: ServerPlugin): VerbosClientes {
  return {
    registrar: (input) => registrar(plugin, input),
    porContacto: (iapp, canal, valor) => porContacto(plugin, iapp, canal, valor),
    ficha: (icliente) => ficha(plugin, icliente),
    anotarContexto: (input) => anotarContexto(plugin, input),
  };
}

/** JSON del server de clientes: `clientesPlugin` + handlers + verbos de servidor + seed. */
export const clientesServer: ServerPluginDef = Obj.insert(clientesPlugin, {
  entities: {
    contactos: { indexes: [{ columns: ["canal", "valor"], name: "ix_clientes_contactos_canal_valor" }] },
    contextos: { indexes: [{ columns: ["icliente", "tipo"], name: "ix_clientes_contextos_cliente" }] },
  },
  irregularPaths: {
    porContacto: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<Cliente | null> {
        const iapp = i.query.get("iapp");
        const canal = i.query.get("canal");
        const valor = i.query.get("valor");
        if (!iapp || !canal || !valor) throw new ValidationError("Faltan `iapp`, `canal` o `valor`");
        return porContacto(this, iapp, validado(ZCanalCliente, canal), valor);
      },
    },
    ficha: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<FichaCliente | null> {
        const icliente = i.query.get("icliente");
        if (!icliente) throw new ValidationError("Falta `icliente`");
        return ficha(this, icliente);
      },
    },
    registrar: {
      handler(this: ServerPlugin, i: ExtraRouteInput): Promise<Cliente> {
        return registrar(this, validado(ZClienteInput, i.body));
      },
    },
  },
  /** En el server, los verbos son métodos directos (sin HTTP). */
  setup(this: ServerPlugin) {
    Object.assign(this, verbosDe(this));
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
export function crearClientes(runtime: ServerPluginRuntime): ServerPlugin & VerbosClientes {
  const plugin = createServer(clientesServer, runtime);
  return Object.assign(plugin, verbosDe(plugin));
}
