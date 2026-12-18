/**
 * SEGUIMIENTO DE TIQUETES Y COBROS: cada pedido (o queja) que el bot crea queda vigilado hasta que se finaliza,
 * y cada COBRO (aunque no tenga pedido) queda vigilado hasta que la pasarela lo aprueba o lo rechaza.
 *
 * `revisar()` consulta el estado real en api-crm de los tiquetes abiertos y, si cambió, avisa al cliente
 * («Tu pedido #PED-1 va en estado en_camino»). Al llegar a un estado final se deja de seguir.
 * De los cobros sueltos avisa del RESULTADO (aprobado/rechazado) con el comprobante que da la API: el
 * bot no compone la factura, la pide.
 * El aviso respeta la ventana de 24 h (lo hace el gateway): fuera de ella, si la app tiene plantilla,
 * sale la plantilla; si no la tiene, el aviso QUEDA EN COLA (no se pierde: se reintenta).
 */
import type { ClienteCrm } from "./crm-api.ts";
import { ErrorCrm } from "./crm-api.ts";
import type { ComprobanteCrm } from "./crm-api.ts";
import type { EstadoPagoCrm } from "./crm-api.ts";
import type { OpcionesAviso } from "../core/schemas.ts";
import { escribirJson } from "../core/json-file.ts";
import { leerJson } from "../core/json-file.ts";
import { log } from "../core/log.ts";
import { logError } from "../core/log.ts";
import { pesos } from "../gateway/formats.ts";
import { esPagoFinal, mismoPago, normalizaEstado } from "./payment-states.ts";

/** Un tiquete seguido. */
export type Seguido = {
  referencia: string;
  iapp: string;
  telefono: string;
  iconversacion: string;
  estado: string;
  pago: string | null;
  fh: string;
  /** Qué se sigue: el pedido de un tiquete o un cobro suelto (un link de pago). */
  tipo?: "pedido" | "cobro";
  /** El aviso que todavía no se ha podido entregar (queda en cola, no se pierde). */
  aviso?: string | null;
  /** El estado del que ya se avisó al cliente (para no avisar dos veces). */
  notificado?: string | null;
};

/** El almacén de tiquetes seguidos. */
export type Seguimiento = {
  seguir: (s: Omit<Seguido, "fh">) => Promise<void>;
  /** El último registro seguido de la conversación (el pedido o, si se dice, el cobro). */
  ultimoDe: (iconversacion: string, tipo?: "pedido" | "cobro") => Promise<Seguido | null>;
  abiertos: () => Promise<Seguido[]>;
  actualizar: (referencia: string, estado: string, pago: string | null, extra?: { aviso?: string | null; notificado?: string | null }) => Promise<void>;
  cerrar: (referencia: string) => Promise<void>;
};

/** Estados con los que el tiquete se da por finalizado. */
export const ESTADOS_FINALES = ["entregado", "finalizado", "cerrado", "cancelado", "completado", "rechazado"];

/** ¿Es un estado final? */
export const esFinal = (estado: string): boolean => ESTADOS_FINALES.includes(String(estado ?? "").toLowerCase());

// Los estados de PAGO (los de la pasarela en inglés y los del plugin DER en español) se traducen en
// UN SOLO SITIO: `src/estados-pago.ts`. Aquí y en el enrutador se comparan con `mismoPago`/`esPagoFinal`,
// para que «aprobado» y «APPROVED» sean el mismo estado (si no, el bot avisa dos veces del mismo pago).

type Fichero = { tiquetes: Seguido[] };

/** Crea el almacén de seguimiento sobre un fichero JSON. */
export function crearSeguimiento(ruta: string): Seguimiento {
  const leer = () => leerJson<Fichero>(ruta, { tiquetes: [] });
  return {
    async seguir(s) {
      const f = await leer();
      // Si ya se seguía esa referencia, se conserva lo que ya se sabe (el aviso en cola, lo notificado).
      const previo = f.tiquetes.find((t) => t.referencia === s.referencia);
      f.tiquetes = [...f.tiquetes.filter((t) => t.referencia !== s.referencia), { ...(previo ?? {}), ...s, fh: new Date().toISOString() }];
      await escribirJson(ruta, f);
    },
    async ultimoDe(iconversacion, tipo) {
      const f = await leer();
      return [...f.tiquetes].reverse().find((t) =>
        t.iconversacion === iconversacion && (!tipo || (t.tipo ?? "pedido") === tipo)
      ) ?? null;
    },
    async abiertos() {
      return (await leer()).tiquetes;
    },
    async actualizar(referencia, estado, pago, extra) {
      const f = await leer();
      for (const t of f.tiquetes) {
        if (t.referencia !== referencia) continue;
        Object.assign(t, { estado, pago, ...(extra ?? {}), fh: new Date().toISOString() });
      }
      await escribirJson(ruta, f);
    },
    async cerrar(referencia) {
      const f = await leer();
      f.tiquetes = f.tiquetes.filter((t) => t.referencia !== referencia);
      await escribirJson(ruta, f);
    },
  };
}

