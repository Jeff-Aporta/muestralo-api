/**
 * LA RETENCIÓN DE 8 HORAS DEL CHAT (la parte pura: qué se purga y qué no).
 *
 * REGLA DEL AUTOR: los mensajes de solo texto duran un máximo de 8 horas en el sistema y luego se
 * depuran. Lo que sí se conserva: los ARCHIVOS, sus DESCRIPCIONES y los INFORMES DE AUDITORÍA.
 *
 * En la base del chat se purgan:
 *  · los mensajes de la conversación (las filas del plugin de DER) que son de solo texto y tienen
 *    más de 8 horas;
 *  · sus filas de Telegram (`telegram_mensajes`: el msg_id, la dirección, la fecha);
 *  · los turnos (`turnos`: quién, cuánto, modelo, ok/error). La traza del turno se conserva en el
 *    informe de auditoría, que vive aparte y sin el texto del razonamiento.
 *
 * NO se purgan nunca:
 *  · los mensajes con adjunto (un archivo: el archivo y su ficha se quedan, con su descripción);
 *  · las fichas de los adjuntos (`com_adjuntos`);
 *  · los informes de auditoría;
 *  · **los mensajes del autor** (regla del autor: el bot borra los suyos, nunca los del autor): su
 *    texto y sus filas se quedan, y su mensaje de Telegram no se borra jamás.
 *
 * ESTE FICHERO ES PURO: no sabe de bases de datos ni de ficheros. Dice QUÉ se purga; QUÉÉN lo borra
 * es la capa de la base (`chat-db.ts`).
 */

/** La ventana de la conversación: 8 horas. */
export const VENTANA_HORAS = 8;

/** La ventana de la conversación, en milisegundos. */
export const VENTANA_MS = VENTANA_HORAS * 60 * 60 * 1000;

/**
 * El prefijo visible que marca un mensaje como CONSERVADO (no se borra a las 8 h).
 *
 * Es el MISMO prefijo que se usa en el canal: lo pone quien lo necesita. Visible a propósito: se
 * puede auditar de un vistazo.
 */
export const MARCA_CONSERVAR = "[conservar]";

/**
 * Los tipos de mensaje que son de solo texto. El criterio que manda NO es el tipo sino la AUSENCIA
 * de adjuntos: un mensaje con un archivo es la descripción de ese archivo y se queda.
 */
export const TIPOS_TEXTUALES: readonly string[] = [
  "texto",
  "mensaje",
  "aviso",
  "peticion",
  "plan",
  "respuesta",
  "error",
  "anuncio",
  "traslado",
  "encargo",
  "resumen",
  "accion",
  "encuesta",
  "voto",
  "traza",
  "evento",
  "rechazado",
];

/** Una fila cualquiera de la base (la del plugin, la de Telegram o la de un turno). */
export type FilaRetencion = {
  texto?: string | null;
  jcontenido?: unknown;
  fhcre?: string | Date | number | null;
  ts?: string | Date | number | null;
  ts_inicio?: string | Date | number | null;
  direccion?: string | null;
  iref?: string | null;
  clave?: string | null;
  imensaje?: string | null;
  chat_id?: string | null;
  msg_id_telegram?: number | null;
  adjuntos?: unknown;
  conservar?: boolean;
  meta?: unknown;
  meta_json?: unknown;
};

/** Una versión del contenido de un mensaje (la que guarda el plugin). */
export type VersionRetencion = { contenido?: string; fhcre?: string | null; adjuntos?: unknown };

/** Lo que hay que purgar en la base del chat. */
export type PlanPurga = {
  /** Las filas del plugin que se van (la conversación que pasó su ventana). */
  mensajes: FilaRetencion[];
  /** Las filas de Telegram que se van. */
  companion: FilaRetencion[];
  /** Los turnos que se van. */
  turnos: FilaRetencion[];
  /** Los mensajes de Telegram que hay que borrar del chat (los del bot). */
  telegram: { chat_id: string; message_id: number; direccion: string; clave: string; imensaje: string }[];
};

/** Las filas que se pasan para planear la purga. */
export type DatosPurga = {
  /** Las filas del plugin (`com_mensajes`). */
  mensajes?: FilaRetencion[] | null;
  /** Las filas de Telegram (`telegram_mensajes`). */
  companion?: FilaRetencion[] | null;
  /** Las filas de los turnos (`turnos`). */
  turnos?: FilaRetencion[] | null;
};

