/**
 * Plugin de WhatsApp del bot (lado servidor): los comportamientos del gateway como verbos.
 *
 * QUÉ GARANTIZA (lo observable):
 * - `registrarEntrante` es IDEMPOTENTE por `wamid`: un reintento de Meta devuelve `nuevo: false` y no duplica nada.
 * - `abrirConversacion` reusa la conversación abierta del contacto con ESE número mientras su ventana de 24 h siga
 *   vigente (cada entrante la extiende); vencida, la cierra y abre otra. Un saliente nunca abre ni extiende ventana.
 * - `actualizarEstado` traduce `sent`/`delivered`/`read`/`failed` y nunca retrocede (un `delivered` tardío no pisa
 *   un `read`).
 * - `historial` da los turnos (user/assistant) en orden cronológico para el modelo.
 * - `procesarWebhook` recorre el JSON de Meta: guarda el evento crudo, los entrantes y los estados.
 * - `seed()` crea las tablas en el motor que sea (SQLite, PostgreSQL, PGlite, D1…) y deja creadas las apps y los
 *   números de `cfg`: cambiar de base es volver a correr el seed.
 *
 * ```ts
 * const wa = crearWhatsapp({ db, cfg: { apps: [{ slug: "chat", nombre: "Chat" }], numeros: [{ iphone: "1522115044307992", app: "chat" }] } });
 * await wa.seed();
 * const { nuevos } = await wa.procesarWebhook(JSON.parse(cuerpoCrudo));
 * ```
 */
import { Obj, ValidationError } from "@Jeff-Aporta/DER/src/00-common/base.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ExtraRouteInput, ServerPlugin, ServerPluginDef, ServerPluginRuntime } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { ahora, ctrl, fila, guardar, idNuevo, ms, porPk, validado } from "@Jeff-Aporta/DER/src/03-plugins/00-common/tables.ts";
import { whatsappPlugin } from "./index.ts";
import {
  ESTADOS_META,
  ORDEN_ESTADOS,
  VENTANA_HORAS,
  type VerbosWhatsapp,
  type WaApp,
  type WaAppInput,
  type WaAsignacionInput,
  type WaContacto,
  type WaConversacion,
  type WaEntrante,
  type WaEntranteInput,
  type WaEstadoInput,
  type WaEvento,
  type WaMensaje,
  type WaNumero,
  type WaNumeroInput,
  type WaSalienteInput,
  type WaTurno,
  type WaWebhook,
  type WhatsappConfig,
  ZWaApp,
  ZWaAsignacion,
  ZWaEntrante,
  ZWaEstado,
  ZWaNumero,
  ZWaSaliente,
  ZWhatsappConfig,
} from "./schemas.ts";

export * from "./index.ts";

/** La configuración del plugin (con los valores por defecto del Zod). */
const cfgDe = (plugin: ServerPlugin): WhatsappConfig => (plugin.cfg ?? {}) as WhatsappConfig;

/** Alta o cambio de una app (contrato, perfil del bot, autorespuesta). */
async function vincularApp(plugin: ServerPlugin, input: WaAppInput): Promise<WaApp> {
  const d = validado<WaAppInput>(ZWaApp, input);
  const previa = await porPk<WaApp>(plugin, "apps", { slug: d.slug });
  const datos: Record<string, unknown> = { nombre: d.nombre ?? previa?.nombre ?? d.slug, fhcre: previa?.fhcre ?? ahora() };
  for (const k of ["perfil", "contrato", "jconfig", "bautorespuesta", "bactivo"] as const) if (d[k] !== undefined) datos[k] = d[k];
  if (!previa) datos["bautorespuesta"] ??= true;
  if (!previa) datos["bactivo"] ??= true;
  return await guardar<WaApp>(plugin, "apps", { slug: d.slug }, datos);
}