/**
 * EL COMPROBANTE DEL COBRO (lo pide la API: el bot no compone la factura).
 *
 * Si la API no lo tiene (todavía no existe esa ruta, o el cobro no está), se devuelve `null` y el bot
 * avisa solo del resultado (sin inventar conceptos, comisión ni datos fiscales).
 */
const comprobanteDe = async (crm: ClienteCrm, t: Seguido): Promise<ComprobanteCrm | null> => {
  try {
    return await crm.comprobantePago({ iapp: t.iapp, referencia: t.referencia });
  } catch (e) {
    logError("cobro_comprobante", e, { referencia: t.referencia });
    return null;
  }
};

/** El documento (el PDF) del comprobante, si la API lo da. */
const documentoDe = (comp: ComprobanteCrm | null): OpcionesAviso | undefined => {
  const pdf = String(comp?.pdf_base64 ?? "").trim();
  if (!pdf) return undefined;
  return { documento: { contenido: pdf, mime: "application/pdf", nombre: "comprobante.pdf" } };
};

/**
 * EL TEXTO DEL AVISO DEL COBRO: sale de la API, nunca del bot.
 *
 * El orden es: el texto del comprobante (el que va tal cual), el mensaje que la API escribe para el
 * cliente y, si la API no tiene nada, SOLO el resultado (el bot no inventa una factura).
 */
const textoDelCobro = (t: Seguido, pago: EstadoPagoCrm, estado: string, comp: ComprobanteCrm | null): string => {
  const delComprobante = String(comp?.texto ?? "").trim();
  if (delComprobante) return delComprobante;
  const deLaApi = String(pago.mensaje_cliente ?? "").trim();
  if (deLaApi) return deLaApi;
  const cuanto = pago.monto ? ` de ${pesos(pago.monto)}` : "";
  // El estado se dice en español del plugin DER (lo traduce `estados-pago.ts`): «aprobado», no «APPROVED».
  return `Tu pago${cuanto} está ${normalizaEstado(estado) || estado.toLowerCase()}. Referencia: ${t.referencia}.`;
};

/**
 * UN COBRO SEGUIDO: se consulta su estado en la API y, si cambió, se avisa al pagador.
 *
 * El aviso sale por el número de la app de la empresa (lo resuelve el gateway) y lleva el comprobante.
 * Si no se pudo entregar (fuera de la ventana de 24 h y sin plantilla), el aviso QUEDA EN COLA: se
 * guarda y se reintenta (no se pierde: el pago está cobrado y el cliente tiene que enterarse).
 */
