/**
 * Plugin de clientes: el JSON TRANSVERSAL del DER de los clientes de una app.
 *
 * Toda app tiene que saber quién es su cliente (para atenderlo, para no mezclar sus datos con los de otro y para darle
 * contexto al asistente). Es igual en todas las apps: por eso vive en `utils/` (los transversales de `muestralo-api`) y se
monta en cualquier API.
 * La base maestra (`muestralo-full/apps/db`) lo usa para tener a **todos** los clientes de **todas** las apps.
 *
 *   clientes_clientes  (icliente, iapp, nombre, tdocumento, documento, jperfil, jmapa, bactivo, fhcre, fhult)
 *   clientes_contactos (icontacto, icliente, canal, valor, bprincipal, bverificado, fhcre)
 *   clientes_contextos (icontexto, icliente, tipo, texto, jdatos, modelo, fhcre)
 *
 * Rutas (`protected`): `GET clientes/por-contacto` (¿quién es el que escribe desde este número?), `GET clientes/ficha` y
 * `POST clientes/registrar`. Las entidades no se publican por CRUD: el plugin las sirve por sus rutas.
 *
 * ```ts
 * const clientes = createClient(clientesPlugin, { baseUrl: "/api", headers: auth.headers });
 * const c = await clientes.porContacto({ iapp: "tienda", canal: "wpp", valor: "573001234567" });
 * ```
 */
import { listar, pk, security } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import type { ClientPlugin } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import type { PluginJson } from "../schemas.ts";
import {
  CANALES_CLIENTE,
  type Cliente,
  type ClienteInput,
  type FichaCliente,
  type QueryFicha,
  type QueryPorContacto,
  TIPOS_CONTEXTO,
  ZClienteInput,
} from "./schemas.ts";

export * from "./schemas.ts";

/** La puerta de las entidades: no se publican por CRUD (el plugin las sirve por sus rutas). */
const base = { exposed: false, administrable: false, security } as const;

/** El JSON de clientes: clientes, contactos y contextos, y sus rutas. */
export const clientesPlugin: PluginJson = {
  name: "clientes",
  entities: {
    clientes: {
      name: "clientes.cliente",
      singular: "cliente",
      plural: "clientes_clientes",
      table: "clientes_clientes",
      ...base,
      schema: {
        columns: {
          icliente: { type: "string", pk, length: 64, listar },
          iapp: { type: "string", length: 40, nullable: false, listar },
          nombre: { type: "string", length: 160, nullable: false, listar },
          tdocumento: { type: "string", length: 20 },
          documento: { type: "string", length: 40 },
          jperfil: { type: "json" },
          jmapa: { type: "json" },
          bactivo: { type: "bool", default: true, listar },
          fhcre: { type: "datetime", nullable: false },
          fhult: { type: "datetime" },
        },
      },
    },
    contactos: {
      name: "clientes.contacto",
      singular: "cliente_contacto",
      plural: "clientes_contactos",
      table: "clientes_contactos",
      ...base,
      schema: {
        columns: {
          icontacto: { type: "string", pk, length: 64, listar },
          icliente: { type: "string", length: 64, nullable: false, listar },
          canal: { type: "string", enum: CANALES_CLIENTE, nullable: false, listar },
          valor: { type: "string", length: 160, nullable: false, listar },
          bprincipal: { type: "bool", default: false },
          bverificado: { type: "bool", default: false },
          fhcre: { type: "datetime", nullable: false },
        },
      },
    },
    contextos: {
      name: "clientes.contexto",
      singular: "cliente_contexto",
      plural: "clientes_contextos",
      table: "clientes_contextos",
      ...base,
      schema: {
        columns: {
          icontexto: { type: "string", pk, length: 64, listar },
          icliente: { type: "string", length: 64, nullable: false, listar },
          tipo: { type: "string", enum: TIPOS_CONTEXTO, nullable: false, listar },
          texto: { type: "text" },
          jdatos: { type: "json" },
          modelo: { type: "string", length: 80 },
          fhcre: { type: "datetime", nullable: false },
        },
      },
    },
  },
  irregularPaths: {
    porContacto: {
      method: "GET",
      path: "clientes/por-contacto",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET clientes/por-contacto?iapp=&canal=&valor=`: el cliente de esa app que tiene ese contacto (o `null`). */
        porContacto(this: ClientPlugin, query: QueryPorContacto): Promise<Cliente | null> {
          return this.call<Cliente | null>("porContacto", query);
        },
      },
    },
    ficha: {
      method: "GET",
      path: "clientes/ficha",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET clientes/ficha?icliente=`: el cliente con sus contactos y sus contextos (o `null`). */
        ficha(this: ClientPlugin, query: QueryFicha): Promise<FichaCliente | null> {
          return this.call<FichaCliente | null>("ficha", query);
        },
      },
    },
    registrar: {
      method: "POST",
      path: "clientes/registrar",
      security: "protected",
      zod: ZClienteInput,
      returns: "json",
      ops: {
        /** `POST clientes/registrar`: da de alta al cliente (si ya existe por ese contacto, lo actualiza y no lo duplica). */
        registrar(this: ClientPlugin, input: ClienteInput): Promise<Cliente> {
          return this.call<Cliente>("registrar", input);
        },
      },
    },
  },
};
