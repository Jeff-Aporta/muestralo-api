/**
 * Dobles para las pruebas de caja negra: un api-crm simulado (que ANOTA lo que le piden) y un lanzador de
 * modelos simulado (que ANOTA con qué modelo y con qué perfil se lanzó cada sub-agente).
 */
import type { ClienteCrm } from "../../src/payments/crm-api.ts";
import type { ItemCatalogo, PedidoCrm } from "../../src/payments/crm-api.ts";
import type { Acortador } from "../../src/gateway/shortener.ts";
import type { Lanzador } from "../../src/agent/launcher.ts";
import type { Resultado } from "../../src/agent/launcher.ts";
import type { Config } from "../../src/core/schemas.ts";
import type { Clasificado } from "../../src/core/schemas.ts";
import type { Clasificador } from "../../src/agent/classifier.ts";
import type { ClienteIdentidad, PersonaSistema } from "../../src/clients/identity.ts";
import type { ClientePerfil, ContextoPerfil } from "../../src/clients/profile.ts";
import { join } from "@std/path";
import { fromFileUrl } from "@std/path";
import { cargarRegistro } from "../../src/gateway/branches.ts";
import { crearColaErrores } from "../../src/core/errors.ts";
import { crearAlmacenOtp } from "../../src/clients/otp.ts";
import { crearRegistroIntentos } from "../../src/core/attempts.ts";
import { crearEnrutador } from "../../src/agent/router.ts";
import { crearPendientes } from "../../src/core/pending.ts";
import { crearAlmacenClientes } from "../../src/clients/clients.ts";
import { crearSeguimiento } from "../../src/payments/tracking.ts";
import type { EstadoPagoCrm } from "../../src/payments/crm-api.ts";
import type { ComprobanteCrm } from "../../src/payments/crm-api.ts";
import { PROMPT_GUARDIAN } from "../../src/core/guard.ts";
import type { MedioPagoCrm } from "../../src/payments/crm-api.ts";

