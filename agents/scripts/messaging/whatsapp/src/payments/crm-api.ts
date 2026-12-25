/**
 * CLIENTE DE api-crm: la API que manda sobre pedidos, pagos, calificaciones y errores.
 *
 * Reglas del contrato (ver `specs/api-crm.md` del repo crm):
 *   - Base: `http://127.0.0.1:8431/api` (en el VPS, la variable `WA_CRM_API`).
 *   - `x-app: <iapp>` OBLIGATORIA en todo lo de apps (catálogo, pedidos, pagos, cliente).
 *   - El cliente final se identifica con su token (`crm-cliente`) o con `telefono` + `codigo` (OTP).
 *   - El link de pago lo genera SIEMPRE la API: el bot nunca inventa una URL de pago.
 *   - Los errores se reportan sin sesión con la llave del día (`GET errores/llave`).
 */
import type { Config } from "../core/schemas.ts";

/** Un error que viene de la API (con el status). */
/** Un contacto de asistencia humana de la app (lo registra el CRM en los ajustes de la app). */
export type ContactHuman = { nombre: string; telefono: string; rol?: string | null };

export class CrmFailure extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ErrorCrm";
    this.status = status;
  }
}

/** Lo que devuelve `POST pedidos`. */
export type CrmOrder = {
  referencia: string;
  estado: string;
  entrega: string | null;
  total: number;
  items?: { nombre?: string; cantidad?: number; precio?: number }[];
  pago?: { referencia?: string; estado?: string; metodo?: string; url_pago?: string | null; url_corta?: string | null; instrucciones?: string | null } | null;
  cliente?: { telefono?: string; nombre?: string | null };
  siguiente?: string[];
};

/** Lo que devuelve `GET catalogo/items`. */
export type CatalogItem = { iitem: string; codigo?: string; nombre: string; precio?: number; tipo?: string; bactivo?: boolean };

/** El cliente de la API. */
export type ClienteCrm = {
  /** ¿Hay API configurada? */
  hay: boolean;
  /** La base (sin barra final). */
  base: string;
  /** Pide una ruta. */
  pedir: (route: string, op?: { metodo?: string; cuerpo?: unknown; token?: string | null; iapp?: string | null }) => Promise<any>;
  /** Reporta un error (sin sesión, con la llave del día). */
  reportarError: (e: { titulo: string; descripcion: string; severidad?: "baja" | "media" | "alta"; ruta?: string; contexto?: Record<string, unknown> }) => Promise<{ ierror: number }>;
  /** Crea un pedido (la API devuelve el pago con su link). */
  crearPedido: (p: { items: { iitem: string; cantidad: number; notas?: string }[]; entrega?: "domicilio" | "recoger"; direccion?: { nombre?: string; direccion?: string; referencia?: string }; notas?: string; pago: { metodo: "transferencia" | "tarjeta" | "efectivo"; banco?: string; proveedor?: string }; telefono?: string; codigo?: string; token?: string | null; iapp: string }) => Promise<CrmOrder>;
  /** El estado de un pedido (por referencia: la referencia ES el token). */
  estadoPedido: (reference: string, iapp: string) => Promise<CrmOrder>;
  /** El estado de un pago (por referencia). */
  estadoPago: (reference: string, iapp: string) => Promise<{ intento?: { estado?: string; url_pago?: string | null; instrucciones?: string | null }; eventos?: unknown[] }>;
  /** Pide un código de un solo uso al cliente (lo manda el servicio de WhatsApp: este bot). */
  pedirCodigo: (phone: string, iapp: string) => Promise<{ ok?: boolean; expira_en?: string }>;
  /** Verifica el código y devuelve la sesión del cliente. */
  verificarCodigo: (phone: string, code: string, iapp: string) => Promise<{ token?: string }>;
  /** El catálogo de la app. */
  catalogo: (iapp: string, q?: string) => Promise<{ items: CatalogItem[]; total?: number }>;
  /** La ficha pública de la app. */
  appPublica: (iapp: string) => Promise<{ nombre?: string; modo?: string; envio?: number; pedido_minimo?: number; contactos?: ContactHuman[] }>;
  /** Registra una calificación (una nota ≤2 o una queja abre tiquete y avisa a los encargados). */
  calificar: (p: { ipedido: string; iitem: string; valor: number; comentario?: string; iapp: string; token: string }) => Promise<{ insatisfecho?: boolean; itiquete_queja?: string | null }>;
  /** Crea un intento de pago (requiere sesión del CRM: `WA_CRM_TOKEN`). */
  intentoPago: (p: { monto: number; metodo: "transferencia" | "tarjeta" | "efectivo"; banco?: string; proveedor?: string; itiquete?: string; descripcion?: string; iapp: string }) => Promise<{ referencia: string; url_pago?: string | null; instrucciones?: string | null; estado?: string }>;
  /** Herramienta `crear_link_pago` (Wompi de la empresa): link de un solo uso para un pedido o un monto. */
  crearLinkPago: (p: { iapp: string; telefono: string; pedido?: string | null; monto?: number; descripcion?: string }) => Promise<LinkPaymentCrm>;
  /** Herramienta `estado_pago`: el estado REAL (se verifica contra Wompi antes de responder). */
  estadoPagoReal: (p: { iapp: string; pedido?: string | null; referencia?: string | null }) => Promise<StatePaymentCrm>;
  /** Herramienta `reenviar_link_pago`: el link vigente del pedido (o uno nuevo si venció). */
  reenviarLinkPago: (p: { iapp: string; telefono: string; pedido: string }) => Promise<LinkPaymentCrm>;
  /**
   * EL COMPROBANTE DE PAGO (el que genera la API; el bot solo lo manda).
   *
   * Si la API todavía no expone esa ruta (404), devuelve `null`: el bot avisa del RESULTADO del pago
   * (que sí lo trae `estado_pago`) pero no inventa una factura.
   */
  comprobantePago: (p: { iapp: string; referencia: string }) => Promise<ComprobanteCrm | null>;
  /** Los medios manuales de la empresa (transferencia con sus cuentas, efectivo…). */
  mediosPago: (iapp: string) => Promise<{ medios: MedioPaymentCrm[] }>;
  /**
   * REGISTRA LA SOLICITUD DE FACTURA del cliente (la que pide por WhatsApp).
   * No inventa datos fiscales: solo lo que dijo el cliente y lo que la API tiene.
   */
  solicitarFactura: (p: { iapp: string; telefono: string; pedido?: string | null; detalle?: string; correo?: string | null }) => Promise<{ origen: "facturas" | "tiquete"; id: string | null }>;
};