/** Una fecha cualquiera (Date, ISO o epoch) convertida a Date (null si no hay o no vale). */
export function fecha(v: unknown): Date | null {
  if (v == null) return null;
  if (v instanceof Date) return Number.isFinite(v.getTime()) ? v : null;
  if (typeof v === "number") return Number.isFinite(v) ? new Date(v) : null;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t) : null;
}

/** ¿Este valor es una lista de adjuntos con algo dentro? */
function listaDeAdjuntos(valor: unknown): boolean {
  if (valor == null) return false;
  if (Array.isArray(valor)) return valor.length > 0;
  if (typeof valor === "string") {
    const s = valor.trim();
    return s.length > 0 && s !== "[]" && s !== "null" && s !== "{}";
  }
  if (typeof valor === "object") return Object.keys(valor).length > 0;
  return false;
}

/** El historial de versiones de una fila del plugin (si lo tiene). */
export function versionesDe(fila: FilaRetencion | null | undefined): VersionRetencion[] {
  const bruto = fila?.jcontenido;
  return Array.isArray(bruto) ? (bruto as VersionRetencion[]) : [];
}

/**
 * El texto vigente de una fila: el campo `texto` o la última versión del historial (`jcontenido`).
 */
export function textoDe(fila: FilaRetencion | null | undefined): string {
  if (!fila) return "";
  if (typeof fila.texto === "string" && fila.texto) return fila.texto;
  const versiones = versionesDe(fila);
  if (versiones.length) {
    const ultima = versiones[versiones.length - 1];
    if (ultima && typeof ultima.contenido === "string") return ultima.contenido;
  }
  return "";
}

/**
 * La fecha de una fila: la de su columna, o la de la última versión del historial (la fila del
 * plugin no tiene columna de fecha: su fecha es la de la versión vigente).
 */
export function fechaDe(fila: FilaRetencion | null | undefined): Date | null {
  if (!fila) return null;
  const directa = fecha(fila.fhcre) ?? fecha(fila.ts) ?? fecha(fila.ts_inicio);
  if (directa) return directa;
  const versiones = versionesDe(fila);
  for (let i = versiones.length - 1; i >= 0; i--) {
    const f = fecha(versiones[i]?.fhcre);
    if (f) return f;
  }
  return null;
}

/**
 * ¿La fila está marcada como CONSERVADO? (una credencial, una clave, un dato crítico: no se borra
 * nunca).
 *
 * Se reconoce de tres maneras: el campo `conservar: true` de la ficha, el metadato
 * (`meta.conservar = true` o `meta.retencion = "permanente"`) y el prefijo visible `[conservar]`.
 */
export function esConservado(fila: FilaRetencion | null | undefined): boolean {
  if (!fila) return false;
  if (fila.conservar === true) return true;
  for (const meta of [fila.meta, fila.meta_json]) {
    if (!meta || typeof meta !== "object") continue;
    const datos = meta as { conservar?: unknown; retencion?: unknown };
    if (datos.conservar === true) return true;
    if (typeof datos.retencion === "string" && datos.retencion.trim().toLowerCase() === "permanente") return true;
  }
  return textoDe(fila).trimStart().toUpperCase().startsWith(MARCA_CONSERVAR.toUpperCase());
}

/**
 * ¿La fila lleva adjunto? (un archivo: se queda con su ficha y su descripción).
 *
 * El plugin de mensajes guarda los adjuntos DENTRO del historial de versiones (`jcontenido`), no en
 * una columna suelta: se mira ahí también.
 */
export function tieneAdjuntos(fila: FilaRetencion | null | undefined): boolean {
  if (!fila) return false;
  if (listaDeAdjuntos(fila.adjuntos)) return true;
  for (const v of versionesDe(fila)) {
    if (v && listaDeAdjuntos(v.adjuntos)) return true;
  }
  return false;
}

/** ¿La fila es de solo texto? (o sea: sin adjunto). */
export function esTextual(fila: FilaRetencion | null | undefined): boolean {
  return !tieneAdjuntos(fila);
}