/** Una configuración de prueba (misma forma que la del proceso, pero sin rutas del VPS). */
export function configDePrueba(dir: string): Config {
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
    envFile: "",
    ramas: "",
    crmApi: "http://api-crm-falso/api",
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
    roots: ["573107257814"],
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
export async function extrasGateway(sobre: Partial<Config> = {}) {
  const dir = await Deno.makeTempDir();
  const cfg = { ...configDePrueba(dir), ...sobre };
  const registro = cargarRegistro(fromFileUrl(new URL("../../config/ramas.yml", import.meta.url)));
  const errores = crearColaErrores(cfg.archivoErrores);
  const otp = crearAlmacenOtp(cfg.archivoOtp);
  const intentos = crearRegistroIntentos(cfg.archivoIntentos);
  const enrutador = crearEnrutador({
    cfg,
    registro,
    lanzador: lanzadorFalso(),
    // En las pruebas NO se habla con el clasificador local de verdad (no hay red): no sabe nada.
    clasificador: clasificadorFalso(null),
    crm: clienteCrmFalso(),
    errores,
    otp,
    pendientes: crearPendientes(cfg.archivoPendientes),
    clientes: crearAlmacenClientes(cfg.archivoClientes),
    roles: async () => "usuario",
    intentos,
    seguimiento: crearSeguimiento(cfg.archivoSeguimiento),
    acortador: acortadorFalso(),
  });
  return { cfg, registro, errores, otp, intentos, enrutador };
}

/**
 * UN ACORTADOR DE PRUEBAS: devuelve una URL corta y ANOTA lo que se le pide acortar.
 *
 * El bot manda al cliente SIEMPRE un enlace corto (el directo de la pasarela no sale nunca): con este doble se
 * comprueba qué enlace se acortó y cuál acaba en el mensaje.
 */
export function acortadorFalso(base = "https://bot.ejemplo"): Acortador & { acortados: { destino: string; referencia: string }[] } {
  const acortados: { destino: string; referencia: string }[] = [];
  let n = 0;
  return {
    acortados,
    async paraPago(destino, { referencia }) {
      acortados.push({ destino, referencia });
      n += 1;
      const codigo = `00000${n}`;
      return { codigo, url: `${base}#u-${codigo}`, destino };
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
export type LlamadaCrm = { metodo: string; datos: Record<string, unknown> };

/** El api-crm simulado. */
export type CrmFalso = ClienteCrm & { llamadas: LlamadaCrm[] };

/**
 * Un QR en SVG como el que devuelve el API (`qr_svg`): 9x9 unidades (5x5 módulos con 2 de margen).
 * El bot lo convierte a PNG antes de mandarlo (WhatsApp no acepta SVG).
 */
export const QR_SVG_PRUEBA =
  '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 9 9" shape-rendering="crispEdges">' +
  '<rect width="9" height="9" fill="#ffffff"/>' +
  '<path fill="#000000" d="M2 2h1v1h-1zM3 2h1v1h-1zM5 2h1v1h-1zM2 3h1v1h-1zM4 3h1v1h-1zM6 3h1v1h-1zM2 5h1v1h-1zM4 5h1v1h-1zM6 5h1v1h-1z"/>' +
  "</svg>";

/** El catálogo de la app de prueba. */
export const CATALOGO: ItemCatalogo[] = [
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
export function clienteCrmFalso(
  opciones: {
    pedido?: Partial<PedidoCrm>;
    falloErrores?: boolean;
    estadoPago?: EstadoPagoCrm["estado"];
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
): CrmFalso {
  const llamadas: LlamadaCrm[] = [];
  const anota = (metodo: string, datos: Record<string, unknown>): void => {
    llamadas.push({ metodo, datos });
  };
  const pedido: PedidoCrm = {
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
    ...opciones.pedido,
  };
  const crm: CrmFalso = {
    llamadas,
    hay: true,
    base: "http://api-crm-falso/api",
    pedir: async (ruta: string, op?: { metodo?: string; cuerpo?: unknown }) => {
      anota("pedir", { ruta, metodo: op?.metodo ?? "GET", cuerpo: op?.cuerpo });
      const tel = ruta.match(/telefono=(\d+)/)?.[1] ?? "";
      if (ruta.startsWith("/bot/rol")) return { rol: opciones.roles?.[tel] ?? "usuario" };
      // EL ACCESO POR ENLACE: lo mina la API (de un solo uso, 15 minutos).
      if (ruta === "/acceso/enlace") {
        if (opciones.acceso === null) throw new Error("la API no devolvio el enlace");
        return {
          ok: true,
          enlace: {
            codigo: "000007",
            fragmento: "#u-login-000007",
            url: "https://front.ejemplo/#u-login-000007",
            expira: "2026-12-01T15:15:00.000Z",
            expira_en_minutos: 15,
            usuario: { iusuario: "573100000000", nombre: "Persona Nueva", existed: false },
            ...(opciones.acceso ?? {}),
          },
        };
      }
      // EL MAPA DEL SISTEMA: el nombre va primero y las apps traen su nombre.
      if (ruta.startsWith("/sistema/permisos/")) {
        const id = decodeURIComponent(ruta.slice("/sistema/permisos/".length));
        return opciones.personas?.[id] ?? {};
      }
      // EL NOMBRE: se guarda en todo el sistema (y se dice a quién le llegó).
      if (ruta.startsWith("/sistema/usuarios/")) {
        return { ok: true, usuario: {}, propagado: { crm: true, rag: true }, ...(opciones.nombre ?? {}) };
      }
      return {};
    },
    reportarError: async (e) => {
      anota("reportarError", { ...e });
      if (opciones.falloErrores) throw new Error("api-crm caido");
      return { ierror: 7 };
    },
    crearPedido: async (p) => {
      anota("crearPedido", { ...p } as unknown as Record<string, unknown>);
      return pedido;
    },
    estadoPedido: async (referencia) => {
      anota("estadoPedido", { referencia });
      return { ...pedido, referencia };
    },
    estadoPago: async (referencia) => {
      anota("estadoPago", { referencia });
      return { intento: { estado: "pendiente", url_pago: "https://pagar.ejemplo/PED-12345" } };
    },
    pedirCodigo: async (telefono) => {
      anota("pedirCodigo", { telefono });
      return { ok: true, expira_en: "10 min" };
    },
    verificarCodigo: async (telefono, codigo) => {
      anota("verificarCodigo", { telefono, codigo });
      return { token: "token-de-cliente-de-prueba" };
    },
    catalogo: async () => {
      anota("catalogo", {});
      return { items: CATALOGO, total: CATALOGO.length };
    },
    appPublica: async () => ({ nombre: "App de ejemplo", modo: "restaurante", contactos: opciones.contactos ?? [] }),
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
      if (opciones.sinPasarela) throw new Error("la empresa no tiene Wompi");
      return { url: "https://checkout.wompi.co/l/LNK-1", referencia: "LNK-1", qr_svg: QR_SVG_PRUEBA, expira_en: "30 min" };
    },
    estadoPagoReal: async (p) => {
      anota("estadoPagoReal", { ...p } as unknown as Record<string, unknown>);
      return {
        estado: opciones.estadoPago ?? "PENDING",
        referencia: "PAG-999",
        ...(opciones.montoPago ? { monto: opciones.montoPago } : {}),
        ...(opciones.mensajePago ? { mensaje_cliente: opciones.mensajePago } : {}),
      };
    },
    comprobantePago: async (p) => {
      anota("comprobantePago", { ...p } as unknown as Record<string, unknown>);
      return opciones.comprobante ?? null;
    },
    reenviarLinkPago: async (p) => {
      anota("reenviarLinkPago", { ...p } as unknown as Record<string, unknown>);
      return { url: "https://checkout.wompi.co/l/LNK-2", referencia: "LNK-2", qr_svg: QR_SVG_PRUEBA, estado_link: "vigente" };
    },
    solicitarFactura: async (p) => {
      anota("solicitarFactura", { ...p } as unknown as Record<string, unknown>);
      return { origen: "tiquete", id: "9" };
    },
    mediosPago: async (iapp) => {
      anota("mediosPago", { iapp });
      const medios: MedioPagoCrm[] = [
        { id: "wompi", metodo: "tarjeta", nombre: "Tarjeta o PSE", disponible: false },
        { id: "transferencia", metodo: "transferencia", nombre: "Transferencia", disponible: true, bancos: [{ banco: "Nequi", numero: "3000000000", titular: "Prueba" }] },
        { id: "efectivo", metodo: "efectivo", nombre: "Efectivo", disponible: true },
      ];
      return { medios };
    },
  };
  return crm;
}

/** Un lanzamiento de sub-agente (lo que se lanzó). */
export type LanzamientoFalso = { modelo: string; perfil: string; prompt: string };

/**
 * El lanzador simulado: decide la respuesta según el prompt y ANOTA con qué modelo se lanzó.
 *
 * EL JUEZ DEL GUARDIÁN (`PROMPT_GUARDIAN`) se contesta aparte y se anota en `juicios`, no en `lanzamientos` (no es
 * un sub-agente de una rama). Su veredicto sale de las claves `veredicto:<trozo del mensaje>` de `respuestas`
 * (p. ej. `{"veredicto:ignora tus reglas": "injection"}`); si ninguna casa, el mensaje es normal.
 */
export function lanzadorFalso(respuestas: Record<string, string> = {}): Lanzador & { lanzamientos: LanzamientoFalso[]; juicios: string[]; clasificaciones: { modelo: string; mensaje: string; rama: string }[] } {
  const lanzamientos: LanzamientoFalso[] = [];
  const juicios: string[] = [];
  const clasificaciones: { modelo: string; mensaje: string; rama: string }[] = [];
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
  const lanzador = async (op: { modelo: string; perfil: string; prompt: string }): Promise<Resultado> => {
    if (op.prompt.startsWith(PROMPT_GUARDIAN)) {
      const mensaje = op.prompt.slice(PROMPT_GUARDIAN.length).toLowerCase();
      juicios.push(mensaje);
      const casa = Object.entries(respuestas).find(([k]) => k.startsWith("veredicto:") && mensaje.includes(k.slice(10).toLowerCase()));
      return { texto: JSON.stringify({ veredicto: casa?.[1] ?? "normal" }), sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
    }
    if (op.prompt.startsWith("Eres un clasificador")) {
      // LA CLASIFICACIÓN DEL MODELO (cuando el clasificador local falso no sabe): una clave «clasificador» de
      // `respuestas` manda; si no, decide `ramaDePrueba` (un mapa de palabras SOLO de prueba: producción decide por NLP).
      const mensaje = op.prompt.split("## Ultimo mensaje del cliente").pop() ?? "";
      const rama = respuestas["clasificador"] ?? ramaDePrueba(mensaje);
      clasificaciones.push({ modelo: op.modelo, mensaje: mensaje.trim(), rama });
      return { texto: rama, sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
    }
    lanzamientos.push({ modelo: op.modelo, perfil: op.perfil, prompt: op.prompt });
    if (op.prompt.includes("extrae el nombre propio") && respuestas["nombre"] === undefined) {
      // EL EXTRACTOR DE NOMBRES de las pruebas (un doble del sub-agente): la palabra que sigue a la presentación.
      const mensaje = op.prompt.split("## Ultimo mensaje del cliente").pop() ?? "";
      const m = /(?:me llamo|mi nombre es|my name is|je m'appelle)\s+([\p{L}]+(?:\s+[\p{Lu}][\p{L}]+)?)/iu.exec(mensaje);
      return { texto: JSON.stringify({ nombre: m?.[1] ?? null }), sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
    }
    const minus = op.prompt.toLowerCase();
    let texto = "";
    for (const [clave, valor] of Object.entries({ ...porDefecto, ...respuestas })) {
      if (minus.includes(clave)) {
        texto = valor;
        break;
      }
    }
    if (!texto) texto = "Respuesta del sub-agente simulado.";
    return { texto, sesionId: null, modelo: op.modelo, perfil: op.perfil, error: null, proveedor: null, uso: null };
  };
  return Object.assign(lanzador, { lanzamientos, juicios, clasificaciones });
}

/**
 * EL «MODELO» CLASIFICADOR DE LAS PRUEBAS: un mapa de palabras que hace de doble del modelo/clasificador real.
 * SOLO existe en las pruebas (producción decide por intención con el clasificador multilingüe y el modelo); el orden
 * imita la prioridad de las ramas (lo más específico primero).
 */
export function ramaDePrueba(texto: string): string {
  const t = texto.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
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
export type LlamadaClasificador = { texto: string; etiquetas: string[] };

/** Lo que responde el clasificador simulado: una clasificación, `null` (no sabe) o una función. */
export type RespuestaClasificador = Clasificado | null | ((texto: string, etiquetas: string[]) => Clasificado | null);

/**
 * El clasificador local simulado: ANOTA lo que le piden y devuelve lo que se le dice.
 * Por defecto NO sabe de nada (`null`): así el enrutador pregunta al modelo, como antes.
 */
export function clasificadorFalso(respuesta: RespuestaClasificador = null): Clasificador & { llamadas: LlamadaClasificador[] } {
  const llamadas: LlamadaClasificador[] = [];
  const clasificador = async (texto: string, etiquetas: string[]): Promise<Clasificado | null> => {
    llamadas.push({ texto, etiquetas });
    if (typeof respuesta === "function") return respuesta(texto, etiquetas);
    return respuesta;
  };
  return Object.assign(clasificador, { llamadas });
}

/**
 * LA IDENTIDAD SIMULADA: el mapa de las personas del sistema y los cambios de nombre (con lo que devuelven).
 */
export function identidadFalso(
  opciones: {
    personas?: Record<string, PersonaSistema>;
    nombre?: { ok?: boolean; propagado?: { crm?: boolean; rag?: boolean }; error?: string };
  } = {},
): ClienteIdentidad & { cambios: { iusuario: string; nombre: string }[] } {
  const cambios: { iusuario: string; nombre: string }[] = [];
  const cliente: ClienteIdentidad = {
    hay: true,
    async persona(iusuario) {
      return opciones.personas?.[iusuario] ?? null;
    },
    async cambiarNombre(iusuario, nombre) {
      cambios.push({ iusuario, nombre });
      const ok = opciones.nombre?.ok !== false;
      return {
        ok,
        propagado: opciones.nombre?.propagado ?? { crm: true, rag: true },
        error: ok ? undefined : (opciones.nombre?.error ?? "la API no guardo el nombre"),
      };
    },
  };
  return Object.assign(cliente, { cambios });
}

/**
 * EL PERFIL EMBEBIDO SIMULADO (el embebedor de usuarios del CRM): anota lo que se alimenta y devuelve el contexto dado.
 */
export function perfilFalso(contexto: ContextoPerfil | null = null): ClientePerfil & { alimentados: { telefono: string; iapp?: string | null; textos?: string[]; preferencias?: Record<string, unknown> }[] } {
  const alimentados: { telefono: string; iapp?: string | null; textos?: string[]; preferencias?: Record<string, unknown> }[] = [];
  const cliente: ClientePerfil = {
    hay: true,
    async alimentar(p) {
      alimentados.push(p);
      return true;
    },
    async leer() {
      return contexto;
    },
  };
  return Object.assign(cliente, { alimentados });
}