/**
 * Lo que devuelven `crear_link_pago` y `reenviar_link_pago`.
 * `qr_svg` es el QR del link en SVG: WhatsApp no lo acepta, así que el bot lo convierte a PNG
 * (ver `src/qr.ts`) y lo manda como imagen.
 * `url_corta` es la URL corta del pago (la que se manda al cliente): si la API no la da, el bot acorta el enlace
 * con el plugin `url` (el enlace directo de la pasarela no sale nunca).
 */
export type LinkPaymentCrm = { url: string; referencia: string; qr_svg?: string | null; expira_en?: string; estado_link?: string; url_corta?: string | null };

/** Lo que devuelve `estado_pago` (estados de Wompi). */
export type StatePaymentCrm = {
  estado: "PENDING" | "APPROVED" | "DECLINED" | "VOIDED" | "ERROR" | "EXPIRED" | string;
  mensaje_cliente?: string;
  url_pago?: string | null;
  referencia?: string;
  /** El importe del cobro (para el resumen que se le da al cliente). */
  monto?: number;
  /** La descripción del cobro (lleva los productos). */
  descripcion?: string | null;
  /** El QR del link (en SVG). */
  qr_svg?: string | null;
  /** Si la API ya avisó al pagador de este estado (para no mandar el aviso dos veces). */
  notificado?: boolean | null;
  whatsapp_enviado?: boolean | null;
};

/**
 * LO QUE DEVUELVE `GET pagos/comprobante/{referencia}` (el comprobante de pago que genera la API).
 *
 * El bot NO arma el comprobante: lo pide y manda el `texto` tal cual. Si la API no lo tiene (o no
 * expone la ruta), el bot avisa solo del resultado (sin inventar conceptos, comisión ni datos fiscales).
 */
