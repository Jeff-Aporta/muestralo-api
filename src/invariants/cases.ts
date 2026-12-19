/**
 * cases.ts (invariants) — los CASOS BASE de inconsistencia de `muestralo-api`: funciones puras que reciben las filas y
 * devuelven las violaciones. No escriben nada, no conocen la base de datos y no reparan nada.
 *
 * El QUÉ (qué es cada caso, de dónde salen sus datos y a quién se avisa) está en
 * `agents/specs/invariants-muestralo-api.md`; el inspector que las corre (y que sí abre la base) está en
 * `agents/scripts/invariants.ts`.
 */
import type {
  DeclaredEntity,
  DeclaredPlugin,
  DeployedTable,
  HealthProbe,
  LoadedPlugin,
  PaymentTransitions,
  RowError,
  RowMatrix,
  RowAction,
  RowPaymentEvent,
  RowTicket,
  TokenProbe,
  Violation,
} from "./schemas.ts";

/** El caso: la API no responde o el servicio no está en pie. */
const CASE_HEALTH = "salud-api";

/** El caso: un plugin declarado no está montado. */
const CASE_PLUGIN = "plugin-registrado-pero-no-cargado";

/** El caso: una entidad declarada no tiene tabla en la base desplegada. */
const CASE_TABLE = "entidad-sin-tabla";

/** El caso: una operación pasó de su presupuesto declarado (el SLA de su paso). */
const CASE_SLOW = "operacion-lenta";

/** El caso: un error de la bandeja lleva más de una hora sin que nadie lo atienda. */
const CASE_QUEUE = "error-cola-abierta";

/** El caso: el API acepta un token de sesión vencido. */
const CASE_TOKEN = "token-de-sesion-vencido-aceptado";

/** El caso: la matriz usa una clave que no está en el catálogo de acciones. */
const CASE_PERMISSION = "permiso-fuera-de-catalogo";

/** El caso: un cambio de estado de pago que no está en la tabla canónica. */
const CASE_PAYMENT = "pago-transicion-ilegal";

/** El caso: la tabla desplegada no es la que declara el ensamblado (la réplica está desfasada). */
const CASE_REPLICA = "replica-desfasada";

/** El comodín de la matriz de DER: `*` = todas las acciones del catálogo (no es una acción). */
const COMODIN_PERMISOS = "*";

/** Los estados de un error que sigue abierto (los que nadie ha atendido todavía). */
const OPEN_ERROR_STATES = ["recibiendo", "pendiente", "en_proceso"];

/** La huella de una violación: la misma invariante sobre el mismo objeto da la misma huella (deduplica). */
function fingerprint(caso: string, objeto: string): string {
  return `${caso}::${objeto}`;
}

/** Una violación con su huella. */
function violation(caso: string, objeto: string, detalle: string): Violation {
  return { caso, objeto, detalle, huella: fingerprint(caso, objeto) };
}

