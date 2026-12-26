/**
 * Dobles para las pruebas de caja negra: un api-crm simulado (que ANOTA lo que le piden) y un lanzador de
 * modelos simulado (que ANOTA con qué modelo y con qué perfil se lanzó cada sub-agente).
 */
import type { ClienteCrm } from "../../src/payments/crm-api.ts";
import type { CatalogItem, CrmOrder } from "../../src/payments/crm-api.ts";
import type { Acortador } from "../../src/gateway/shortener.ts";
import type { Launcher } from "../../src/agent/launcher.ts";
import type { Result } from "../../src/agent/launcher.ts";
import type { Config } from "../../src/core/schemas.ts";
import type { Classified } from "../../src/core/schemas.ts";
import type { Classifier } from "../../src/agent/classifier.ts";
import type { ClienteIdentidad, PersonSystem } from "../../src/clients/identity.ts";
import type { ClienteProfile, ContextProfile } from "../../src/clients/profile.ts";
import { join } from "@std/path";
import { fromFileUrl } from "@std/path";
import { loadRegistry } from "../../src/gateway/branches.ts";
import { createQueueErrors } from "../../src/core/errors.ts";
import { createStorageOtp } from "../../src/clients/otp.ts";
import { createAttemptsRegistry } from "../../src/core/attempts.ts";
import { createEnrutador } from "../../src/agent/router.ts";
import { createPending } from "../../src/core/pending.ts";
import { createClientsStorage } from "../../src/clients/clients.ts";
import { createTracking } from "../../src/payments/tracking.ts";
import type { StatePaymentCrm } from "../../src/payments/crm-api.ts";
import type { ComprobanteCrm } from "../../src/payments/crm-api.ts";
import { aMeta } from "../../src/gateway/traductor.ts";
import type { Clase, Guardian, GuardQuestion } from "../../src/core/guard.ts";
import type { MedioPaymentCrm } from "../../src/payments/crm-api.ts";

/** Una configuración de prueba (misma forma que la del proceso, pero sin rutas del VPS). */
export function configOfTest(dir: string): Config {
  return {
    puerto: 0,
    host: "127.0.0.1",
    version: "v25.0",
    db: join(dir, "whatsapp.sqlite"),
    appsDir: "",
    adminToken: "adm",
    verifyToken: "vt",
    appSecret: "secreto",
    dshBin: "dsh",
    dshCwd: join(dir, "dsh"),
    dshEnv: "",
    dshPerfilRespaldo: "",
    dshTimeoutMs: 1000,
    concurrencia: 2,
    marcarLeido: true,
    autorespuesta: true,
    // LA RESPUESTA AUTOMÁTICA EN LAS PRUEBAS: encendida a propósito (el camino viejo sigue vivo detrás de la
    // bandera `WA_RESPUESTA_AUTOMATICA`). Las pruebas del DESPERTADOR la apagan explícitamente.
    respuestaAutomatica: true,
    despertadorActivo: true,
    despertadorTimeoutMs: 1000,
    despertadorMaxChars: 24000,
    envFile: "",
    ramas: "",
    crmApi: "http://api-crm-falso/api",
    canalToken: "",
    crmToken: "",
    crmLlave: "",
    archivoErrores: join(dir, "errores.json"),
    archivoOtp: join(dir, "otp.json"),
    archivoClientes: join(dir, "clientes.json"),
    archivoPendientes: join(dir, "pendientes.json"),
    dshModeloBin: "",
    dshModeloArgs: "",
    dshModelosDir: "",
    dshModeloEstado: "",
    subagenteTimeoutMs: 1000,
    plantillas: false,
    archivoIntentos: join(dir, "intentos.json"),
    archivoRiesgo: join(dir, "riesgo.json"),
    archivoSeguimiento: join(dir, "seguimiento.json"),
    archivoTema: join(dir, "tema.json"),
    seguimientoMs: 0,
    roots: ["573000001000"],
    appGenerica: "chat-assistant",
    registroDb: "",
    registroActivo: false,
    busRegistro: false,
    urlBase: "https://bot.example",
    cdnCarpeta: "public",
    cdnPrefijo: "wa",
  };
}