export type ComprobanteCrm = {
  numero?: string | null;
  fecha?: string | null;
  empresa?: { iapp?: string; nombre?: string } | null;
  cliente?: { telefono?: string; nombre?: string | null } | null;
  referencia?: string | null;
  estado?: string | null;
  estado_pago?: string | null;
  conceptos?: { nombre?: string; cantidad?: number; valor_unitario?: number; valor_total?: number }[];
  subtotal?: number;
  comision?: number;
  asume_comision?: boolean | string | null;
  total?: number;
  neto_empresa?: number;
  medio_pago?: string | null;
  wompi_txn_id?: string | null;
  fh_pago?: string | null;
  /** El comprobante en texto plano, listo para WhatsApp. */
  texto?: string | null;
  /** El comprobante en PDF (base64), si la API lo da: sale como documento. */
  pdf_base64?: string | null;
};

/** Un medio de pago de la empresa. */
export type MedioPaymentCrm = { id: string; metodo: string; nombre: string; disponible: boolean; bancos?: { banco: string; numero: string; titular: string | null; prueba?: boolean }[] };

/** Un cliente que no hace nada (sin API configurada): la cola local de errores es el plan B. */
export function emptyClient(): ClienteCrm {
  const no = async (): Promise<any> => {
    throw new CrmFailure("No hay API de api-crm configurada (WA_CRM_API)", 0);
  };
  return {
    hay: false,
    base: "",
    pedir: no,
    reportarError: no,
    crearPedido: no,
    estadoPedido: no,
    estadoPago: no,
    pedirCodigo: no,
    verificarCodigo: no,
    catalogo: no,
    appPublica: no,
    calificar: no,
    intentoPago: no,
    crearLinkPago: no,
    estadoPagoReal: no,
    reenviarLinkPago: no,
    mediosPago: no,
    comprobantePago: no,
    solicitarFactura: no,
  };
}

/**
 * LA LISTA BLANCA DEL CANAL: WhatsApp solo CONSULTA (GET) y CREA (POST). Nunca modifica ni borra.
 * Cada llamada a api-crm pasa por aquí: lo que no esté en la lista no sale (y `tests/lista-blanca.test.ts` falla si
 * el código pide otra cosa). Los POST de consulta (estado, sincronizar, buscar) no cambian datos del negocio.
 *
 * ÚNICA EXCEPCIÓN (pendiente de decisión del autor): PUT /sistema/usuarios/{id} cambia el nombre de LA PROPIA
 * persona que escribe («me llamo…»). Es una modificación: si se decide quitarla, basta con borrar su línea.
 */
export const LIST_BLANCA: { metodo: "GET" | "POST" | "PUT"; ruta: RegExp; que: string }[] = [
  { metodo: "GET", ruta: /^\/errores\/llave$/, que: "llave del día para reportar errores" },
  { metodo: "POST", ruta: /^\/errores\/reportar$/, que: "crear un error" },
  { metodo: "POST", ruta: /^\/pedidos$/, que: "crear un pedido" },
  { metodo: "GET", ruta: /^\/pedidos\/[^/]+$/, que: "consultar un pedido" },
  { metodo: "GET", ruta: /^\/pagos\/intento\/[^/]+$/, que: "consultar un pago" },
  { metodo: "POST", ruta: /^\/pagos\/intento$/, que: "crear un intento de pago" },
  { metodo: "POST", ruta: /^\/pagos\/asistente\/crear-link$/, que: "crear un link de pago" },
  { metodo: "POST", ruta: /^\/pagos\/asistente\/reenviar-link$/, que: "reenviar (o crear) el link vigente" },
  { metodo: "POST", ruta: /^\/pagos\/asistente\/estado$/, que: "consultar el estado de un pago" },
  { metodo: "POST", ruta: /^\/pagos\/asistente\/sincronizar$/, que: "consultar el estado verificado contra la pasarela" },
  { metodo: "GET", ruta: /^\/pagos\/medios$/, que: "consultar los medios de pago" },
  { metodo: "GET", ruta: /^\/pagos\/comprobante\/[^/]+$/, que: "consultar el comprobante" },
  { metodo: "POST", ruta: /^\/cliente\/codigo$/, que: "crear un código de un solo uso" },
  { metodo: "POST", ruta: /^\/cliente\/verificar$/, que: "verificar el código" },
  { metodo: "GET", ruta: /^\/catalogo\/items(\?.*)?$/, que: "consultar el catálogo" },
  { metodo: "GET", ruta: /^\/apps\/[^/]+\/publica$/, que: "consultar la app" },
  { metodo: "POST", ruta: /^\/calificaciones$/, que: "crear una calificación o queja" },
  { metodo: "POST", ruta: /^\/facturas\/solicitudes$/, que: "crear una solicitud de factura" },
  { metodo: "POST", ruta: /^\/acceso\/enlace$/, que: "crear un enlace de acceso" },
  { metodo: "GET", ruta: /^\/sistema\/permisos\/[^/]+$/, que: "consultar el mapa usuario↔apps" },
  { metodo: "GET", ruta: /^\/bot\/rol(\?.*)?$/, que: "consultar el rol" },
  { metodo: "POST", ruta: /^\/bot\/estado$/, que: "entregar un aviso de estado de Meta (lo que dijo del mensaje)" },
  { metodo: "POST", ruta: /^\/bot\/lectura$/, que: "preguntar si el CRM atiende el numero (para no marcar leido)" },
  { metodo: "POST", ruta: /^\/bot\/perfil$/, que: "alimentar el perfil embebido del cliente (embebedor de usuarios)" },
  { metodo: "GET", ruta: /^\/bot\/perfil(\?.*)?$/, que: "consultar el perfil embebido y los clientes parecidos" },
  { metodo: "POST", ruta: /^\/wpp\/recomendaciones$/, que: "dejar las recomendaciones del asesor (nunca se envían)" },
  { metodo: "PUT", ruta: /^\/sistema\/usuarios\/[^/]+$/, que: "EXCEPCIÓN: cambiar el nombre de la propia persona" },
];

