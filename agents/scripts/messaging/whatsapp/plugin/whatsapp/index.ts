/**
 * Plugin de WhatsApp del bot: el JSON (transversal) que el bot usa para guardar lo que pasa por la Cloud API de
 * Meta. Es de ESTA app: el bot es su único dueño (no vive en el core) y su base es la del bot.
 *
 * QUÉ GUARDA (seis entidades, todas privadas: el plugin las sirve por sus rutas, nunca por el CRUD):
 *
 *   whatsapp_apps            (slug, nombre, perfil, contrato, jconfig, bautorespuesta, bactivo, fhcre)
 *   whatsapp_numeros         (iphone, app, display, nombre, tipo, bactivo, fhcre)          ← un número → una app
 *   whatsapp_contactos       (id, waid, nombre, fhcre, fhult)
 *   whatsapp_conversaciones  (id, icontacto, iphone, app, estado, fhventana, fhabierta, fhult)
 *   whatsapp_mensajes        (id, wamid, iconversacion, direccion, tipo, texto, estado, error, jpayload, fhcre, fhestado)
 *   whatsapp_eventos         (id, iphone, campo, jpayload, fhcre)                         ← todo lo que llega, crudo
 *   whatsapp_estados         (id, wamid, estado, error, fh, fhcre, iphone, intentos, espera, entregado, fhultimo)
 *                                 ← un aviso de estado de Meta por fila (cada paso tiene su hora)
 *
 * Rutas (irregulares y `protected`): `GET whatsapp/conversaciones`, `GET whatsapp/historial` y
 * `POST whatsapp/vincular`. El webhook NO es una ruta del plugin: la firma de Meta se verifica sobre el cuerpo
 * crudo, así que lo atiende el gateway (que llama `procesarWebhook`).
 *
 * ```ts
 * const wa = createClient(whatsappPlugin, { baseUrl: "/api", headers: auth.headers });
 * const convs = await wa.conversaciones({ iphone: "1522115044307992" });
 * ```
 */
import { listar, pk, security, unique } from "@Jeff-Aporta/DER/src/00-common/banderas.ts";
import type { ClientPlugin, PluginDef } from "@Jeff-Aporta/DER/src/00-common/schemas.ts";
import { STATES_WA, type WaConversation, type WaNumber, type WaNumberInput, type WaTurn, ZWaNumber } from "./schemas.ts";

export * from "./schemas.ts";

/** La puerta de las entidades: no se publican por CRUD (el plugin las sirve por sus rutas). */
const base = { exposed: false, administrable: false, security } as const;

