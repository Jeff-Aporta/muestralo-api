/**
 * EL ACORTADOR DE ENLACES: la URL CORTA que se manda al cliente.
 *
 * QUÉ GARANTIZA (lo observable):
 * - El cliente NUNCA recibe el enlace directo de la pasarela: recibe una URL corta (`…#u-000007`).
 * - Al crear el enlace corto de un pago, los enlaces ANTERIORES de ese mismo pago quedan anulados: nadie paga dos
 *   veces con un link viejo (el que quedó anulado contesta «este link ya no sirve»).
 * - Al abrir un enlace corto se redirige (302) a su destino; si está anulado o vencido se dice por qué (410) y si
 *   no existe, 404.
 *
 * POR QUÉ EXISTE: el enlace de la pasarela dice quién cobra y de qué empresa (y caduca, y no se puede anular).
 * El que ve el cliente es un enlace nuestro, corto y revocable.
 *
 * El acortador es el plugin `url` del core (la tabla `dat_urls`): el bot lo monta en SU base y lo usa para los
 * pagos. Si la API de `api-crm` ya devuelve la URL corta del pago (`url_corta`), esa manda (la API es la dueña del
 * cobro) y aquí no se crea nada.
 */
import type { Database } from "@Jeff-Aporta/DER/src/02-controllers/server/database.ts";
import { createServer } from "@Jeff-Aporta/DER/src/02-controllers/server/plugin.ts";
import type { ExtraRouteInput, ServerCtx, ServerPlugin } from "@Jeff-Aporta/DER/src/02-controllers/server/schemas.ts";
import { urlServer } from "@Jeff-Aporta/DER/src/03-plugins/04-data/dat-cuturl/server.ts";

/** Un enlace corto (el que va al cliente). */
export type EnlaceCorto = { codigo: string; url: string; destino: string };

/** Qué pasa al abrir un enlace corto. */
export type EstadoEnlace = "activo" | "anulado" | "vencido" | "desconocido";

/** El acortador del bot. */
export type Acortador = {
  /** La URL corta de un enlace de pago (la que se manda al cliente). `null` si no se puede acortar. */
  paraPago: (destino: string, op: { referencia: string; iapp?: string | null }) => Promise<EnlaceCorto | null>;
  /** La respuesta al abrir un enlace corto: redirección (302) o el motivo por el que no (410/404). */
  abrir: (codigo: string, peticion: Request) => Promise<Response>;
  /** El destino de un enlace corto y su estado (null si ese enlace no existe). */
  destino: (codigo: string) => Promise<{ destino: string; estado: string; expira: string | null } | null>;
  /** La base pública con la que se arman los enlaces (la que se ve el cliente). */
  base: () => string;
  /** Fija la base pública (el host por el que entra el tráfico). */
  usarBase: (base: string) => void;
};

/** Los verbos del plugin `url` que usa el bot (con sus tipos). */
type UrlVerbos = {
  crearUrl: (iempresa: string | null, input: unknown) => Promise<{ codigo: string; url: string; destino: string }>;
  resolverUrl: (codigo: string) => Promise<{ codigo: string; destino: string; estado: string; expira: string | null } | null>;
  urlPublica: (codigo: string) => string;
  anularVariosUrl: (iempresa: string | null, input: unknown) => Promise<{ anulados: string[] }>;
};

/** La ruta del plugin `url` que resuelve un enlace (la que redirige al destino). */
const RUTA_RESOLVER = "url/{codigo}";

/**
 * EL CÓDIGO DE UN ENLACE CORTO, sea cual sea su forma.
 *
 * Acepta el código pelado (`000007`), el fragmento completo (`#u-000007`), el fragmento con tipo delante
 * (`#u-pago-000007`) y el fragmento sin la `u-` (`pago-000007`): el código nunca lleva guiones (es base 62), así que
 * lo que va después del último guion es el código.
 */