/** ¿El canal puede hacer esta llamada? */
export function routePermitted(method: string, route: string): boolean {
  const m = (method || "GET").toUpperCase();
  return LIST_BLANCA.some((r) => r.metodo === m && r.ruta.test(route));
}

/** Crea el cliente de la API. */
export function createCrmClient(cfg: Config): ClienteCrm {
  const base = (cfg.crmApi ?? "").replace(/\/+$/, "");
  if (!base) return emptyClient();

  const pedir = async (
    route: string,
    op: { metodo?: string; cuerpo?: unknown; token?: string | null; iapp?: string | null } = {},
  ): Promise<any> => {
    // LA LISTA BLANCA: el canal solo consulta y crea (ver LISTA_BLANCA).
    if (!routePermitted(op.metodo ?? "GET", route)) {
      throw new CrmFailure(`El canal no puede hacer ${op.metodo ?? "GET"} ${route.split("?")[0]}: solo consulta y crea`, 0);
    }
    const headers: Record<string, string> = { "content-type": "application/json" };
    const token = op.token ?? cfg.crmToken;
    if (token) headers["authorization"] = `Bearer ${token}`;
    if (op.iapp) headers["x-app"] = op.iapp;
    let res: Response;
    try {
      res = await fetch(`${base}${route}`, {
        method: op.metodo ?? "GET",
        headers: headers,
        body: op.cuerpo === undefined ? undefined : JSON.stringify(op.cuerpo),
      });
    } catch (e) {
      throw new CrmFailure(`No se pudo hablar con api-crm (${base}): ${e instanceof Error ? e.message : String(e)}`, 0);
    }
    const text = await res.text();
    let data: any = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: text.slice(0, 300) };
      }
    }
    if (!res.ok) throw new CrmFailure(String(data?.error ?? `api-crm respondió ${res.status}`), res.status);
    return data;
  };

  /** La llave del día (para reportar errores sin sesión). */
  let keyCache: { llave: string; dia: string } | null = null;
  const key = async (): Promise<string> => {
    if (cfg.crmLlave) return cfg.crmLlave;
    const today = new Date().toISOString().slice(0, 10);
    if (keyCache && keyCache.dia === today) return keyCache.llave;
    const r = await pedir("/errores/llave");
    keyCache = { llave: String(r.llave ?? ""), dia: today };
    return keyCache.llave;
  };

  /** Anota un error (o una petición) en el sistema de errores de api-crm. */
  const reportFailure = async (e: { titulo: string; descripcion: string; severidad?: "baja" | "media" | "alta"; ruta?: string; contexto?: Record<string, unknown> }): Promise<{ ierror: number }> => {
    const body: Record<string, unknown> = {
      titulo: e.titulo,
      descripcion: e.descripcion,
      severidad: e.severidad ?? "media",
      apporigin: "whatsapp-bot",
    };
    if (e.ruta) body["ruta"] = e.ruta;
    if (e.contexto) body["contexto"] = e.contexto;
    body["llave"] = await key();
    const r = await pedir("/errores/reportar", { metodo: "POST", cuerpo: body });
    return { ierror: Number(r.ierror) };
  };

  return {
    hay: true,
    base,
    pedir,
    reportarError: reportFailure,
    async crearPedido(p) {
      const body: Record<string, unknown> = {
        items: p.items.map((i) => ({ iitem: i.iitem, cantidad: i.cantidad, ...(i.notas ? { notas: i.notas } : {}) })),
        entrega: p.entrega ?? "domicilio",
        pago: p.pago,
      };
      if (p.direccion) body["direccion"] = p.direccion;
      if (p.notas) body["notas"] = p.notas;
      if (p.telefono) body["telefono"] = p.telefono;
      if (p.codigo) body["codigo"] = p.codigo;
      return await pedir("/pedidos", { metodo: "POST", cuerpo: body, token: p.token ?? null, iapp: p.iapp });
    },
    async estadoPedido(reference, iapp) {
      return await pedir(`/pedidos/${encodeURIComponent(reference)}`, { iapp });
    },
    async estadoPago(reference, iapp) {
      return await pedir(`/pagos/intento/${encodeURIComponent(reference)}`, { iapp });
    },
    async pedirCodigo(phone, iapp) {
      return await pedir("/cliente/codigo", { metodo: "POST", cuerpo: { telefono: phone }, iapp });
    },
    async verificarCodigo(phone, code, iapp) {
      return await pedir("/cliente/verificar", { metodo: "POST", cuerpo: { telefono: phone, codigo: code }, iapp });
    },
    async catalogo(iapp, q) {
      // El catálogo viene PAGINADO (`?pagina=N&porPagina=M`). Se pide todo de una (porPagina=99999) y, si la API
      // topa el tamaño (el plugin de DER lo topa en 100), se siguen las páginas hasta el total. Antes solo se leía la
      // primera página (20) y el bot no veía 151 de los 171 productos de la app de ejemplo.
      const filter = `&porPagina=99999${q ? `&q=${encodeURIComponent(q)}` : ""}`;
      const items: CatalogItem[] = [];
      let count: number | undefined;
      for (let page = 1; page <= 100; page++) {
        const r = await pedir(`/catalogo/items?pagina=${page}${filter}`, { iapp }) as { items?: CatalogItem[]; total?: number };
        const lote = r.items ?? [];
        count = r.total ?? count;
        items.push(...lote);
        if (!lote.length || (count !== undefined && items.length >= count)) break;
      }
      return { items, total: count ?? items.length };
    },
    async appPublica(iapp) {
      return await pedir(`/apps/${encodeURIComponent(iapp)}/publica`);
    },
    async calificar(p) {
      return await pedir("/calificaciones", {
        metodo: "POST",
        cuerpo: { ipedido: p.ipedido, iitem: p.iitem, valor: p.valor, ...(p.comentario ? { comentario: p.comentario } : {}) },
        token: p.token,
        iapp: p.iapp,
      });
    },
    async intentoPago(p) {
      const body: Record<string, unknown> = { monto: p.monto, metodo: p.metodo };
      if (p.banco) body["banco"] = p.banco;
      if (p.proveedor) body["proveedor"] = p.proveedor;
      if (p.itiquete) body["itiquete"] = p.itiquete;
      if (p.descripcion) body["descripcion"] = p.descripcion;
      return await pedir("/pagos/intento", { metodo: "POST", cuerpo: body, iapp: p.iapp });
    },
    async crearLinkPago(p) {
      const body: Record<string, unknown> = { iapp: p.iapp, telefono: p.telefono };
      if (p.pedido) body["pedido"] = p.pedido;
      if (p.monto) body["monto"] = Math.round(p.monto);
      // Sin pedido, la API exige la descripción del cobro (qué se paga).
      if (p.descripcion) body["descripcion"] = p.descripcion.slice(0, 250);
      return await pedir("/pagos/asistente/crear-link", { metodo: "POST", cuerpo: body, iapp: p.iapp });
    },
    async estadoPagoReal(p) {
      const body: Record<string, unknown> = { iapp: p.iapp };
      if (p.pedido) body["pedido"] = p.pedido;
      if (p.referencia) body["referencia"] = p.referencia;
      // `sincronizar` pregunta a Wompi antes de responder; si la puerta del canal lo niega, el estado guardado.
      try {
        return await pedir("/pagos/asistente/sincronizar", { metodo: "POST", cuerpo: body, iapp: p.iapp });
      } catch (e) {
        if (!(e instanceof CrmFailure) || (e.status !== 401 && e.status !== 403 && e.status !== 404)) throw e;
        return await pedir("/pagos/asistente/estado", { metodo: "POST", cuerpo: body, iapp: p.iapp });
      }
    },
    async reenviarLinkPago(p) {
      return await pedir("/pagos/asistente/reenviar-link", { metodo: "POST", cuerpo: { iapp: p.iapp, telefono: p.telefono, pedido: p.pedido }, iapp: p.iapp });
    },
    async mediosPago(iapp) {
      return await pedir("/pagos/medios", { iapp });
    },
    /**
     * EL COMPROBANTE DE PAGO (el que genera la API).
     *
     * POR QUÉ EL BOT NO LO ARMA: el comprobante (número, fecha, conceptos, subtotal, comisión, total) es
     * un dato de la API: si el bot lo compusiera, se inventaría la factura. Aquí solo se pide y se manda
     * el texto que devuelve.
     */
    async comprobantePago(p) {
      try {
        return await pedir(`/pagos/comprobante/${encodeURIComponent(p.referencia)}`, { iapp: p.iapp });
      } catch (e) {
        // La API puede que todavia no tenga esa ruta (404): el bot avisa del resultado del pago igual.
        if (e instanceof CrmFailure && e.status === 404) return null;
        throw e;
      }
    },
    /**
     * REGISTRA LA SOLICITUD DE FACTURA del cliente.
     *
     * POR QUÉ: api-crm NO tiene (a día de hoy) una ruta de facturas: se buscaron sus rutas
     * (`pagos/asistente/*`, `tiquetes`, `errores`, `calidad/*`) y ninguna crea una solicitud de
     * factura. Por eso la solicitud se registra por la ruta que el bot ya usa para dejar peticiones al
     * equipo (el sistema de errores de api-crm), con el teléfono, el pedido y el texto del cliente.
     * Si algún día api-crm expone esa ruta, esta misma función la usa primero.
     *
     * NUNCA se inventan datos fiscales (nit, correo, dirección): solo va lo que dijo el cliente.
     */
    async solicitarFactura(p) {
      const body: Record<string, unknown> = { iapp: p.iapp, telefono: p.telefono };
      if (p.pedido) body["pedido"] = p.pedido;
      if (p.correo) body["correo"] = p.correo;
      if (p.detalle) body["detalle"] = p.detalle;
      try {
        const r = await pedir("/facturas/solicitudes", { metodo: "POST", cuerpo: body, iapp: p.iapp });
        const id = String(r?.ifactura ?? r?.id ?? r?.referencia ?? "");
        return { origen: "facturas", id: id || null };
      } catch (e) {
        // La ruta de facturas no existe en este api-crm: la solicitud queda como tiquete del equipo.
        // Se acepta cualquier «no la tengo» (404/405) y también un rechazo de la ruta (400/401/403):
        // el tiquete es la ruta que el bot ya usa y funciona con el token de canal.
        if (!(e instanceof CrmFailure) || ![400, 401, 403, 404, 405].includes(e.status)) throw e;
        const description = [
          `El cliente pide su factura${p.pedido ? ` del pedido ${p.pedido}` : ""}.`,
          p.detalle ? `Lo que escribió: ${p.detalle}` : "",
          p.correo ? `Correo que da: ${p.correo}` : "",
        ].filter(Boolean).join(" ");
        const r = await reportFailure({
          titulo: `Solicitud de factura${p.pedido ? ` (${p.pedido})` : ""}`,
          descripcion: description,
          severidad: "baja",
          contexto: { canal: "whatsapp", iapp: p.iapp, telefono: p.telefono, pedido: p.pedido ?? null, correo: p.correo ?? null },
        });
        return { origen: "tiquete", id: String(r.ierror) };
      }
    },
  };
}