/** El JSON de WhatsApp del bot: apps, números, contactos, conversaciones, mensajes y eventos, y sus rutas. */
export const whatsappPlugin: PluginDef = {
  name: "whatsapp",
  entities: {
    apps: {
      name: "whatsapp.app",
      singular: "app",
      plural: "apps",
      table: "whatsapp_apps",
      ...base,
      schema: {
        columns: {
          slug: { type: "string", pk, length: 60, listar },
          nombre: { type: "string", length: 120, nullable: false, listar },
          perfil: { type: "string", length: 120, listar },
          contrato: { type: "text" },
          jconfig: { type: "json" },
          bautorespuesta: { type: "bool", default: true, listar },
          bactivo: { type: "bool", default: true, listar },
          fhcre: { type: "datetime", nullable: false },
        },
      },
    },
    numeros: {
      name: "whatsapp.numero",
      singular: "numero",
      plural: "numeros",
      table: "whatsapp_numeros",
      ...base,
      schema: {
        columns: {
          iphone: { type: "string", pk, length: 40, listar },
          /**
           * LA ASIGNACIÓN: la app que atiende este número. VACÍA = sin app asignada (lo atiende el asistente
           * genérico). Por eso lleva `default: ""`: un número recién descubierto (el que llega por el webhook y
           * aún no está en la tabla) se registra sin app, y una columna NOT NULL sin valor por defecto no lo
           * deja ni insertarlo.
           */
          app: { type: "string", length: 60, nullable: false, default: "", listar },
          display: { type: "string", length: 40, listar },
          nombre: { type: "string", length: 120 },
          tipo: { type: "string", enum: ["prueba", "produccion"], default: "prueba", listar },
          bactivo: { type: "bool", default: true, listar },
          fhcre: { type: "datetime", nullable: false },
        },
      },
    },
    contactos: {
      name: "whatsapp.contacto",
      singular: "contacto",
      plural: "contactos",
      table: "whatsapp_contactos",
      ...base,
      schema: {
        columns: {
          id: { type: "string", pk, length: 40, listar },
          waid: { type: "string", length: 32, nullable: false, unique, listar },
          nombre: { type: "string", length: 160, listar },
          fhcre: { type: "datetime", nullable: false },
          fhult: { type: "datetime", listar },
        },
      },
    },
    conversaciones: {
      name: "whatsapp.conversacion",
      singular: "conversacion",
      plural: "conversaciones",
      table: "whatsapp_conversaciones",
      ...base,
      schema: {
        columns: {
          id: { type: "string", pk, length: 40, listar },
          icontacto: { type: "string", length: 40, nullable: false, listar },
          iphone: { type: "string", length: 40, nullable: false, listar },
          app: { type: "string", length: 60, listar },
          estado: { type: "string", enum: ["abierta", "cerrada"], default: "abierta", listar },
          fhventana: { type: "datetime", listar },
          fhabierta: { type: "datetime", nullable: false },
          fhult: { type: "datetime", listar },
        },
      },
    },
    mensajes: {
      name: "whatsapp.mensaje",
      singular: "mensaje",
      plural: "mensajes",
      table: "whatsapp_mensajes",
      ...base,
      schema: {
        columns: {
          id: { type: "string", pk, length: 40, listar },
          wamid: { type: "string", length: 160, unique, listar },
          iconversacion: { type: "string", length: 40, nullable: false, listar },
          direccion: { type: "string", enum: ["entrante", "saliente"], nullable: false, listar },
          tipo: { type: "string", length: 40, default: "text", listar },
          texto: { type: "text" },
          estado: { type: "string", enum: STATES_WA, default: "recibido", listar },
          error: { type: "text" },
          jpayload: { type: "json" },
          fhcre: { type: "datetime", nullable: false, listar },
          fhestado: { type: "datetime" },
        },
      },
    },
    estados: {
      name: "whatsapp.estado",
      singular: "estado",
      plural: "estados",
      table: "whatsapp_estados",
      ...base,
      schema: {
        columns: {
          id: { type: "string", pk, length: 40 },
          wamid: { type: "string", length: 160, nullable: false, listar },
          estado: { type: "string", enum: ["enviado", "entregado", "leido", "fallido"], nullable: false, listar },
          error: { type: "text" },
          fh: { type: "datetime", nullable: false, listar },
          fhcre: { type: "datetime", nullable: false },
          iphone: { type: "string", length: 40, nullable: true, listar },
          intentos: { type: "int", default: 0 },
          espera: { type: "datetime", nullable: true },
          entregado: { type: "bool", default: false, listar },
          fhultimo: { type: "datetime", nullable: true },
        },
      },
    },
    eventos: {
      name: "whatsapp.evento",
      singular: "evento",
      plural: "eventos",
      table: "whatsapp_eventos",
      ...base,
      schema: {
        columns: {
          id: { type: "string", pk, length: 40, listar },
          iphone: { type: "string", length: 40, listar },
          campo: { type: "string", length: 60, nullable: false, listar },
          jpayload: { type: "json" },
          fhcre: { type: "datetime", nullable: false, listar },
        },
      },
    },
  },
  irregularPaths: {
    conversaciones: {
      method: "GET",
      path: "whatsapp/conversaciones",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET whatsapp/conversaciones?iphone=&limite=`: las últimas conversaciones (de un número o de todos). */
        conversaciones(this: ClientPlugin, query: { iphone?: string; limite?: number } = {}): Promise<WaConversation[]> {
          return this.call<WaConversation[]>("conversaciones", query);
        },
      },
    },
    historial: {
      method: "GET",
      path: "whatsapp/historial",
      security: "protected",
      returns: "json",
      ops: {
        /** `GET whatsapp/historial?iconversacion=&max=`: los turnos de una conversación en orden cronológico. */
        historial(this: ClientPlugin, query: { iconversacion: string; max?: number }): Promise<WaTurn[]> {
          return this.call<WaTurn[]>("historial", query);
        },
      },
    },
    vincular: {
      method: "POST",
      path: "whatsapp/vincular",
      security: "protected",
      zod: ZWaNumber,
      returns: "json",
      ops: {
        /** `POST whatsapp/vincular`: vincula (o mueve) un número a una app existente. */
        vincular(this: ClientPlugin, input: WaNumberInput): Promise<WaNumber> {
          return this.call<WaNumber>("vincular", input);
        },
      },
    },
  },
} as PluginDef;