/** El instante de una fecha ISO (o `null` si no se puede leer: esa fila no se juzga). */
function instant(iso: string | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * `salud-api`: el API contesta 200 en `/api/salud` y el servicio del sistema está `active`.
 *
 * Si el servicio no está en pie, el API no contesta: por eso las dos mitades se miran juntas (una API sana
 * con el servicio parado es una inconsistencia, y al revés).
 */
export function healthApi(probe: HealthProbe): Violation[] {
  const out: Violation[] = [];
  if (probe.http !== 200) {
    out.push(violation(CASE_HEALTH, "api", `/api/salud respondió ${probe.http} (se esperaba 200)`));
  }
  if (probe.servicio !== "active") {
    out.push(violation(CASE_HEALTH, "servicio", `el servicio está «${probe.servicio}» (se esperaba «active»)`));
  }
  return out;
}

/**
 * `plugin-registrado-pero-no-cargado`: todo plugin que declara el ensamblado está en la lista de los montados.
 *
 * La huella es el nombre del plugin: el mismo plugin que falta no genera dos errores.
 */
export function pluginRegisteredNotLoaded(declared: DeclaredPlugin[], loaded: LoadedPlugin[]): Violation[] {
  const out: Violation[] = [];
  const mounted = new Set(loaded.map((plugin) => plugin.clave));
  for (const plugin of declared) {
    if (mounted.has(plugin.clave)) continue;
    out.push(violation(CASE_PLUGIN, plugin.clave, "el plugin está declarado en el ensamblado pero no está montado"));
  }
  return out;
}

/**
 * `entidad-sin-tabla`: toda entidad que declara el ensamblado tiene su tabla en la base desplegada.
 *
 * Lo que SOBRA en la base no es deriva (los plugins viejos se quedan); lo que FALTA sí lo es: el código espera
 * una tabla que la base no tiene, y ese endpoint revienta.
 */
export function entityWithoutTable(declared: DeclaredEntity[], deployed: DeployedTable[]): Violation[] {
  const out: Violation[] = [];
  const tables = new Set(deployed.map((table) => table.tabla));
  for (const entity of declared) {
    if (tables.has(entity.tabla)) continue;
    out.push(violation(CASE_TABLE, entity.tabla, "la entidad está declarada pero su tabla no está en la base desplegada"));
  }
  return out;
}

/**
 * `operacion-lenta`: una operación abierta pasó de su presupuesto declarado (el SLA de su paso: `fhsla`).
 *
 * Solo se juzga lo que tiene presupuesto declarado (`fhsla`): una operación sin SLA no se mide. Una operación
 * ya cerrada (`bfinalizado`) tampoco: su presupuesto se cumplió o se cerró.
 */
export function slowOperation(tickets: RowTicket[], nowIso: string): Violation[] {
  const out: Violation[] = [];
  const now = instant(nowIso);
  if (now === null) return out;
  for (const ticket of tickets) {
    if (Number(ticket.bfinalizado) === 1) continue;
    const deadline = instant(ticket.fhsla);
    if (deadline === null) continue;
    if (deadline >= now) continue;
    out.push(
      violation(
        CASE_SLOW,
        ticket.id,
        `la operación «${ticket.titulo ?? ticket.id}» (paso ${ticket.paso ?? "sin paso"}) venció su SLA el ${ticket.fhsla}`,
      ),
    );
  }
  return out;
}

/**
 * `error-cola-abierta`: un error de la bandeja sigue abierto más de una hora.
 *
 * La bandeja es un buzón, no un botón: nadie se despierta por un error. Esta es la señal de que hay algo sin
 * atender (el que atiende es el admin, por el sistema de errores).
 */
export function openErrorQueue(errors: RowError[], nowIso: string, maxAgeMin: number): Violation[] {
  const out: Violation[] = [];
  const now = instant(nowIso);
  if (now === null) return out;
  const limite = now - maxAgeMin * 60_000;
  for (const error of errors) {
    if (!error.estado || !OPEN_ERROR_STATES.includes(error.estado)) continue;
    const created = instant(error.fhcre);
    if (created === null) continue;
    if (created >= limite) continue;
    const minutos = Math.floor((now - created) / 60_000);
    out.push(
      violation(
        CASE_QUEUE,
        `error ${error.ierror}`,
        `lleva ${minutos} min abierto (${error.estado}) y nadie lo ha atendido`,
      ),
    );
  }
  return out;
}

/**
 * `token-de-sesion-vencido-aceptado`: una petición con un token VENCIDO NO puede devolver 200.
 *
 * Si la API acepta un token vencido, la sesión no caduca: eso es una puerta abierta, no un fallo de sesión.
 */
export function expiredTokenAccepted(probe: TokenProbe): Violation[] {
  const out: Violation[] = [];
  if (probe.estado >= 200 && probe.estado < 300) {
    out.push(violation(CASE_TOKEN, probe.url, `un token vencido devolvió ${probe.estado} (se esperaba 401)`));
  }
  return out;
}

/**
 * `permiso-fuera-de-catalogo`: toda clave que usa la matriz está en el catálogo de acciones (`id_acciones`).
 *
 * Una clave huérfana en la matriz es un permiso que nadie puede granting ni auditar: el rol lo tiene o no lo
 * tiene, pero el catálogo no lo sabe. El comodín de DER (`*` = todas las acciones del catálogo) NO cuenta: no es
 * una acción, es la forma de decir «todo».
 */
export function permissionOutsideCatalog(matrix: RowMatrix[], actions: RowAction[]): Violation[] {
  const out: Violation[] = [];
  const catalog = new Set(actions.map((action) => action.clave));
  for (const cell of matrix) {
    if (cell.clave === COMODIN_PERMISOS) continue;
    if (catalog.has(cell.clave)) continue;
    out.push(
      violation(CASE_PERMISSION, `${cell.irol}/${cell.clave}`, "la matriz usa una clave que no está en el catálogo de acciones"),
    );
  }
  return out;
}

/**
 * `pago-transicion-ilegal`: todo cambio de estado de un pago está en la tabla canónica (`TRANSICIONES_PAGO`).
 *
 * Un evento cuyo estado anterior no está en el catálogo también es una inconsistencia: el estado anterior es
 * un estado que el sistema no conoce.
 */
export function illegalPaymentTransition(events: RowPaymentEvent[], transitions: PaymentTransitions): Violation[] {
  const out: Violation[] = [];
  for (const event of events) {
    const previous = event.estadoAnterior ?? "";
    const current = event.estado;
    const allowed = transitions[previous];
    if (!allowed) {
      out.push(
        violation(CASE_PAYMENT, `${previous}>${current}`, `el estado anterior «${previous}» no está en el catálogo de estados`),
      );
      continue;
    }
    if (allowed.includes(current)) continue;
    out.push(
      violation(CASE_PAYMENT, `${previous}>${current}`, `la transición «${previous}» → «${current}» no está en la tabla canónica`),
    );
  }
  return out;
}

/**
 * `replica-desfasada`: la tabla desplegada es la que declara el ensamblado (mismas columnas).
 *
 * Es el caso hermano de `entidad-sin-tabla`: la tabla EXISTE pero le faltan columnas (la base desplegada es
 * más vieja que el código). Solo se miran las columnas que declara el código: las que sobren en la base no son
 * deriva (los plugins viejos se quedan).
 */
export function staleReplica(declared: DeclaredEntity[], deployed: DeployedTable[]): Violation[] {
  const out: Violation[] = [];
  const tables = new Map(deployed.map((table) => [table.tabla, table]));
  for (const entity of declared) {
    const table = tables.get(entity.tabla);
    if (!table) continue;
    const reales = new Set(table.columnas);
    const faltan = entity.columnas.filter((columna) => !reales.has(columna));
    if (faltan.length === 0) continue;
    out.push(
      violation(
        CASE_REPLICA,
        entity.tabla,
        `la tabla desplegada no tiene ${faltan.length} columna(s) que declara el ensamblado: ${faltan.join(", ")}`,
      ),
    );
  }
  return out;
}