export function codigoDeFragmento(fragmento: string): string {
  const limpio = String(fragmento ?? "").trim().replace(/^#/, "").replace(/^u-/, "");
  if (!limpio) return "";
  const corte = limpio.lastIndexOf("-");
  return corte > 0 ? limpio.slice(corte + 1) : limpio;
}

/**
 * ¿Este enlace YA es corto? (el formato del acortador: `sitio#u-<código>`, o `sitio#u-<tipo>-<código>` si la
 * versión del core pone el tipo delante).
 *
 * Para qué: si la API de pagos ya devuelve el enlace acortado, el bot lo manda tal cual (no lo acorta dos veces).
 */
export function esEnlaceCorto(url: string): boolean {
  const fragmento = String(url ?? "").split("#")[1] ?? "";
  return /^u(-[a-z0-9]+)?-[A-Za-z0-9]+$/.test(fragmento);
}

/** Monta el acortador (el plugin `url` del core) sobre la base del bot. */
export async function crearAcortador(op: { db: Database; basePublica?: string | null }): Promise<Acortador> {
  const urls = createServer(urlServer, { db: op.db, cfg: { basePublica: op.basePublica ?? "" } }) as ServerPlugin & UrlVerbos;
  // El plugin `url` no trae seed propio: sus tablas se crean como las de cualquier entidad (y le quedan las
  // columnas nuevas si el bot ya tenía la base).
  for (const c of urls.list) {
    await c.seed();
    await c.syncSchema({ keepExtra: true });
  }
  const base = (): string => String(urls.cfg?.["basePublica"] ?? "").replace(/#.*$/, "").replace(/\/+$/, "");
  // La base FIJA (configurada) no se toca; la deducida (del host del tráfico) se actualiza: el túnel cambia de
  // hostname en cada reinicio y los enlaces ya enviados dejarían de resolver.
  const fija = !!(op.basePublica ?? "").trim();
  return {
    base,
    usarBase(nueva: string): void {
      const limpia = nueva.replace(/#.*$/, "").replace(/\/+$/, "");
      if (!limpia) return;
      if (fija) {
        if (!base()) urls.cfg["basePublica"] = limpia;
        return;
      }
      urls.cfg["basePublica"] = limpia;
    },
    async paraPago(destino, { referencia, iapp }) {
      if (!/^https?:\/\//i.test(String(destino ?? ""))) return null;
      // Sin base pública no hay una URL corta que mandar: antes que inventar, no se manda nada.
      if (!base()) return null;
      const creada = await urls.crearUrl(iapp ?? null, { destino, tipo: "pago", origin: "pago", idorigin: referencia });
      // El enlace nuevo deja sin efecto los anteriores del MISMO pago (nadie paga dos veces con un link viejo).
      if (referencia.trim()) {
        await urls.anularVariosUrl(iapp ?? null, { origin: "pago", idorigin: referencia, conservar: creada.codigo });
      }
      return { codigo: creada.codigo, url: creada.url, destino };
    },
    async destino(codigo) {
      const f = await urls.resolverUrl(codigoDeFragmento(codigo));
      if (!f) return null;
      // Un enlace vencido está vivo en la tabla pero ya no sirve: se dice (no se redirige a nada).
      const vencido = !!f.expira && Date.parse(f.expira) < Date.now();
      return { destino: f.destino, estado: vencido ? "vencido" : f.estado, expira: f.expira };
    },
    async abrir(codigo, peticion) {
      const ruta = urls.routes.find((r) => r.path === RUTA_RESOLVER) ?? urls.routes.find((r) => r.method === "GET");
      if (!ruta?.handler) return new Response("El acortador no está disponible", { status: 503 });
      const limpio = codigoDeFragmento(codigo);
      if (!limpio) return new Response("Falta el código", { status: 400 });
      const url = new URL(peticion.url);
      try {
        const respuesta = await ruta.handler.call(
          urls,
          { request: peticion, params: { codigo: limpio }, query: url.searchParams, body: null } as unknown as ExtraRouteInput,
          {} as ServerCtx,
        );
        return respuesta as Response;
      } catch (e) {
        // Un código que no es válido no es un fallo del bot: se contesta 400 y se sigue.
        const status = typeof (e as { status?: number })?.status === "number" ? (e as { status: number }).status : 400;
        return new Response(e instanceof Error ? e.message : "El enlace no es válido", { status });
      }
    },
  };
}