const revisarCobro = async (
  seguimiento: Seguimiento,
  crm: ClienteCrm,
  avisar: (s: Seguido, texto: string, opciones?: OpcionesAviso) => Promise<boolean>,
  t: Seguido,
): Promise<{ referencia: string; estado: string; texto: string } | null> => {
  let pago: EstadoPagoCrm;
  try {
    pago = await crm.estadoPagoReal({ iapp: t.iapp, referencia: t.referencia });
  } catch (e) {
    // Si la API dice que ese cobro no existe, no hay nada que seguir (se anuló en el CRM).
    if (e instanceof ErrorCrm && e.status === 404) {
      await seguimiento.cerrar(t.referencia);
      return null;
    }
    throw e;
  }
  const estado = String(pago.estado ?? "").trim().toUpperCase();
  if (!estado) return null;
  const anterior = String(t.estado ?? "").trim().toUpperCase();
  // EL ESTADO SE COMPARA NORMALIZADO: «aprobado» (el del plugin DER) y «APPROVED» (el de la pasarela)
  // son el MISMO estado. Sin esto, el bot cree que el pago cambió y avisa OTRA VEZ de un pago ya
  // avisado (o, al revés, nunca avisa del que sí cambió).
  const cambio = !mismoPago(estado, anterior);

  // Si la API YA AVISÓ al pagador de este estado (el fan-out por cobro del CRM), el bot NO repite el
  // aviso: un solo mensaje para el cliente. El API avisa con `notificado`/`whatsapp_enviado`.
  if (pago.notificado === true || pago.whatsapp_enviado === true) {
    log("cobro_ya_avisado", { referencia: t.referencia, estado });
    await seguimiento.actualizar(t.referencia, estado, null, { aviso: null, notificado: estado });
    if (esPagoFinal(estado)) await seguimiento.cerrar(t.referencia);
    return null;
  }

  // 1) ¿CAMBIÓ EL ESTADO? Se compone el aviso y se manda.
  if (cambio) {
    const comp = await comprobanteDe(crm, t);
    const texto = textoDelCobro(t, pago, estado, comp);
    const opciones = { ...(documentoDe(comp) ?? {}), parametros: [t.referencia] };
    // Se guarda ANTES de avisar: si el proceso se cae en mitad, no se avisa dos veces.
    await seguimiento.actualizar(t.referencia, estado, null, { aviso: texto, notificado: null });
    const ok = await avisar(t, texto, opciones);
    if (ok) {
      await seguimiento.actualizar(t.referencia, estado, null, { aviso: null, notificado: estado });
      log("cobro_aviso", { referencia: t.referencia, estado, entregada: true });
    } else {
      // Fuera de la ventana y sin plantilla: el aviso queda EN COLA (se reintenta otro día).
      log("cobro_aviso_en_cola", { referencia: t.referencia, estado });
    }
    if (ok && esPagoFinal(estado)) await seguimiento.cerrar(t.referencia);
    return { referencia: t.referencia, estado, texto };
  }

  // 2) Sin cambio: si quedó un aviso sin entregar, se reintenta (el PDF se vuelve a pedir).
  if (t.aviso && !mismoPago(t.notificado, estado)) {
    const comp = await comprobanteDe(crm, t);
    const opciones = { ...(documentoDe(comp) ?? {}), parametros: [t.referencia] };
    const ok = await avisar(t, t.aviso, opciones);
    if (ok) {
      await seguimiento.actualizar(t.referencia, estado, null, { aviso: null, notificado: estado });
      log("cobro_aviso", { referencia: t.referencia, estado, entregada: true, reintento: true });
      if (esPagoFinal(estado)) await seguimiento.cerrar(t.referencia);
      return { referencia: t.referencia, estado, texto: t.aviso };
    }
    log("cobro_aviso_en_cola", { referencia: t.referencia, estado, reintento: true });
    return null;
  }

  // 3) Sin cambio y sin aviso pendiente: si el cobro ya terminó, se deja de seguir.
  if (esPagoFinal(estado)) await seguimiento.cerrar(t.referencia);
  return null;
};

/** Revisa los tiquetes abiertos: avisa de cada cambio y deja de seguir los finalizados. Devuelve los avisos. */
export async function revisarSeguimiento(
  seguimiento: Seguimiento,
  crm: ClienteCrm,
  avisar: (s: Seguido, texto: string, opciones?: OpcionesAviso) => Promise<boolean>,
): Promise<{ referencia: string; estado: string; texto: string }[]> {
  const avisos: { referencia: string; estado: string; texto: string }[] = [];
  for (const t of await seguimiento.abiertos()) {
    try {
      if (t.tipo === "cobro") {
        const a = await revisarCobro(seguimiento, crm, avisar, t);
        if (a) avisos.push(a);
        continue;
      }
      const p = await crm.estadoPedido(t.referencia, t.iapp);
      const pago = p.pago?.estado ?? null;
      if (p.estado === t.estado && mismoPago(pago, t.pago)) continue;
      const partes = [`Tu pedido #${p.referencia} va en estado ${p.estado}.`];
      if (pago && !mismoPago(pago, t.pago)) partes.push(mismoPago(pago, "aprobado") ? "Pago confirmado." : `El pago está ${pago}.`);
      const texto = partes.join(" ");
      await avisar(t, texto);
      avisos.push({ referencia: t.referencia, estado: p.estado, texto });
      log("tiquete_avance", { referencia: t.referencia, de: t.estado, a: p.estado, pago });
      if (esFinal(p.estado)) await seguimiento.cerrar(t.referencia);
      else await seguimiento.actualizar(t.referencia, p.estado, pago);
    } catch (e) {
      logError("tiquete_revision", e, { referencia: t.referencia });
    }
  }
  return avisos;
}