/** Vincula (o mueve) un número a una app existente: vincular otro número es solo esto. */
async function vincularNumero(plugin: ServerPlugin, input: WaNumeroInput): Promise<WaNumero> {
  const d = validado<WaNumeroInput>(ZWaNumero, input);
  if (!(await porPk<WaApp>(plugin, "apps", { slug: d.app }))) throw new ValidationError(`La app "${d.app}" no existe: créala antes de vincularle un número`);
  const previo = await porPk<WaNumero>(plugin, "numeros", { iphone: d.iphone });
  const datos: Record<string, unknown> = { app: d.app, fhcre: previo?.fhcre ?? ahora() };
  for (const k of ["display", "nombre", "tipo", "bactivo"] as const) if (d[k] !== undefined) datos[k] = d[k];
  if (!previo) datos["tipo"] ??= "prueba";
  if (!previo) datos["bactivo"] ??= true;
  return await guardar<WaNumero>(plugin, "numeros", { iphone: d.iphone }, datos);
}

/**
 * SEMBRA un número (lo que hace el arranque con el `app.yml` y el `secrets.json`).
 *
 * POR QUÉ NO PISA: la asignación de un número es un DATO CALIENTE (se cambia en caliente, sin reiniciar). Si la fila
 * ya existe, su app se respeta: un `app.yml` que declara el número NO pisa lo que ya se cambió en caliente. Solo se
 * rellenan los datos que faltaban (el teléfono visible y el nombre).
 */
async function sembrarNumero(plugin: ServerPlugin, input: WaNumeroInput): Promise<WaNumero> {
  const d = validado<WaNumeroInput>(ZWaNumero, input);
  const previo = await porPk<WaNumero>(plugin, "numeros", { iphone: d.iphone });
  if (!previo) return await vincularNumero(plugin, d);
  const datos: Record<string, unknown> = {};
  if (!previo.display && d.display) datos["display"] = d.display;
  if (!previo.nombre && d.nombre) datos["nombre"] = d.nombre;
  // El tipo solo sube (prueba → producción): el `secrets.json` es la autoridad de qué es de producción.
  if (d.tipo === "produccion" && previo.tipo !== "produccion") datos["tipo"] = "produccion";
  if (!Object.keys(datos).length) return previo;
  return await guardar<WaNumero>(plugin, "numeros", { iphone: d.iphone }, datos);
}

/**
 * ASIGNA (o mueve) la app de un número, EN CALIENTE: es el cambio que hace el bot cuando le piden mover un número.
 *
 * - La app tiene que existir: si no, se rechaza (no se guarda una asignación imposible).
 * - No toca el resto de los datos del número (teléfono visible, nombre, tipo).
 */
async function asignarNumero(plugin: ServerPlugin, input: WaAsignacionInput): Promise<WaNumero> {
  const d = validado<WaAsignacionInput>(ZWaAsignacion, input);
  const app = String(d.app ?? "").trim();
  if (!app) throw new ValidationError("Hace falta la app del número (la genérica, si se deja sin app asignada)");
  if (!(await porPk<WaApp>(plugin, "apps", { slug: app }))) throw new ValidationError(`La app "${app}" no existe: no se puede asignar`);
  const previo = await porPk<WaNumero>(plugin, "numeros", { iphone: d.iphone });
  const datos: Record<string, unknown> = { app, fhcre: previo?.fhcre ?? ahora() };
  if (d.display !== undefined) datos["display"] = d.display;
  if (d.nombre !== undefined) datos["nombre"] = d.nombre;
  if (d.tipo !== undefined) datos["tipo"] = d.tipo;
  if (d.activa !== undefined) datos["bactivo"] = d.activa;
  if (!previo) datos["tipo"] ??= "prueba";
  if (!previo) datos["bactivo"] ??= true;
  return await guardar<WaNumero>(plugin, "numeros", { iphone: d.iphone }, datos);
}

/** Los números activos. */
async function numeros(plugin: ServerPlugin): Promise<WaNumero[]> {
  return (await ctrl(plugin, "numeros").query({ where: { bactivo: true }, orderBy: ["iphone"] } as never)).map(fila) as WaNumero[];
}