/**
 * Lo que el gateway necesita además de Meta y del bot (enrutador real con api-crm y lanzador simulados),
 * para las pruebas del gateway: `crearGateway({ ...await extrasGateway(), wa, cola, ... })`.
 */
export async function extrasGateway(over: Partial<Config> = {}) {
  const dir = await Deno.makeTempDir();
  const cfg = { ...configOfTest(dir), ...over };
  const registry = loadRegistry(fromFileUrl(new URL("../../config/branches.yml", import.meta.url)));
  const errors = createQueueErrors(cfg.archivoErrores);
  const otp = createStorageOtp(cfg.archivoOtp);
  const attempts = createAttemptsRegistry(cfg.archivoIntentos);
  const enrutador = createEnrutador({
    guardian: guardianFalse(),
    cfg,
    registro: registry,
    lanzador: launcherFalse(),
    // En las pruebas NO se habla con el clasificador local de verdad (no hay red): no sabe nada.
    clasificador: classifierFalse(null),
    crm: crmClientFalse(),
    errores: errors,
    otp,
    pendientes: createPending(cfg.archivoPendientes),
    clientes: createClientsStorage(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos: attempts,
    seguimiento: createTracking(cfg.archivoSeguimiento),
    acortador: acortadorFalse(),
  });
  return { cfg, registro: registry, errores: errors, otp, intentos: attempts, enrutador };
}

/**
 * UN ACORTADOR DE PRUEBAS: devuelve una URL corta y ANOTA lo que se le pide acortar.
 *
 * El bot manda al cliente SIEMPRE un enlace corto (el directo de la pasarela no sale nunca): con este doble se
 * comprueba qué enlace se acortó y cuál acaba en el mensaje.
 */
export function acortadorFalse(base = "https://bot.ejemplo"): Acortador & { acortados: { destino: string; referencia: string }[] } {
  const acortados: { destino: string; referencia: string }[] = [];
  let n = 0;
  return {
    acortados,
    async paraPago(destino, { referencia: reference }) {
      acortados.push({ destino, referencia: reference });
      n += 1;
      const code = `00000${n}`;
      return { codigo: code, url: `${base}#u-${code}`, destino };
    },
    async abrir() {
      return new Response(null, { status: 302, headers: { location: "https://pagar.ejemplo" } });
    },
    async destino() {
      return null;
    },
    base: () => base,
    usarBase() {},
  };
}

/** Una llamada al api-crm simulado. */
export type CallCrm = { metodo: string; datos: Record<string, unknown> };

/** El api-crm simulado. */
export type CrmFalse = ClienteCrm & { llamadas: CallCrm[] };

/**
 * Un QR en SVG como el que devuelve el API (`qr_svg`): 9x9 unidades (5x5 módulos con 2 de margen).
 * El bot lo convierte a PNG antes de mandarlo (WhatsApp no acepta SVG).
 */
export const QR_SVG_TEST =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
  '<rect width="9" height="9" fill="#ffffff"/>' +
  '<path fill="#000000" d="M2 2h1v1h-1zM3 2h1v1h-1zM5 2h1v1h-1zM2 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM2 5h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1z"/>' +
  "</svg>";

/** El catálogo de la app de prueba. */
export const CATALOG: CatalogItem[] = [
  { iitem: "itm-pizza", codigo: "P01", nombre: "Pizza margarita", precio: 25000, tipo: "producto", bactivo: true },
  { iitem: "itm-limonada", codigo: "L01", nombre: "Limonada de maracuyá", precio: 6000, tipo: "producto", bactivo: true },
];

/**
 * Crea el api-crm simulado: guarda cada llamada y devuelve datos plausibles.
 *
 * Además de los pedidos y los pagos, responde a las rutas de la familia: el acceso por enlace
 * (`/acceso/enlace`), el mapa del sistema (`/sistema/permisos/…`), el cambio de nombre
 * (`/sistema/usuarios/…`).
 */
export function crmClientFalse(
  options: {
    pedido?: Partial<CrmOrder>;
    falloErrores?: boolean;
    estadoPago?: StatePaymentCrm["estado"];
    sinPasarela?: boolean;
    roles?: Record<string, string>;
    /** El comprobante que devuelve la API (`GET pagos/comprobante/{referencia}`); si no, `null`. */
    comprobante?: ComprobanteCrm | null;
    /** El importe que devuelve el estado del pago. */
    montoPago?: number;
    /** El mensaje para el cliente que devuelve el estado del pago. */
    mensajePago?: string;
    /** Los contactos de asistencia humana de la app (los de la ficha pública). */
    contactos?: { nombre: string; telefono: string; rol?: string | null }[];
    /** El enlace de acceso que devuelve la API (`null` = la API no lo da). */
    acceso?: Record<string, unknown> | null;
    /** El mapa de las personas del sistema (por id o teléfono). */
    personas?: Record<string, unknown>;
    /** Lo que devuelve el cambio de nombre. */
    nombre?: { ok?: boolean; propagado?: { crm?: boolean; rag?: boolean }; error?: string };
  } = {},
): CrmFalse {
  const calls: CallCrm[] = [];
  const anota = (method: string, data: Record<string, unknown>): void => {
    calls.push({ metodo: method, datos: data });
  };
  const order: CrmOrder = {
    referencia: "PED-12345",
    estado: "recibido",
    entrega: "domicilio",
    total: 56000,
    items: [{ nombre: "Pizza margarita", cantidad: 2, precio: 25000 }],
    pago: {
      referencia: "PAG-999",
      estado: "pendiente",
      metodo: "transferencia",
      url_pago: "https://pagar.ejemplo/PED-12345",
      instrucciones: "Transferi a la cuenta de prueba y sube el comprobante.",
    },
    cliente: { telefono: "573100000000" },
    ...options.pedido,
  };
  const crm: CrmFalse = {
    llamadas: calls,
    hay: true,
    base: "http://api-crm-falso/api",
    pedir: async (route: string, op?: { metodo?: string; cuerpo?: unknown }) => {
      anota("pedir", { ruta: route, metodo: op?.metodo ?? "GET", cuerpo: op?.cuerpo });
      const tel = route.match(/telefono=(\d+)/)?.[1] ?? "";
      if (route.startsWith("/bot/rol")) return { rol: options.roles?.[tel] ?? "usuario" };
      // EL ACCESO POR ENLACE: lo mina la API (de un solo uso, 15 minutos).
      if (route === "/acceso/enlace") {
        if (options.acceso === null) throw new Error("la API no devolvio el enlace");
        return {
          ok: true,
          enlace: {
            codigo: "000007",
            fragmento: "#u-login-000007",
            url: "https://front.ejemplo/#u-login-000007",
            expira: "2026-12-01T15:15:00.000Z",
            expira_en_minutos: 15,
            usuario: { iusuario: "573100000000", nombre: "Persona Nueva", existed: false },
            ...(options.acceso ?? {}),
          },
        };
      }
      // EL MAPA DEL SISTEMA: el nombre va primero y las apps traen su nombre.
      if (route.startsWith("/sistema/permisos/")) {
        const id = decodeURIComponent(route.slice("/sistema/permisos/".length));
        return options.personas?.[id] ?? {};
      }
      // EL NOMBRE: se guarda en todo el sistema (y se dice a quién le llegó).
      if (route.startsWith("/sistema/usuarios/")) {
        return { ok: true, usuario: {}, propagado: { crm: true, rag: true }, ...(options.nombre ?? {}) };
      }
      return {};
    },
    reportarError: async (e) => {
      anota("reportarError", { ...e });
      if (options.falloErrores) throw new Error("api-crm caido");
      return { ierror: 7 };
    },
    crearPedido: async (p) => {
      anota("crearPedido", { ...p } as unknown as Record<string, unknown>);
      return order;
    },
    estadoPedido: async (reference) => {
      anota("estadoPedido", { referencia: reference });
      return { ...order, referencia: reference };
    },
    estadoPago: async (reference) => {
      anota("estadoPago", { referencia: reference });
      return { intento: { estado: "pendiente", url_pago: "https://pagar.ejemplo/PED-12345" } };
    },
    pedirCodigo: async (phone) => {
      anota("pedirCodigo", { telefono: phone });
      return { ok: true, expira_en: "10 min" };
    },
    verificarCodigo: async (phone, code) => {
      anota("verificarCodigo", { telefono: phone, codigo: code });
      return { token: "token-de-cliente-de-prueba" };
    },
    catalogo: async () => {
      anota("catalogo", {});
      return { items: CATALOG, total: CATALOG.length };
    },
    appPublica: async () => ({ nombre: "App de ejemplo", modo: "restaurante", contactos: options.contactos ?? [] }),
    calificar: async (p) => {
      anota("calificar", { ...p } as unknown as Record<string, unknown>);
      return { insatisfecho: Number(p.valor) <= 2, itiquete_queja: "TIQ-1" };
    },
    intentoPago: async (p) => {
      anota("intentoPago", { ...p } as unknown as Record<string, unknown>);
      return { referencia: "PAG-777", url_pago: "https://pagar.ejemplo/PAG-777", instrucciones: "Paga por la pasarela.", estado: "pendiente" };
    },
    crearLinkPago: async (p) => {
      anota("crearLinkPago", { ...p } as unknown as Record<string, unknown>);
      if (options.sinPasarela) throw new Error("la empresa no tiene Wompi");
      return { url: "https://checkout.wompi.co/l/LNK-1", referencia: "LNK-1", qr_svg: QR_SVG_TEST, expira_en: "30 min" };
    },
    estadoPagoReal: async (p) => {
      anota("estadoPagoReal", { ...p } as unknown as Record<string, unknown>);
      return {
        estado: options.estadoPago ?? "PENDING",
        referencia: "PAG-999",
        ...(options.montoPago ? { monto: options.montoPago } : {}),
        ...(options.mensajePago ? { mensaje_cliente: options.mensajePago } : {}),
      };
    },
    comprobantePago: async (p) => {
      anota("comprobantePago", { ...p } as unknown as Record<string, unknown>);
      return options.comprobante ?? null;
    },
    reenviarLinkPago: async (p) => {
      anota("reenviarLinkPago", { ...p } as unknown as Record<string, unknown>);
      return { url: "https://checkout.wompi.co/l/LNK-2", referencia: "LNK-2", qr_svg: QR_SVG_TEST, estado_link: "vigente" };
    },
    solicitarFactura: async (p) => {
      anota("solicitarFactura", { ...p } as unknown as Record<string, unknown>);
      return { origen: "tiquete", id: "9" };
    },
    mediosPago: async (iapp) => {
      anota("mediosPago", { iapp });
      const media: MedioPaymentCrm[] = [
        { id: "wompi", metodo: "tarjeta", nombre: "Tarjeta o PSE", disponible: false },
        { id: "transferencia", metodo: "transferencia", nombre: "Transferencia", disponible: true, bancos: [{ banco: "Nequi", numero: "3000000000", titular: "Prueba" }] },
        { id: "efectivo", metodo: "efectivo", nombre: "Efectivo", disponible: true },
      ];
      return { medios: media };
    },
  };
  return crm;
}

/**
 * El guardián simulado (en producción contesta el CRM). La clase sale de un trozo del id del mensaje, y `null` es «sin revisar»;
 * lo que no casa es normal. Anota lo que se le pregunta.
 */
export function guardianFalse(marks: Record<string, Clase | null> = {}): Guardian & { preguntas: GuardQuestion[] } {
  const preguntas: GuardQuestion[] = [];
  const claseOf = (id: string): Clase | null => {
    const hit = Object.entries(marks).find(([k]) => id.toLowerCase().includes(k.toLowerCase()));
    return hit ? hit[1] : "normal";
  };
  const guardian: Guardian = (q) => {
    preguntas.push(q);
    const ids = [q.wamid ?? "", ...q.previos ?? []];
    return Promise.resolve({ clase: claseOf(q.wamid ?? ""), limpios: new Set(ids.filter((id) => claseOf(id) === "normal")) });
  };
  return Object.assign(guardian, { preguntas });
}

/** Un lanzamiento de sub-agente (lo que se lanzó). */
export type LaunchFalse = { modelo: string; perfil: string; prompt: string };

/**
 * El lanzador simulado: decide la respuesta según el prompt y ANOTA con qué modelo se lanzó.
 */
export function launcherFalse(responses: Record<string, string> = {}): Launcher & { lanzamientos: LaunchFalse[]; clasificaciones: { modelo: string; mensaje: string; rama: string }[] } {
  const launches: LaunchFalse[] = [];
  const classifications: { modelo: string; mensaje: string; rama: string }[] = [];
  const porDefecto: Record<string, string> = {
    "resume incidencias": JSON.stringify({ veridico: true, titulo: "Tono seco del bot", descripcion: "El bot responde con un tono que no_pidio el cliente", severidad: "media" }),
    "prepara pedidos": JSON.stringify({
      items: [{ nombre: "pizza margarita", cantidad: 2 }],
      entrega: "domicilio",
      direccion: "Cra 10 # 20-30, Armenia",
      notas: "",
      pago: { metodo: "transferencia", banco: "nequi" },
    }),
    "referencia de su pedido": JSON.stringify({ referencia: "PED-12345" }),
    "lee una queja": JSON.stringify({ valor: 1, comentario: "La comida llego fria", referencia: "PED-12345" }),
    "pide para pagar": JSON.stringify({ monto: 56000, metodo: "transferencia", banco: "nequi" }),
  };
  const launcher = async (op: { modelo: string; perfil: string; prompt: string }): Promise<Result> => {
    if (op.prompt.startsWith("Eres un clasificador")) {
      // LA CLASIFICACIÓN DEL MODELO (cuando el clasificador local falso no sabe): una clave «clasificador» de
      // `respuestas` manda; si no, decide `ramaDePrueba` (un mapa de palabras SOLO de prueba: producción decide por NLP).
      const message = op.prompt.split("## Ultimo mensaje del cliente").pop() ?? "";
      const rama = responses["clasificador"] ?? ramaOfTest(message);
      classifications.push({ modelo: op.modelo, mensaje: message.trim(), rama });
      return { texto: rama, sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
    }
    launches.push({ modelo: op.modelo, perfil: op.perfil, prompt: op.prompt });
    if (op.prompt.includes("extrae el nombre propio") && responses["nombre"] === undefined) {
      // EL EXTRACTOR DE NOMBRES de las pruebas (un doble del sub-agente): la palabra que sigue a la presentación.
      const message = op.prompt.split("## Ultimo mensaje del cliente").pop() ?? "";
      const m = /(?:me llamo|mi nombre es|my name is|je m'appelle)\s+([\p{L}]+(?:\s+[\p{Lu}][\p{L}]+)?)/iu.exec(message);
      return { texto: JSON.stringify({ nombre: m?.[1] ?? null }), sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
    }
    const minus = op.prompt.toLowerCase();
    let text = "";
    for (const [key, value] of Object.entries({ ...porDefecto, ...responses })) {
      if (minus.includes(key)) {
        text = value;
        break;
      }
    }
    if (!text) text = "Respuesta del sub-agente simulado.";
    return { texto: text, sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
  };
  return Object.assign(launcher, { lanzamientos: launches, clasificaciones: classifications });
}

/**
 * EL «MODELO» CLASIFICADOR DE LAS PRUEBAS: un mapa de palabras que hace de doble del modelo/clasificador real.
 * SOLO existe en las pruebas (producción decide por intención con el clasificador multilingüe y el modelo); el orden
 * imita la prioridad de las ramas (lo más específico primero).
 */
export function ramaOfTest(text: string): string {
  const t = text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const hay = (...ps: string[]) => ps.some((p) => t.includes(p));
  if (hay("codigo", "commit", "endpoint", "deploy", "logica de negocio")) return "codigo";
  if (hay("ya pague", "acabo de pagar", "ya transferi", "ya consigne")) return "ya_pague";
  if (hay("link") && hay("no me llego", "reenvia", "vencio", "otra vez")) return "reenviar_link";
  if (hay("entrar", "registrarme", "mi cuenta", "ingresar", "acceder")) return "acceso";
  if (hay("me llamo", "mi nombre es")) return "nombre";
  if (hay("anota", "apunta", "en los errores", "es un error", "registra el")) return "errores";
  if (hay("factura")) return "factura";
  if (hay("hablar con una persona", "humano", "asesor", "encargado")) return "humano";
  if (hay("como va mi pedido", "estado de mi pedido", "donde esta mi pedido", "estado del pedido")) return "estado_pedido";
  if (hay("pagar", "link de pago", "cobrame", "cuanto tengo que")) return "pago";
  if (hay("reserv", "mesa para")) return "reserva";
  if (hay("queja", "pesimo", "mala atencion", "reclamo", "llego fria")) return "queja";
  if (hay("pedir", "pedido", "encargar", "ordenar", "quiero dos", "quiero una")) return "tiquetes";
  return "charla";
}

/**
 * Una llamada al clasificador local simulado (lo que se le pidió: el texto y las etiquetas).
 */
export type CallClassifier = { texto: string; etiquetas: string[] };

/** Lo que responde el clasificador simulado: una clasificación, `null` (no sabe) o una función. */
export type ResponseClassifier = Classified | null | ((text: string, labels: string[]) => Classified | null);

/**
 * El clasificador local simulado: ANOTA lo que le piden y devuelve lo que se le dice.
 * Por defecto NO sabe de nada (`null`): así el enrutador pregunta al modelo, como antes.
 */
export function classifierFalse(response: ResponseClassifier = null): Classifier & { llamadas: CallClassifier[] } {
  const calls: CallClassifier[] = [];
  const classifier = async (text: string, labels: string[]): Promise<Classified | null> => {
    calls.push({ texto: text, etiquetas: labels });
    if (typeof response === "function") return response(text, labels);
    return response;
  };
  return Object.assign(classifier, { llamadas: calls });
}

/**
 * LA IDENTIDAD SIMULADA: el mapa de las personas del sistema y los cambios de nombre (con lo que devuelven).
 */
export function identidadFalse(
  options: {
    personas?: Record<string, PersonSystem>;
    nombre?: { ok?: boolean; propagado?: { crm?: boolean; rag?: boolean }; error?: string };
  } = {},
): ClienteIdentidad & { cambios: { iusuario: string; nombre: string }[] } {
  const cambios: { iusuario: string; nombre: string }[] = [];
  const client: ClienteIdentidad = {
    hay: true,
    async persona(iusuario) {
      return options.personas?.[iusuario] ?? null;
    },
    async cambiarNombre(iusuario, name) {
      cambios.push({ iusuario, nombre: name });
      const ok = options.nombre?.ok !== false;
      return {
        ok,
        propagado: options.nombre?.propagado ?? { crm: true, rag: true },
        error: ok ? undefined : (options.nombre?.error ?? "la API no guardo el nombre"),
      };
    },
  };
  return Object.assign(client, { cambios });
}

/**
 * EL PERFIL EMBEBIDO SIMULADO (el embebedor de usuarios del CRM): anota lo que se alimenta y devuelve el contexto dado.
 */
export function profileFalse(context: ContextProfile | null = null): ClienteProfile & { alimentados: { telefono: string; iapp?: string | null; textos?: string[]; preferencias?: Record<string, unknown> }[] } {
  const fed: { telefono: string; iapp?: string | null; textos?: string[]; preferencias?: Record<string, unknown> }[] = [];
  const client: ClienteProfile = {
    hay: true,
    async alimentar(p) {
      fed.push(p);
      return true;
    },
    async leer() {
      return context;
    },
  };
  return Object.assign(client, { alimentados: fed });
}

/** El cuerpo de Meta de un texto (lo arma el traductor): para probar el envío sin repetir la forma de Meta. */
export function textBody(destino: string, texto: string): Record<string, unknown> {
  const out = aMeta({ texto }, destino);
  if (!out.ok) throw new Error(out.error);
  return out.envios[0]!.cuerpo;
}