/** ¿La fila ya pasó su ventana de 8 horas? */
export function pasoVentana(fechaFila: unknown, ahora: Date, horas: number = VENTANA_HORAS): boolean {
  const f = fecha(fechaFila);
  if (!f) return false;
  return f.getTime() + horas * 3600 * 1000 <= ahora.getTime();
}

/** La clave que empareja una fila del plugin con su fila de Telegram (el hilo y el índice). */
function claveEmparejada(fila: FilaRetencion): string {
  return `${String(fila.iref ?? fila.clave ?? "")}\u0000${String(fila.imensaje ?? "")}`;
}

/**
 * Lo que hay que purgar en la base del chat.
 *
 * @param datos        las filas (del plugin, de Telegram y de los turnos)
 * @param ahora        el momento de referencia
 * @param horas        la ventana (8 por defecto)
 */
export function planPurgaChat(datos: DatosPurga, ahora: Date = new Date(), horas: number = VENTANA_HORAS): PlanPurga {
  const mensajes = Array.isArray(datos?.mensajes) ? datos.mensajes : [];
  const companion = Array.isArray(datos?.companion) ? datos.companion : [];
  const turnos = Array.isArray(datos?.turnos) ? datos.turnos : [];

  // 0. REGLA DEL AUTOR: los mensajes del autor (dirección "in") NUNCA se borran: ni de Telegram ni
  //    de la base del chat. La dirección se lee de las filas de Telegram y se proyecta a los
  //    mensajes de la conversación por su clave.
  const delAutor = new Set<string>();
  for (const f of companion) {
    if (String(f.direccion ?? "in") === "in") delAutor.add(claveEmparejada(f));
  }

  // 1. Los mensajes de la conversación: de solo texto y de más de 8 horas.
  const mensajesFuera = new Map<string, FilaRetencion>();
  const conAdjunto = new Set<string>();
  const conservados = new Set<string>();
  for (const m of mensajes) {
    const clave = claveEmparejada(m);
    if (tieneAdjuntos(m)) {
      // Un archivo: el mensaje que lo describe se queda.
      conAdjunto.add(clave);
      continue;
    }
    if (esConservado(m)) {
      // CONSERVADO (una credencial o un dato crítico): no se borra nunca.
      conservados.add(clave);
      continue;
    }
    if (delAutor.has(clave)) {
      // REGLA DEL AUTOR: los mensajes del autor no se borran NUNCA.
      continue;
    }
    if (pasoVentana(fechaDe(m), ahora, horas)) mensajesFuera.set(clave, m);
  }

  // 2. Las filas de Telegram: de más de 8 horas y sin adjunto (ni propio ni del mensaje que
  //    describen).
  const filasFuera: FilaRetencion[] = [];
  const paraBorrar: PlanPurga["telegram"] = [];
  for (const f of companion) {
    const clave = String(f.iref ?? f.clave ?? "");
    const imensaje = String(f.imensaje ?? "");
    if (tieneAdjuntos(f)) continue;
    if (esConservado(f)) continue;
    if (conAdjunto.has(`${clave}\u0000${imensaje}`)) continue;
    if (conservados.has(`${clave}\u0000${imensaje}`)) continue;
    if (!pasoVentana(fechaDe(f), ahora, horas)) continue;
    const direccion = String(f.direccion ?? "in");
    // REGLA DEL AUTOR: los mensajes del autor NUNCA se borran. Solo se purgan los del bot.
    if (direccion === "in") continue;
    filasFuera.push(f);
    const msgId = f.msg_id_telegram == null ? null : Number(f.msg_id_telegram);
    if (Number.isFinite(msgId) && msgId) {
      paraBorrar.push({
        chat_id: String(f.chat_id ?? ""),
        message_id: msgId,
        direccion,
        clave,
        imensaje,
      });
    }
  }

  // 3. Los turnos: los de más de 8 horas (su traza queda en el informe de auditoría).
  const turnosFuera = turnos.filter((t) => pasoVentana(fechaDe(t), ahora, horas));

  return {
    mensajes: [...mensajesFuera.values()],
    companion: filasFuera,
    turnos: turnosFuera,
    // Los mensajes de Telegram que hay que borrar del chat (los del bot).
    telegram: paraBorrar,
  };
}