/** TODOS los números (también los desactivados): la tabla de asignación completa. */
async function numerosTodos(plugin: ServerPlugin): Promise<WaNumero[]> {
  return (await ctrl(plugin, "numeros").query({ orderBy: ["iphone"] } as never)).map(fila) as WaNumero[];
}

/** La fila de un número (su asignación), esté activa o no. */
async function numero(plugin: ServerPlugin, iphone: string): Promise<WaNumero | null> {
  return await porPk<WaNumero>(plugin, "numeros", { iphone });
}

/** La app con ese slug (la fila, esté activa o no; `null` si no existe). */
async function app(plugin: ServerPlugin, slug: string): Promise<WaApp | null> {
  return await porPk<WaApp>(plugin, "apps", { slug });
}

/** La app activa que atiende un número (null si el número no está vinculado o su app está inactiva). */
async function appDeNumero(plugin: ServerPlugin, iphone: string): Promise<WaApp | null> {
  const n = await porPk<WaNumero>(plugin, "numeros", { iphone });
  if (!n || !n.bactivo || !n.app) return null;
  const a = await porPk<WaApp>(plugin, "apps", { slug: n.app });
  return a && a.bactivo ? a : null;
}

/** El contacto de un `wa_id` (lo crea si no existe; refresca nombre y última actividad). */
async function contactoDe(plugin: ServerPlugin, waid: string, nombre: string | null | undefined, fh: string): Promise<WaContacto> {
  const c = ctrl(plugin, "contactos");
  const [previo] = (await c.query({ where: { waid }, pageSize: 1 } as never)).map(fila) as WaContacto[];
  if (!previo) {
    const nuevo: WaContacto = { id: idNuevo(), waid, nombre: nombre ?? null, fhcre: fh, fhult: fh };
    await c.post(c.pojo(nuevo));
    return nuevo;
  }
  const cambio = { ...previo, nombre: nombre ?? previo.nombre, fhult: fh };
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Reusa la conversación abierta (ventana vigente, o sin ventana aún) o cierra la vencida y abre otra. */
async function abrirConversacion(plugin: ServerPlugin, icontacto: string, iphone: string, entrante = true, fh?: string): Promise<WaConversacion> {
  const c = ctrl(plugin, "conversaciones");
  const ahoraMs = fh ? ms(fh) : Date.now();
  const ventana = (cfgDe(plugin).ventanaHoras ?? VENTANA_HORAS) * 3600_000;
  const [actual] = (await c.query({ where: { icontacto, iphone, estado: "abierta" }, orderBy: ["-id"], pageSize: 1 } as never)).map(fila) as WaConversacion[];
  const vigente = !!actual?.fhventana && ms(actual.fhventana) > ahoraMs;
  if (actual && (vigente || !entrante || !actual.fhventana)) {
    if (!entrante) return actual;
    const hasta = Math.max(actual.fhventana ? ms(actual.fhventana) : 0, ahoraMs + ventana);
    const cambio: WaConversacion = { ...actual, fhventana: new Date(hasta).toISOString(), fhult: new Date(Math.max(ahoraMs, actual.fhult ? ms(actual.fhult) : 0)).toISOString() };
    await c.put(c.pojo(cambio));
    return cambio;
  }
  if (actual) await c.put(c.pojo({ ...actual, estado: "cerrada" }));
  const numero = await porPk<WaNumero>(plugin, "numeros", { iphone });
  const nueva: WaConversacion = { id: idNuevo(), icontacto, iphone, app: numero?.app || null, estado: "abierta", fhventana: entrante ? new Date(ahoraMs + ventana).toISOString() : null, fhabierta: new Date(ahoraMs).toISOString(), fhult: new Date(ahoraMs).toISOString() };
  await c.post(c.pojo(nueva));
  return nueva;
}

/** Un mensaje por su `wamid` (o null). */
async function porWamid(plugin: ServerPlugin, wamid: string): Promise<WaMensaje | null> {
  const [m] = (await ctrl(plugin, "mensajes").query({ where: { wamid }, pageSize: 1 } as never)).map(fila) as WaMensaje[];
  return m ?? null;
}

/** El resultado de un entrante ya guardado (reintento de Meta): mismas filas, `nuevo: false`. */
async function repetido(plugin: ServerPlugin, mensaje: WaMensaje): Promise<WaEntrante> {
  const conversacion = (await porPk<WaConversacion>(plugin, "conversaciones", { id: mensaje.iconversacion }))!;
  const contacto = (await porPk<WaContacto>(plugin, "contactos", { id: conversacion.icontacto }))!;
  return { nuevo: false, mensaje, conversacion, contacto, app: await appDeNumero(plugin, conversacion.iphone) };
}

/**
 * EL TELÉFONO VISIBLE DEL NÚMERO: el webhook lo dice (`metadata.display_phone_number`).
 *
 * Si el número todavía no lo tenía guardado, se guarda: así el estado de los números muestra de dónde sale cada
 * uno (con su teléfono y su nombre) sin tener que preguntarle a Meta otra vez.
 *
 * Y si el número NO ESTÁ en la tabla, se registra con la app GENÉRICA (la que lo atiende mientras no se le
 * asigne otra): así aparece en el estado y se le puede asignar una app de inmediato. Sin la app genérica
 * configurada, el número no se registra (la columna `app` no puede quedar vacía).
 *
 * NUNCA ROMPE EL MENSAJE: si el registro falla (la base va ocupada, la app genérica no está…), el mensaje se sigue
 * guardando y respondiendo: registrar un número es un extra, no la condición para atender a alguien.
 */
async function anotarDisplay(plugin: ServerPlugin, iphone: string, display: string | undefined | null): Promise<void> {
  try {
    const tel = String(display ?? "").trim().slice(0, 40);
    const n = await porPk<WaNumero>(plugin, "numeros", { iphone });
    if (n) {
      if (tel && !n.display) await guardar<WaNumero>(plugin, "numeros", { iphone }, { display: tel });
      return;
    }
    const generica = String(cfgDe(plugin).appGenerica ?? "").trim();
    if (!generica) return;
    if (!(await porPk<WaApp>(plugin, "apps", { slug: generica }))) return;
    await guardar<WaNumero>(plugin, "numeros", { iphone }, { app: generica, display: tel || null, tipo: "prueba", bactivo: true, fhcre: ahora() });
  } catch {
    // El registro del número es un extra: si falla, el mensaje sigue su camino (nadie se queda mudo).
  }
}

/** Guarda un entrante UNA sola vez por `wamid`; abre o reusa la conversación y extiende su ventana. */
async function registrarEntrante(plugin: ServerPlugin, input: WaEntranteInput): Promise<WaEntrante> {
  const d = validado<WaEntranteInput>(ZWaEntrante, input);
  const fh = d.fh ?? ahora();
  const previo = await porWamid(plugin, d.wamid);
  if (previo) return await repetido(plugin, previo);
  const contacto = await contactoDe(plugin, d.waid, d.nombre, fh);
  await anotarDisplay(plugin, d.iphone, d.display);
  const conversacion = await abrirConversacion(plugin, contacto.id, d.iphone, true, fh);
  const mensaje: WaMensaje = { id: idNuevo(), wamid: d.wamid, iconversacion: conversacion.id, direccion: "entrante", tipo: d.tipo ?? "text", texto: d.texto ?? null, estado: "recibido", error: null, jpayload: d.payload ?? null, fhcre: fh, fhestado: fh };
  const c = ctrl(plugin, "mensajes");
  try {
    await c.post(c.pojo(mensaje));
  } catch (e) {
    // Dos entregas simultáneas del mismo wamid: la segunda choca con el UNIQUE y se trata como repetida.
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return await repetido(plugin, ya);
    throw e;
  }
  return { nuevo: true, mensaje, conversacion, contacto, app: await appDeNumero(plugin, d.iphone) };
}

/** Guarda un saliente (enviado con `wamid`, `pendiente` sin él, o `fallido` con su `error`). Idempotente por `wamid`. */
async function guardarSaliente(plugin: ServerPlugin, input: WaSalienteInput): Promise<WaMensaje> {
  const d = validado<WaSalienteInput>(ZWaSaliente, input);
  if (d.wamid) {
    const ya = await porWamid(plugin, d.wamid);
    if (ya) return ya;
  }
  const conv = await porPk<WaConversacion>(plugin, "conversaciones", { id: d.iconversacion });
  if (!conv) throw new ValidationError(`La conversación "${d.iconversacion}" no existe`);
  const fh = ahora();
  const mensaje: WaMensaje = { id: idNuevo(), wamid: d.wamid ?? null, iconversacion: d.iconversacion, direccion: "saliente", tipo: d.tipo ?? "text", texto: d.texto ?? null, estado: d.estado ?? (d.wamid ? "enviado" : "pendiente"), error: d.error ?? null, jpayload: d.payload ?? null, fhcre: fh, fhestado: fh };
  const c = ctrl(plugin, "mensajes");
  await c.post(c.pojo(mensaje));
  const cc = ctrl(plugin, "conversaciones");
  await cc.put(cc.pojo({ ...conv, fhult: fh }));
  return mensaje;
}

/**
 * LA TRANSCRIPCIÓN DE UNA NOTA DE VOZ: se guarda como el TEXTO del mensaje (lo que se oyó).
 *
 * POR QUÉ: el historial que ve el modelo solo lee los mensajes con texto (`historial`). Sin la transcripción
 * guardada, la nota de voz no cuenta como turno: el bot contestaría al mensaje anterior (o a nada).
 *
 * NO TOCA NADA MÁS: el tipo sigue siendo el del medio (`audio`) y el JSON crudo se queda: el historial ya
 * tiene el texto y el tipo dice de dónde salió.
 */
async function anotarTranscripcion(plugin: ServerPlugin, id: string, texto: string): Promise<WaMensaje | null> {
  const t = String(texto ?? "").trim();
  if (!id || !t) return null;
  const m = await porPk<WaMensaje>(plugin, "mensajes", { id });
  if (!m) return null;
  const cambio: WaMensaje = { ...m, texto: t };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Traduce el estado de Meta y lo aplica sin retroceder; null si el `wamid` no es nuestro. */
async function actualizarEstado(plugin: ServerPlugin, input: WaEstadoInput): Promise<WaMensaje | null> {
  const d = validado<WaEstadoInput>(ZWaEstado, input);
  const m = await porWamid(plugin, d.wamid);
  if (!m) return null;
  const estado = ESTADOS_META[d.status] ?? "fallido";
  if (ORDEN_ESTADOS[estado] < ORDEN_ESTADOS[m.estado]) return m;
  const cambio: WaMensaje = { ...m, estado, error: d.error ?? m.error, fhestado: d.fh ?? ahora() };
  const c = ctrl(plugin, "mensajes");
  await c.put(c.pojo(cambio));
  return cambio;
}

/** Los últimos `max` turnos con texto de una conversación, en orden cronológico (entrante = user). */
async function historial(plugin: ServerPlugin, iconversacion: string, max?: number): Promise<WaTurno[]> {
  const tope = Math.min(Math.max(max ?? cfgDe(plugin).historial ?? 20, 1), 200);
  const filas = (await ctrl(plugin, "mensajes").query({ where: { iconversacion }, orderBy: ["-id"], pageSize: tope } as never)).map(fila) as WaMensaje[];
  return filas.filter((m) => m.texto).reverse().map((m) => ({ role: m.direccion === "entrante" ? "user" : "assistant", content: String(m.texto), fh: m.fhcre }));
}

/** ¿Se puede mandar texto libre? (ventana de servicio vigente). Fuera de ella solo van plantillas. */
async function ventanaAbierta(plugin: ServerPlugin, iconversacion: string, fh?: string): Promise<boolean> {
  const conv = await porPk<WaConversacion>(plugin, "conversaciones", { id: iconversacion });
  if (!conv?.fhventana || conv.estado !== "abierta") return false;
  return ms(conv.fhventana) > (fh ? ms(fh) : Date.now());
}

/** Guarda el evento crudo del webhook (todo lo que llega, para auditar y reprocesar). */
async function registrarEvento(plugin: ServerPlugin, campo: string, payload: unknown, iphone?: string | null): Promise<WaEvento> {
  const c = ctrl(plugin, "eventos");
  const e: WaEvento = { id: idNuevo(), iphone: iphone ?? null, campo: String(campo || "desconocido").slice(0, 60), jpayload: payload ?? null, fhcre: ahora() };
  await c.post(c.pojo(e));
  return e;
}

/** El texto legible de un mensaje de Meta (texto, botón, lista, pie de foto, reacción o ubicación). */
function textoDe(m: Record<string, any>): string | null {
  const t = m["text"]?.body ?? m["button"]?.text ?? m["interactive"]?.button_reply?.title ?? m["interactive"]?.list_reply?.title ?? m["image"]?.caption ?? m["video"]?.caption ?? m["document"]?.caption ?? m["reaction"]?.emoji ?? m["location"]?.name ?? null;
  return t === null || t === undefined ? null : String(t);
}

/** Fecha ISO de un `timestamp` de Meta (segundos); ahora si no viene o no es válido. */
function fhDe(ts: unknown): string {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString() : ahora();
}

/** Recorre el JSON del webhook de Meta: evento crudo por cambio, entrantes (idempotentes) y estados. */
async function procesarWebhook(plugin: ServerPlugin, payload: unknown): Promise<WaWebhook> {
  const r: WaWebhook = { nuevos: [], entrantes: 0, estados: 0, eventos: 0 };
  const entradas = ((payload as { entry?: unknown[] } | null)?.entry ?? []) as Record<string, any>[];
  for (const entry of entradas) {
    for (const change of (entry?.["changes"] ?? []) as Record<string, any>[]) {
      const valor = (change?.["value"] ?? {}) as Record<string, any>;
      const iphone = valor["metadata"]?.phone_number_id ? String(valor["metadata"].phone_number_id) : null;
      await registrarEvento(plugin, String(change?.["field"] ?? "desconocido"), valor, iphone);
      r.eventos++;
      const contactos = (valor["contacts"] ?? []) as Record<string, any>[];
      for (const m of (valor["messages"] ?? []) as Record<string, any>[]) {
        if (!iphone || !m?.["from"] || !m?.["id"]) continue;
        const contacto = contactos.find((x) => x?.["wa_id"] === m["from"]) ?? contactos[0];
        const e = await registrarEntrante(plugin, { iphone, waid: String(m["from"]), wamid: String(m["id"]), nombre: contacto?.["profile"]?.name ?? null, tipo: String(m["type"] ?? "text"), texto: textoDe(m), payload: m, fh: fhDe(m["timestamp"]), display: valor["metadata"]?.["display_phone_number"] ?? null });
        r.entrantes++;
        if (e.nuevo) r.nuevos.push(e);
      }
      for (const s of (valor["statuses"] ?? []) as Record<string, any>[]) {
        if (!s?.["id"] || !s?.["status"]) continue;
        const err = (s["errors"] ?? [])[0] as Record<string, any> | undefined;
        await actualizarEstado(plugin, { wamid: String(s["id"]), status: String(s["status"]), error: err ? `${err["code"] ?? ""} ${err["title"] ?? err["message"] ?? ""}`.trim() : null, fh: fhDe(s["timestamp"]) });
        r.estados++;
      }
    }
  }
  return r;
}

/** Las últimas conversaciones (de un número o de todos), por última actividad. */
async function conversaciones(plugin: ServerPlugin, iphone?: string, limite = 50): Promise<WaConversacion[]> {
  const where: Record<string, unknown> = {};
  if (iphone) where["iphone"] = iphone;
  return (await ctrl(plugin, "conversaciones").query({ where, orderBy: ["-fhult"], pageSize: Math.min(Math.max(limite, 1), 200) } as never)).map(fila) as WaConversacion[];
}

/** JSON del server de WhatsApp: `whatsappPlugin` + handlers + verbos de servidor + seed con la configuración. */
export const whatsappServer: ServerPluginDef = Obj.insert(whatsappPlugin, {
  cfg: ZWhatsappConfig,
  entities: {
    conversaciones: { indexes: [{ columns: ["icontacto", "iphone", "estado"], name: "ix_whatsapp_conversaciones_contacto" }] },
    mensajes: { indexes: [{ columns: ["iconversacion", "id"], name: "ix_whatsapp_mensajes_conversacion" }] },
  },
  irregularPaths: {
    conversaciones: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaConversacion[]> {
        return await conversaciones(this, i.query.get("iphone") ?? undefined, Number(i.query.get("limite") ?? 50) || 50);
      },
    },
    historial: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaTurno[]> {
        const iconversacion = i.query.get("iconversacion");
        if (!iconversacion) throw new ValidationError("Falta `iconversacion`");
        return await historial(this, iconversacion, Number(i.query.get("max") ?? 0) || undefined);
      },
    },
    vincular: {
      async handler(this: ServerPlugin, i: ExtraRouteInput): Promise<WaNumero> {
        return await vincularNumero(this, i.body as WaNumeroInput);
      },
    },
  },
  /** En el server, los verbos son métodos directos (sin HTTP): sustituyen a los `ops` de cliente. */
  setup(this: ServerPlugin) {
    const v: VerbosWhatsapp = {
      vincularApp: (input) => vincularApp(this, input),
      vincularNumero: (input) => vincularNumero(this, input),
      numeros: () => numeros(this),
      numerosTodos: () => numerosTodos(this),
      numero: (iphone) => numero(this, iphone),
      app: (slug) => app(this, slug),
      asignarNumero: (input) => asignarNumero(this, input),
      appDeNumero: (iphone) => appDeNumero(this, iphone),
      registrarEntrante: (input) => registrarEntrante(this, input),
      abrirConversacion: (icontacto, iphone, entrante, fh) => abrirConversacion(this, icontacto, iphone, entrante, fh),
      guardarSaliente: (input) => guardarSaliente(this, input),
      anotarTranscripcion: (id, texto) => anotarTranscripcion(this, id, texto),
      actualizarEstado: (input) => actualizarEstado(this, input),
      historial: (iconversacion, max) => historial(this, iconversacion, max),
      ventanaAbierta: (iconversacion, fh) => ventanaAbierta(this, iconversacion, fh),
      registrarEvento: (campo, payload, iphone) => registrarEvento(this, campo, payload, iphone),
      procesarWebhook: (payload) => procesarWebhook(this, payload),
      conversaciones: (iphone, limite) => conversaciones(this, iphone, limite),
    };
    Object.assign(this, v);
  },
  /** Crea sus tablas (y les suma columnas nuevas) en cualquier motor y deja creadas las apps y números de `cfg`. */
  async seed(this: ServerPlugin) {
    for (const c of this.list) {
      await c.seed();
      await c.syncSchema({ keepExtra: true });
    }
    const cfg = cfgDe(this);
    for (const a of cfg.apps ?? []) await vincularApp(this, a);
    // La siembra RESPETA la asignación que ya está en caliente: un app.yml que declara el número no lo pisa.
    for (const n of cfg.numeros ?? []) await sembrarNumero(this, n);
  },
}) as ServerPluginDef;

/** `createServer(whatsappServer, runtime)` con los verbos tipados. */
export function crearWhatsapp(runtime: ServerPluginRuntime): ServerPlugin & VerbosWhatsapp {
  return createServer(whatsappServer, runtime) as ServerPlugin & VerbosWhatsapp;
}
